use axum::{
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;
use utoipa::ToSchema;

/// Machine-readable error codes. This enum is the single source of truth: the JSON the service
/// sends, the OpenAPI spec and the editor's generated TypeScript type all come from it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    InvalidJson,
    PayloadTooLarge,
    InvalidBody,
    UnknownOperation,
    CloudEngineUnavailable,
    InvalidJobId,
    JobNotFound,
    JobAlreadyFinished,
    TooManyJobs,
    NotFound,
    ImageRequired,
    InvalidImage,
    UnsupportedImage,
    ResultNotAvailable,
    EngineRejectedImage,
    EngineFailed,
    EngineTimedOut,
    RateLimited,
    DailyLimitReached,
}

impl ErrorCode {
    /// The wire name. A test checks this matches what serde writes, so the two cannot drift.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidJson => "invalid_json",
            Self::PayloadTooLarge => "payload_too_large",
            Self::InvalidBody => "invalid_body",
            Self::UnknownOperation => "unknown_operation",
            Self::CloudEngineUnavailable => "cloud_engine_unavailable",
            Self::InvalidJobId => "invalid_job_id",
            Self::JobNotFound => "job_not_found",
            Self::JobAlreadyFinished => "job_already_finished",
            Self::TooManyJobs => "too_many_jobs",
            Self::NotFound => "not_found",
            Self::ImageRequired => "image_required",
            Self::InvalidImage => "invalid_image",
            Self::UnsupportedImage => "unsupported_image",
            Self::ResultNotAvailable => "result_not_available",
            Self::EngineRejectedImage => "engine_rejected_image",
            Self::EngineFailed => "engine_failed",
            Self::EngineTimedOut => "engine_timed_out",
            Self::RateLimited => "rate_limited",
            Self::DailyLimitReached => "daily_limit_reached",
        }
    }
}

/// What went wrong, for the editor to act on and for a person to read.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct ErrorDetail {
    pub code: ErrorCode,
    /// Plain-language explanation, safe to show to a user.
    pub message: String,
}

/// Every error leaves the service in this one shape: `{"error": {"code": "...", "message": "..."}}`.
/// Messages are written for people, in the same plain language as the editor.
#[derive(Debug, Serialize, ToSchema)]
pub struct ErrorBody {
    pub error: ErrorDetail,
}

#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    code: ErrorCode,
    message: String,
    retry_after_secs: Option<u32>,
}

impl ApiError {
    fn new(status: StatusCode, code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            retry_after_secs: None,
        }
    }

    pub fn invalid_json() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::InvalidJson,
            "That request wasn't valid JSON with an `operation` field.",
        )
    }

    pub fn payload_too_large() -> Self {
        Self::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            ErrorCode::PayloadTooLarge,
            "That request is too large.",
        )
    }

    pub fn invalid_body() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::InvalidBody,
            "That request couldn't be read.",
        )
    }

    pub fn unknown_operation(requested: &str) -> Self {
        // Echo a short, printable slice only; never reflect arbitrary input back verbatim.
        let shown: String = requested
            .chars()
            .filter(|c| !c.is_control())
            .take(40)
            .collect();
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::UnknownOperation,
            format!("Pictoe doesn't know the operation \"{shown}\"."),
        )
    }

    pub fn cloud_engine_unavailable() -> Self {
        Self::new(
            StatusCode::NOT_IMPLEMENTED,
            ErrorCode::CloudEngineUnavailable,
            "This tool needs Pictoe's cloud engine, which isn't available yet. Your current edits remain safe.",
        )
    }

    pub fn invalid_job_id() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::InvalidJobId,
            "That isn't a valid job id.",
        )
    }

    pub fn job_not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            ErrorCode::JobNotFound,
            "That job doesn't exist or has expired.",
        )
    }

    pub fn job_already_finished() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::JobAlreadyFinished,
            "That job has already finished.",
        )
    }

    pub fn too_many_jobs() -> Self {
        let mut e = Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            ErrorCode::TooManyJobs,
            "The cloud engine is busy. Try again in a moment. Your current edits remain safe.",
        );
        e.retry_after_secs = Some(5);
        e
    }

    /// This client has used its share of engine jobs for now.
    pub fn rate_limited(retry_after_secs: u32) -> Self {
        let mut e = Self::new(
            StatusCode::TOO_MANY_REQUESTS,
            ErrorCode::RateLimited,
            "You've used a lot of cloud requests. Try again in a little while. Your current edits remain safe.",
        );
        e.retry_after_secs = Some(retry_after_secs);
        e
    }

    /// The whole service has used its engine budget for the day.
    pub fn daily_limit_reached(retry_after_secs: u32) -> Self {
        let mut e = Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            ErrorCode::DailyLimitReached,
            "The cloud engine has reached its limit for now. Try again later. Your current edits remain safe.",
        );
        e.retry_after_secs = Some(retry_after_secs);
        e
    }

    pub fn not_found() -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            ErrorCode::NotFound,
            "There's nothing at that address.",
        )
    }

    pub fn image_required() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::ImageRequired,
            "This tool needs a photo to work on, and none was sent.",
        )
    }

    pub fn invalid_image() -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            ErrorCode::InvalidImage,
            "That photo couldn't be read.",
        )
    }

    pub fn unsupported_image() -> Self {
        Self::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            ErrorCode::UnsupportedImage,
            "The cloud engine can only take JPEG, PNG or WebP photos.",
        )
    }

    pub fn result_not_available() -> Self {
        Self::new(
            StatusCode::CONFLICT,
            ErrorCode::ResultNotAvailable,
            "That job has no result. It may still be running, or it didn't finish.",
        )
    }

    pub fn status(&self) -> StatusCode {
        self.status
    }

    pub fn code(&self) -> &'static str {
        self.code.as_str()
    }
}

/// How a job that did not succeed is described to the editor. These are plain-language and fixed:
/// whatever the engine or its provider said is logged, never passed on, because it could carry
/// details that are not the user's business (or contain pieces of the request).
pub fn engine_rejected_image() -> ErrorDetail {
    ErrorDetail {
        code: ErrorCode::EngineRejectedImage,
        message: "The cloud engine couldn't use that photo. Your current edits remain safe.".into(),
    }
}

pub fn engine_failed() -> ErrorDetail {
    ErrorDetail {
        code: ErrorCode::EngineFailed,
        message: "The cloud engine ran into a problem. Try again in a moment. Your current edits remain safe.".into(),
    }
}

pub fn engine_timed_out() -> ErrorDetail {
    ErrorDetail {
        code: ErrorCode::EngineTimedOut,
        message:
            "The cloud engine took too long. Try again in a moment. Your current edits remain safe."
                .into(),
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = Json(ErrorBody {
            error: ErrorDetail {
                code: self.code,
                message: self.message,
            },
        });
        let mut response = (self.status, body).into_response();
        if let Some(secs) = self.retry_after_secs {
            if let Ok(value) = HeaderValue::from_str(&secs.to_string()) {
                response.headers_mut().insert(header::RETRY_AFTER, value);
            }
        }
        response
    }
}
