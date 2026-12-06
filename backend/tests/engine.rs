//! The engine path end to end through the real router, with a scripted stand-in for the
//! provider and paused time, so every wait is exact and nothing is flaky.

mod support;

use std::{sync::atomic::Ordering, sync::Arc, time::Duration};

use axum::{
    body::Body,
    http::{header, HeaderMap, Method, Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use pictoe_api::{app, app_with_engine, engine::ImageFormat, Config};
use serde_json::{json, Value};
use support::{jpeg, png, webp, Counters, FakeEngine, Script};
use tower::ServiceExt;

fn config() -> Config {
    Config {
        max_body_bytes: 4096,
        noop_duration: Duration::from_millis(200),
        job_timeout: Duration::from_secs(5),
        ..Config::default()
    }
}

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    bytes: Vec<u8>,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.bytes).unwrap_or(Value::Null)
    }
}

async fn send(router: &Router, request: Request<Body>) -> Reply {
    let response = router.clone().oneshot(request).await.unwrap();
    let (parts, body) = response.into_parts();
    Reply {
        status: parts.status,
        headers: parts.headers,
        bytes: body.collect().await.unwrap().to_bytes().to_vec(),
    }
}

fn request(method: Method, uri: &str, body: Value) -> Request<Body> {
    let body = if body.is_null() {
        Body::empty()
    } else {
        Body::from(body.to_string())
    };
    Request::builder()
        .method(method)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body)
        .unwrap()
}

async fn start(router: &Router, photo: &str) -> Reply {
    send(
        router,
        request(
            Method::POST,
            "/jobs",
            json!({"operation": "segment_subject", "photo": photo}),
        ),
    )
    .await
}

async fn job(router: &Router, id: &str) -> Value {
    send(
        router,
        request(Method::GET, &format!("/jobs/{id}"), Value::Null),
    )
    .await
    .json()
}

async fn started_id(router: &Router, photo: &str) -> String {
    let reply = start(router, photo).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{:?}", reply.json());
    reply.json()["id"].as_str().unwrap().to_string()
}

async fn wait(ms: u64) {
    tokio::time::sleep(Duration::from_millis(ms)).await;
}

fn with_engine(script: Script, config: Config) -> (Router, Arc<Counters>) {
    let (engine, counters) = FakeEngine::new(script);
    (app_with_engine(config, Some(engine)), counters)
}

fn mask_script(width: u32, height: u32) -> Script {
    Script::Mask {
        width,
        height,
        delay: Duration::from_millis(50),
    }
}

#[tokio::test(start_paused = true)]
async fn a_subject_cutout_arrives_as_a_mask() {
    let (router, counters) = with_engine(mask_script(8, 4), config());
    let reply = start(&router, &png()).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED);
    let id = reply.json()["id"].as_str().unwrap().to_string();
    assert_eq!(
        reply.headers[header::LOCATION],
        format!("/jobs/{id}").as_str()
    );

    wait(10).await;
    assert_eq!(job(&router, &id).await["status"], "running");
    wait(100).await;
    let done = job(&router, &id).await;
    assert_eq!(done["status"], "done");
    assert_eq!(
        done["result"],
        json!({"kind": "mask", "width": 8, "height": 4})
    );
    assert!(done.get("error").is_none());

    let bytes = send(
        &router,
        request(Method::GET, &format!("/jobs/{id}/result"), Value::Null),
    )
    .await;
    assert_eq!(bytes.status, StatusCode::OK);
    assert_eq!(
        bytes.headers[header::CONTENT_TYPE],
        "application/octet-stream"
    );
    assert_eq!(bytes.headers[header::CACHE_CONTROL], "no-store");
    assert_eq!(bytes.bytes, (0..32u8).collect::<Vec<u8>>());

    assert_eq!(
        counters.last_format.lock().unwrap().unwrap(),
        ImageFormat::Png
    );
    assert_eq!(counters.last_len.load(Ordering::SeqCst), 11);
}

#[tokio::test(start_paused = true)]
async fn jpeg_and_webp_photos_are_accepted_too() {
    let (router, counters) = with_engine(mask_script(2, 2), config());
    started_id(&router, &jpeg()).await;
    assert_eq!(counters.started.load(Ordering::SeqCst), 0);
    wait(10).await;
    assert_eq!(
        counters.last_format.lock().unwrap().unwrap(),
        ImageFormat::Jpeg
    );
    started_id(&router, &webp()).await;
    wait(10).await;
    assert_eq!(
        counters.last_format.lock().unwrap().unwrap(),
        ImageFormat::Webp
    );
}

#[tokio::test(start_paused = true)]
async fn without_an_engine_the_operation_is_refused_as_before() {
    let router = app(config());
    let reply = start(&router, &png()).await;
    assert_eq!(reply.status, StatusCode::NOT_IMPLEMENTED);
    assert_eq!(reply.json()["error"]["code"], "cloud_engine_unavailable");
    // Even a request with no photo at all gets the same honest answer, not a photo complaint.
    let bare = send(
        &router,
        request(
            Method::POST,
            "/jobs",
            json!({"operation": "segment_subject"}),
        ),
    )
    .await;
    assert_eq!(bare.status, StatusCode::NOT_IMPLEMENTED);
}

#[tokio::test(start_paused = true)]
async fn operations_the_engine_cannot_do_are_still_refused() {
    let (router, counters) = with_engine(mask_script(2, 2), config());
    for op in ["remove_object", "replace_sky", "expand_canvas"] {
        let reply = send(
            &router,
            request(
                Method::POST,
                "/jobs",
                json!({"operation": op, "photo": png()}),
            ),
        )
        .await;
        assert_eq!(reply.status, StatusCode::NOT_IMPLEMENTED, "{op}");
    }
    assert_eq!(counters.started.load(Ordering::SeqCst), 0);
}

#[tokio::test(start_paused = true)]
async fn a_bad_photo_is_refused_before_the_engine_is_ever_called() {
    let (router, counters) = with_engine(mask_script(2, 2), config());
    let gif = base64_of(b"GIF89a\x01\x00");
    let cases: Vec<(Value, StatusCode, &str)> = vec![
        (
            json!({"operation": "segment_subject"}),
            StatusCode::BAD_REQUEST,
            "image_required",
        ),
        (
            json!({"operation": "segment_subject", "photo": ""}),
            StatusCode::BAD_REQUEST,
            "image_required",
        ),
        (
            json!({"operation": "segment_subject", "photo": null}),
            StatusCode::BAD_REQUEST,
            "image_required",
        ),
        (
            json!({"operation": "segment_subject", "photo": "!!not base64!!"}),
            StatusCode::BAD_REQUEST,
            "invalid_image",
        ),
        (
            json!({"operation": "segment_subject", "photo": base64_of(b"hello")}),
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_image",
        ),
        (
            json!({"operation": "segment_subject", "photo": gif}),
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_image",
        ),
    ];
    for (body, status, code) in cases {
        let reply = send(&router, request(Method::POST, "/jobs", body.clone())).await;
        assert_eq!(reply.status, status, "{body}");
        assert_eq!(reply.json()["error"]["code"], code, "{body}");
    }
    assert_eq!(counters.started.load(Ordering::SeqCst), 0);
}

fn base64_of(bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    STANDARD.encode(bytes)
}

#[tokio::test(start_paused = true)]
async fn a_photo_over_the_body_limit_is_refused() {
    let (router, counters) = with_engine(
        mask_script(2, 2),
        Config {
            max_body_bytes: 64,
            ..config()
        },
    );
    let reply = start(&router, &base64_of(&[0xFF, 0xD8, 0xFF].repeat(100))).await;
    assert_eq!(reply.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(counters.started.load(Ordering::SeqCst), 0);
}

#[tokio::test(start_paused = true)]
async fn a_job_the_engine_rejects_fails_with_a_fixed_message_that_leaks_nothing() {
    let secret = "provider said: key sk-live-123 invalid for photo_9f2";
    let (router, _) = with_engine(
        Script::Rejected(Box::leak(secret.to_string().into_boxed_str())),
        config(),
    );
    let id = started_id(&router, &png()).await;
    wait(10).await;
    let failed = job(&router, &id).await;
    assert_eq!(failed["status"], "failed");
    assert_eq!(failed["error"]["code"], "engine_rejected_image");
    assert!(failed.get("result").is_none());
    assert!(!failed.to_string().contains("sk-live"));
    assert!(!failed.to_string().contains("provider"));

    let result = send(
        &router,
        request(Method::GET, &format!("/jobs/{id}/result"), Value::Null),
    )
    .await;
    assert_eq!(result.status, StatusCode::CONFLICT);
    assert_eq!(result.json()["error"]["code"], "result_not_available");
}

#[tokio::test(start_paused = true)]
async fn a_job_the_engine_fails_reports_a_try_again_message_and_leaks_nothing() {
    let (router, _) = with_engine(
        Script::Failed("upstream 502 at https://internal.example/x"),
        config(),
    );
    let id = started_id(&router, &png()).await;
    wait(10).await;
    let failed = job(&router, &id).await;
    assert_eq!(failed["status"], "failed");
    assert_eq!(failed["error"]["code"], "engine_failed");
    assert!(failed["error"]["message"]
        .as_str()
        .unwrap()
        .contains("Try again"));
    assert!(!failed.to_string().contains("internal.example"));
}

#[tokio::test(start_paused = true)]
async fn an_engine_that_takes_too_long_is_given_up_on_and_stopped() {
    let (router, counters) = with_engine(Script::Hang, config());
    let id = started_id(&router, &png()).await;
    wait(4_000).await;
    assert_eq!(job(&router, &id).await["status"], "running");
    wait(1_500).await; // past the 5 s limit
    let failed = job(&router, &id).await;
    assert_eq!(failed["status"], "failed");
    assert_eq!(failed["error"]["code"], "engine_timed_out");
    assert_eq!(
        counters.dropped.load(Ordering::SeqCst),
        1,
        "the provider call must be dropped"
    );
}

#[tokio::test(start_paused = true)]
async fn cancelling_stops_the_provider_call() {
    let (router, counters) = with_engine(Script::Hang, config());
    let id = started_id(&router, &png()).await;
    wait(10).await;
    assert_eq!(counters.started.load(Ordering::SeqCst), 1);
    assert_eq!(counters.dropped.load(Ordering::SeqCst), 0);

    let cancel = send(
        &router,
        request(Method::DELETE, &format!("/jobs/{id}"), Value::Null),
    )
    .await;
    assert_eq!(cancel.status, StatusCode::NO_CONTENT);
    wait(10).await;
    assert_eq!(
        counters.dropped.load(Ordering::SeqCst),
        1,
        "work must stop, not just be hidden"
    );
    assert_eq!(counters.completed.load(Ordering::SeqCst), 0);
    assert_eq!(job(&router, &id).await["status"], "cancelled");
    let result = send(
        &router,
        request(Method::GET, &format!("/jobs/{id}/result"), Value::Null),
    )
    .await;
    assert_eq!(result.status, StatusCode::CONFLICT);
}

#[tokio::test(start_paused = true)]
async fn engine_jobs_count_against_the_active_job_limit() {
    let (router, _) = with_engine(
        Script::Hang,
        Config {
            max_jobs: 1,
            ..config()
        },
    );
    started_id(&router, &png()).await;
    let second = start(&router, &png()).await;
    assert_eq!(second.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(second.json()["error"]["code"], "too_many_jobs");
}

#[tokio::test(start_paused = true)]
async fn a_noop_job_has_no_result_to_download() {
    let (router, _) = with_engine(mask_script(2, 2), config());
    let reply = send(
        &router,
        request(Method::POST, "/jobs", json!({"operation": "noop"})),
    )
    .await;
    let id = reply.json()["id"].as_str().unwrap().to_string();
    wait(300).await;
    let done = job(&router, &id).await;
    assert_eq!(done["status"], "done");
    assert!(done.get("result").is_none());
    let result = send(
        &router,
        request(Method::GET, &format!("/jobs/{id}/result"), Value::Null),
    )
    .await;
    assert_eq!(result.status, StatusCode::CONFLICT);
}

#[tokio::test(start_paused = true)]
async fn results_stay_within_the_memory_budget_oldest_first() {
    // Each mask is 8 bytes; the budget holds two.
    let (router, _) = with_engine(
        mask_script(4, 2),
        Config {
            max_result_bytes: 20,
            ..config()
        },
    );
    let mut ids = Vec::new();
    for _ in 0..3 {
        ids.push(started_id(&router, &png()).await);
        wait(100).await;
    }
    let status = |id: &str| {
        let router = router.clone();
        let id = id.to_string();
        async move {
            send(
                &router,
                request(Method::GET, &format!("/jobs/{id}"), Value::Null),
            )
            .await
            .status
        }
    };
    assert_eq!(
        status(&ids[0]).await,
        StatusCode::NOT_FOUND,
        "the oldest is forgotten"
    );
    assert_eq!(status(&ids[1]).await, StatusCode::OK);
    assert_eq!(status(&ids[2]).await, StatusCode::OK);
    let newest = send(
        &router,
        request(
            Method::GET,
            &format!("/jobs/{}/result", ids[2]),
            Value::Null,
        ),
    )
    .await;
    assert_eq!(newest.status, StatusCode::OK);
}

#[tokio::test(start_paused = true)]
async fn a_finished_result_is_forgotten_with_its_job_after_the_ttl() {
    let (router, _) = with_engine(
        mask_script(2, 2),
        Config {
            finished_job_ttl: Duration::from_secs(60),
            ..config()
        },
    );
    let id = started_id(&router, &png()).await;
    wait(100).await;
    let ok = send(
        &router,
        request(Method::GET, &format!("/jobs/{id}/result"), Value::Null),
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK);
    wait(61_000).await;
    let gone = send(
        &router,
        request(Method::GET, &format!("/jobs/{id}/result"), Value::Null),
    )
    .await;
    assert_eq!(gone.status, StatusCode::NOT_FOUND);
}
