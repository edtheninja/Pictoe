//! Pictoe's optional cloud gateway (B0 spike).
//!
//! The editor never depends on this service: editing, undo and export all run in the browser.
//! This only exists for operations that cannot, behind a small job API. It deliberately contains
//! no fake AI. Cloud-only operations are recognised and refused with an honest message, exactly
//! as the editor's Intent Bar already does, until an [`engine::Engine`] is plugged in (B3). With
//! one, `segment_subject` runs through it; without one only the harmless `noop` operation
//! exercises the job lifecycle (create, poll, cancel, expire).

pub mod config;
pub mod engine;
pub mod error;
pub mod jobs;
pub mod limits;
pub mod probe;

use std::{
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::Duration,
};

use axum::{
    body::Bytes,
    extract::{
        connect_info::ConnectInfo, rejection::BytesRejection, DefaultBodyLimit, Path, State,
    },
    http::{header, request::Parts, HeaderMap, HeaderName, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use tower_http::{
    classify::ServerErrorsFailureClass,
    cors::{AllowOrigin, CorsLayer},
    timeout::TimeoutLayer,
    trace::{DefaultMakeSpan, DefaultOnResponse, TraceLayer},
};
use tracing::Level;
use utoipa::{OpenApi, ToSchema};
use uuid::Uuid;

pub use config::Config;
use engine::{Engine, EngineError, ImageFormat, SourceImage};
use error::{ApiError, ErrorBody, ErrorDetail};
use jobs::{CancelOutcome, JobStatus, JobStore, Outcome, ResultLookup};
use limits::{ClientKey, RateLimiter, SpendCap};

/// Everything the job API recognises. This enum is the single source of truth for the names: the
/// handler parses with it and the OpenAPI spec lists it. `noop` always runs and `segment_subject`
/// runs when the service has a cloud engine; the rest need models that don't exist yet and are
/// refused honestly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Operation {
    /// Does nothing, for a moment. Exercises the job lifecycle (create, poll, cancel, expire).
    Noop,
    /// Cut out the main subject. Needs the cloud engine and a `photo`. The result is a mask.
    SegmentSubject,
    /// Remove an object and fill in behind it. Needs the cloud engine.
    RemoveObject,
    /// Replace the sky. Needs the cloud engine.
    ReplaceSky,
    /// Extend the canvas past the photo's edges. Needs the cloud engine.
    ExpandCanvas,
}

#[derive(Clone)]
struct AppState {
    jobs: JobStore,
    noop_duration: Duration,
    engine: Option<Arc<dyn Engine>>,
    job_timeout: Duration,
    rate_limiter: Arc<RateLimiter>,
    spend_cap: Arc<SpendCap>,
    client_ip_header: Option<HeaderName>,
}

#[derive(Serialize, ToSchema)]
struct Health {
    #[schema(example = "ok")]
    status: &'static str,
    /// The service version.
    #[schema(example = "0.1.0")]
    version: &'static str,
}

#[derive(Serialize, ToSchema)]
struct JobView {
    id: Uuid,
    status: JobStatus,
    /// Present once the job is `done` and produced something to fetch.
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<JobResult>,
    /// Present when the job is `failed`: a plain-language reason that is safe to show.
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<ErrorDetail>,
}

/// What kind of thing a finished job produced.
#[derive(Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
enum ResultKind {
    /// A cut-out mask: one byte of coverage per pixel, fetched from `GET /jobs/{id}/result`.
    Mask,
}

/// What a finished job produced and how big it is. The bytes themselves are at
/// `GET /jobs/{id}/result`.
#[derive(Serialize, ToSchema)]
struct JobResult {
    kind: ResultKind,
    /// Mask width in pixels, 1 to 1024. The mask covers the whole photo, stretched to fit.
    width: u16,
    /// Mask height in pixels, 1 to 1024.
    height: u16,
}

/// The raw mask bytes, as downloaded (a binary body, not JSON).
struct MaskBytes;

impl utoipa::PartialSchema for MaskBytes {
    fn schema() -> utoipa::openapi::RefOr<utoipa::openapi::schema::Schema> {
        use utoipa::openapi::schema::{KnownFormat, ObjectBuilder, SchemaFormat, Type};
        ObjectBuilder::new()
            .schema_type(Type::String)
            .format(Some(SchemaFormat::KnownFormat(KnownFormat::Binary)))
            .description(Some(
                "`width * height` bytes, row by row: 0 for no coverage to 255 for full.",
            ))
            .into()
    }
}

impl ToSchema for MaskBytes {}

#[derive(Deserialize, ToSchema)]
struct CreateJob {
    /// What to do. Parsed leniently so an unknown name gets a clear `unknown_operation` error
    /// instead of a generic JSON failure.
    #[schema(value_type = Operation)]
    operation: String,
    /// The photo to work on, base64 (standard alphabet, no `data:` prefix): a JPEG, PNG or WebP.
    /// Required by operations that work on a photo, ignored by `noop`. The photo is held only
    /// while the job runs; it is never stored or logged.
    #[serde(default)]
    photo: Option<String>,
}

/// The API contract. `backend/openapi.json` is generated from this and the editor's TypeScript
/// types are generated from that file, so Rust and TypeScript cannot drift apart silently.
#[derive(OpenApi)]
#[openapi(
    paths(health, create_job, get_job, get_job_result, cancel_job),
    components(schemas(
        Health,
        JobView,
        JobResult,
        ResultKind,
        MaskBytes,
        JobStatus,
        CreateJob,
        Operation,
        ErrorBody,
        error::ErrorDetail,
        error::ErrorCode
    )),
    modifiers(&ApiInfo),
    tags(
        (name = "service", description = "Is the service up?"),
        (name = "jobs", description = "Start, poll and cancel cloud jobs.")
    )
)]
pub struct ApiDoc;

struct ApiInfo;

impl utoipa::Modify for ApiInfo {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        openapi.info.title = "Pictoe cloud gateway".into();
        openapi.info.version = env!("CARGO_PKG_VERSION").into();
        openapi.info.description = Some(
            "Optional cloud engine for Pictoe. The editor never depends on it: editing, undo and \
             export all run in the browser. Every error has the shape `{\"error\": {\"code\", \
             \"message\"}}`, except a `408` timeout, which has an empty body."
                .into(),
        );
    }
}

/// The OpenAPI document for this service.
pub fn openapi() -> utoipa::openapi::OpenApi {
    ApiDoc::openapi()
}

/// The service with no cloud engine: cloud-only operations are refused with `501`.
pub fn app(config: Config) -> Router {
    app_with_engine(config, None)
}

/// The service with an optional cloud engine behind `segment_subject`.
pub fn app_with_engine(config: Config, engine: Option<Arc<dyn Engine>>) -> Router {
    let origins: Vec<HeaderValue> = config
        .allowed_origins
        .iter()
        .filter_map(|o| HeaderValue::from_str(o).ok())
        .collect();

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods([Method::GET, Method::POST, Method::DELETE])
        .allow_headers([header::CONTENT_TYPE])
        .max_age(Duration::from_secs(600));

    // Method, path, status and timing are logged. Request bodies never are.
    let trace = TraceLayer::new_for_http()
        .make_span_with(DefaultMakeSpan::new().level(Level::INFO))
        .on_response(DefaultOnResponse::new().level(Level::INFO))
        .on_failure(log_failure);

    let state = AppState {
        jobs: JobStore::new(config.max_jobs, config.finished_job_ttl)
            .with_result_budget(config.max_result_bytes),
        noop_duration: config.noop_duration,
        engine,
        job_timeout: config.job_timeout,
        rate_limiter: Arc::new(RateLimiter::new(
            config.rate_limit_jobs,
            config.rate_limit_window,
        )),
        spend_cap: Arc::new(SpendCap::new(config.daily_job_cap)),
        client_ip_header: config
            .client_ip_header
            .as_deref()
            .and_then(|name| HeaderName::from_bytes(name.as_bytes()).ok()),
    };

    Router::new()
        .route("/health", get(health))
        .route("/openapi.json", get(|| async { Json(openapi()) }))
        .route("/jobs", axum::routing::post(create_job))
        .route("/jobs/{id}", get(get_job).delete(cancel_job))
        .route("/jobs/{id}/result", get(get_job_result))
        .fallback(|| async { ApiError::not_found() })
        .layer(DefaultBodyLimit::max(config.max_body_bytes))
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            config.request_timeout,
        ))
        // CORS sits outside everything so even error responses carry the right headers.
        .layer(cors)
        .layer(trace)
        .with_state(state)
}

/// 5xx responses are only errors worth paging on when they are *unexpected*. A refusal because
/// the cloud engine isn't available (501) or because the service is at capacity (503) is the API
/// working as designed, so those are warnings; anything else stays at ERROR.
fn log_failure(class: ServerErrorsFailureClass, latency: Duration, _span: &tracing::Span) {
    let ms = latency.as_millis();
    match class {
        ServerErrorsFailureClass::StatusCode(status)
            if status == StatusCode::NOT_IMPLEMENTED
                || status == StatusCode::SERVICE_UNAVAILABLE =>
        {
            tracing::warn!(%status, latency_ms = %ms, "request refused");
        }
        other => tracing::error!(classification = %other, latency_ms = %ms, "request failed"),
    }
}

/// Is the service up?
#[utoipa::path(
    get,
    path = "/health",
    tag = "service",
    responses((status = 200, description = "The service is up.", body = Health))
)]
async fn health() -> Json<Health> {
    Json(Health {
        status: "ok",
        version: env!("CARGO_PKG_VERSION"),
    })
}

fn parse_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::invalid_job_id())
}

/// Start a job. Returns at once with `202`; poll `GET /jobs/{id}` (see the `Location` header).
#[utoipa::path(
    post,
    path = "/jobs",
    tag = "jobs",
    request_body = CreateJob,
    responses(
        (status = 202, description = "Accepted. The job is queued.", body = JobView,
            headers(("Location" = String, description = "Where to poll: /jobs/{id}"))),
        (status = 400, description = "Not a JSON object with an `operation`, unreadable, an unknown operation, or a photo problem: none sent or not valid base64 (`invalid_json`, `invalid_body`, `unknown_operation`, `image_required`, `invalid_image`).", body = ErrorBody),
        (status = 408, description = "The request took too long. Empty body."),
        (status = 413, description = "The request is too large (`payload_too_large`).", body = ErrorBody),
        (status = 415, description = "The photo isn't a JPEG, PNG or WebP (`unsupported_image`).", body = ErrorBody),
        (status = 429, description = "This client has started too many engine jobs for now (`rate_limited`). Retry after the number of seconds in `Retry-After`.", body = ErrorBody,
            headers(("Retry-After" = u32, description = "Seconds to wait before retrying"))),
        (status = 501, description = "The operation needs the cloud engine, which isn't available (`cloud_engine_unavailable`).", body = ErrorBody),
        (status = 503, description = "Too many jobs are active (`too_many_jobs`), or the engine's daily limit is used up (`daily_limit_reached`). Retry after the number of seconds in `Retry-After`.", body = ErrorBody,
            headers(("Retry-After" = u32, description = "Seconds to wait before retrying")))
    )
)]
async fn create_job(
    State(state): State<AppState>,
    parts: Parts,
    body: Result<Bytes, BytesRejection>,
) -> Result<(StatusCode, HeaderMap, Json<JobView>), ApiError> {
    let bytes = body.map_err(|rejection| {
        if rejection.status() == StatusCode::PAYLOAD_TOO_LARGE {
            ApiError::payload_too_large()
        } else {
            ApiError::invalid_body()
        }
    })?;
    // Require a JSON object. Serde would otherwise also fill the struct from a bare list like
    // ["noop"], which is not what this API means to accept.
    let value: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| ApiError::invalid_json())?;
    if !value.is_object() {
        return Err(ApiError::invalid_json());
    }
    let request: CreateJob = serde_json::from_value(value).map_err(|_| ApiError::invalid_json())?;

    // Parse with the enum so the names live in exactly one place.
    let operation =
        serde_json::from_value::<Operation>(serde_json::Value::String(request.operation.clone()))
            .map_err(|_| ApiError::unknown_operation(&request.operation))?;

    let id = match operation {
        Operation::Noop => state
            .jobs
            .create_noop(state.noop_duration)
            .map_err(|_| ApiError::too_many_jobs())?,
        Operation::SegmentSubject => {
            // Refuse first when there is no engine, so a service without one answers exactly
            // as it always has, whatever the request carries.
            let engine = state
                .engine
                .clone()
                .ok_or_else(ApiError::cloud_engine_unavailable)?;
            // Cheap refusals come before the limits, so a bad request never uses up anyone's
            // allowance.
            let photo = decode_photo(request.photo.as_deref())?;

            let client = client_of(&parts, state.client_ip_header.as_ref());
            state
                .rate_limiter
                .check(client)
                .map_err(|wait| ApiError::rate_limited(retry_secs(wait)))?;
            let unit = state
                .spend_cap
                .try_acquire()
                .map_err(|wait| ApiError::daily_limit_reached(retry_secs(wait)))?;

            match state
                .jobs
                .create(run_segment_subject(engine, photo, state.job_timeout))
            {
                Ok(id) => id,
                Err(_) => {
                    // No job started, so no engine call will be paid for: give the unit back.
                    state.spend_cap.release(unit);
                    return Err(ApiError::too_many_jobs());
                }
            }
        }
        _ => return Err(ApiError::cloud_engine_unavailable()),
    };

    let mut headers = HeaderMap::new();
    if let Ok(location) = HeaderValue::from_str(&format!("/jobs/{id}")) {
        headers.insert(header::LOCATION, location);
    }
    Ok((
        StatusCode::ACCEPTED,
        headers,
        Json(JobView {
            id,
            status: JobStatus::Queued,
            result: None,
            error: None,
        }),
    ))
}

/// Who is asking. With `client_ip_header` set (the service sits behind a proxy that fills it in),
/// the last address in that header, which is the one the proxy itself appended; otherwise the
/// address the connection came from. The header is ignored unless configured: a client could
/// write anything in it. Addresses are never logged.
fn client_of(parts: &Parts, header: Option<&HeaderName>) -> ClientKey {
    if let Some(name) = header {
        let forwarded = parts
            .headers
            .get(name)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.rsplit(',').next())
            .and_then(|last| last.trim().parse::<IpAddr>().ok());
        if let Some(ip) = forwarded {
            return ClientKey::from_ip(ip);
        }
    }
    match parts.extensions.get::<ConnectInfo<SocketAddr>>() {
        Some(ConnectInfo(addr)) => ClientKey::from_ip(addr.ip()),
        None => ClientKey::Unknown,
    }
}

/// A wait, rounded up to whole seconds and never zero, for a `Retry-After` header.
fn retry_secs(wait: Duration) -> u32 {
    let secs = wait.as_secs() + u64::from(wait.subsec_nanos() > 0);
    u32::try_from(secs.max(1)).unwrap_or(u32::MAX)
}

/// Base64 in, a photo that is really a JPEG, PNG or WebP out. Judged by its first bytes only.
fn decode_photo(encoded: Option<&str>) -> Result<SourceImage, ApiError> {
    let encoded = encoded
        .filter(|e| !e.is_empty())
        .ok_or_else(ApiError::image_required)?;
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| ApiError::invalid_image())?;
    let format = ImageFormat::sniff(&bytes).ok_or_else(ApiError::unsupported_image)?;
    Ok(SourceImage { format, bytes })
}

/// Runs the engine under a timeout and turns every way it can end into an [`Outcome`]. What the
/// engine said goes to the logs; the editor only ever gets the fixed, plain-language message.
async fn run_segment_subject(
    engine: Arc<dyn Engine>,
    photo: SourceImage,
    timeout: Duration,
) -> Outcome {
    match tokio::time::timeout(timeout, engine.segment_subject(photo)).await {
        Ok(Ok(mask)) => Ok(Some(mask)),
        Ok(Err(EngineError::Rejected(why))) => {
            tracing::warn!(%why, "the cloud engine couldn't use the photo");
            Err(error::engine_rejected_image())
        }
        Ok(Err(EngineError::Failed(why))) => {
            tracing::error!(%why, "the cloud engine failed");
            Err(error::engine_failed())
        }
        Err(_) => {
            tracing::warn!(
                timeout_secs = timeout.as_secs(),
                "the cloud engine timed out"
            );
            Err(error::engine_timed_out())
        }
    }
}

/// Check a job's status.
#[utoipa::path(
    get,
    path = "/jobs/{id}",
    tag = "jobs",
    params(("id" = Uuid, Path, description = "The job id returned by `POST /jobs`")),
    responses(
        (status = 200, description = "The job's current status, with its `result` once done or its `error` if it failed.", body = JobView),
        (status = 400, description = "That isn't a valid job id (`invalid_job_id`).", body = ErrorBody),
        (status = 404, description = "No such job, or it has expired (`job_not_found`).", body = ErrorBody)
    )
)]
async fn get_job(
    State(state): State<AppState>,
    Path(raw): Path<String>,
) -> Result<Json<JobView>, ApiError> {
    let id = parse_id(&raw)?;
    let info = state.jobs.info(id).ok_or_else(ApiError::job_not_found)?;
    Ok(Json(JobView {
        id,
        status: info.status,
        result: info.result.map(|(width, height)| JobResult {
            kind: ResultKind::Mask,
            width,
            height,
        }),
        error: info.failure,
    }))
}

/// Download a finished job's mask.
#[utoipa::path(
    get,
    path = "/jobs/{id}/result",
    tag = "jobs",
    params(("id" = Uuid, Path, description = "The job id returned by `POST /jobs`")),
    responses(
        (status = 200, description = "The mask: `width * height` bytes, row by row. Its size is in the job's `result`. Never cached.", content_type = "application/octet-stream", body = MaskBytes,
            headers(("Cache-Control" = String, description = "`no-store`: the mask is derived from a private photo"))),
        (status = 400, description = "That isn't a valid job id (`invalid_job_id`).", body = ErrorBody),
        (status = 404, description = "No such job, or it has expired (`job_not_found`).", body = ErrorBody),
        (status = 409, description = "The job has no result: still running, failed, cancelled, or an operation that makes none (`result_not_available`).", body = ErrorBody)
    )
)]
async fn get_job_result(
    State(state): State<AppState>,
    Path(raw): Path<String>,
) -> Result<Response, ApiError> {
    match state.jobs.result(parse_id(&raw)?) {
        ResultLookup::Ready(mask) => Ok((
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "application/octet-stream"),
                (header::CACHE_CONTROL, "no-store"),
            ],
            Bytes::copy_from_slice(mask.data()),
        )
            .into_response()),
        ResultLookup::NotAvailable => Err(ApiError::result_not_available()),
        ResultLookup::NotFound => Err(ApiError::job_not_found()),
    }
}

/// Cancel a job that hasn't finished.
#[utoipa::path(
    delete,
    path = "/jobs/{id}",
    tag = "jobs",
    params(("id" = Uuid, Path, description = "The job id returned by `POST /jobs`")),
    responses(
        (status = 204, description = "Cancelled."),
        (status = 400, description = "That isn't a valid job id (`invalid_job_id`).", body = ErrorBody),
        (status = 404, description = "No such job, or it has expired (`job_not_found`).", body = ErrorBody),
        (status = 409, description = "The job had already finished (`job_already_finished`).", body = ErrorBody)
    )
)]
async fn cancel_job(
    State(state): State<AppState>,
    Path(raw): Path<String>,
) -> Result<StatusCode, ApiError> {
    match state.jobs.cancel(parse_id(&raw)?) {
        CancelOutcome::Cancelled => Ok(StatusCode::NO_CONTENT),
        CancelOutcome::AlreadyFinished => Err(ApiError::job_already_finished()),
        CancelOutcome::NotFound => Err(ApiError::job_not_found()),
    }
}
