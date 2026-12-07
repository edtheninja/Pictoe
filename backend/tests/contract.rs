//! Keeps the API contract honest. `openapi.json` is generated from the Rust types and the editor's
//! TypeScript types are generated from that file, so these tests make sure the file is current
//! and that what the service really does matches what the file says.

mod support;

use std::{collections::BTreeSet, time::Duration};

use axum::{
    body::Body,
    http::{header, HeaderMap, Method, Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use pictoe_api::{app, app_with_engine, error::ErrorCode, openapi, Config};
use serde_json::Value;
use support::{png, FakeEngine};
use tower::ServiceExt;

fn spec() -> Value {
    serde_json::to_value(openapi()).expect("the spec serializes")
}

/// Every `ErrorCode`. The `match` makes the compiler complain if a variant is added and not listed.
fn all_error_codes() -> Vec<ErrorCode> {
    use ErrorCode::*;
    let _exhaustive = |c: ErrorCode| match c {
        InvalidJson
        | PayloadTooLarge
        | InvalidBody
        | UnknownOperation
        | CloudEngineUnavailable
        | InvalidJobId
        | JobNotFound
        | JobAlreadyFinished
        | TooManyJobs
        | NotFound
        | ImageRequired
        | InvalidImage
        | UnsupportedImage
        | ResultNotAvailable
        | EngineRejectedImage
        | EngineFailed
        | EngineTimedOut
        | RateLimited
        | DailyLimitReached => (),
    };
    vec![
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
    ]
}

fn strings(v: &Value) -> BTreeSet<String> {
    v.as_array()
        .expect("an array of strings")
        .iter()
        .map(|s| s.as_str().expect("a string").to_string())
        .collect()
}

#[test]
fn the_committed_spec_is_up_to_date() {
    let committed: Value = serde_json::from_str(include_str!("../openapi.json"))
        .expect("backend/openapi.json is valid JSON");
    assert!(
        committed == spec(),
        "backend/openapi.json is out of date. Regenerate it with:\n    \
         cd backend && cargo run --example openapi > openapi.json\n\
         then regenerate the editor's types with `npm run api:types`."
    );
}

#[tokio::test]
async fn the_running_service_serves_the_same_spec() {
    let router = app(Config::default());
    let response = router
        .oneshot(
            Request::builder()
                .uri("/openapi.json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap(), spec());
}

#[test]
fn error_code_names_match_what_serde_writes() {
    for code in all_error_codes() {
        assert_eq!(
            serde_json::to_value(code).unwrap(),
            Value::String(code.as_str().to_string())
        );
    }
}

#[test]
fn the_spec_lists_exactly_the_error_codes_the_service_can_send() {
    let spec = spec();
    let listed = strings(&spec["components"]["schemas"]["ErrorCode"]["enum"]);
    let real: BTreeSet<String> = all_error_codes()
        .into_iter()
        .map(|c| c.as_str().to_string())
        .collect();
    assert_eq!(listed, real);
}

// ---- What the service really does, checked against what the spec documents ----

async fn call(router: &Router, request: Request<Body>) -> (StatusCode, HeaderMap, Value) {
    let response = router.clone().oneshot(request).await.unwrap();
    let (parts, body) = response.into_parts();
    let bytes = body.collect().await.unwrap().to_bytes();
    let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (parts.status, parts.headers, json)
}

fn req(method: Method, uri: &str, body: &str) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

type Seen = BTreeSet<(String, String, u16)>;

/// Sends one real request and checks the answer is documented: the (method, path, status) is in
/// the spec, an error body has the standard shape with a documented code, and every documented
/// header is really present. Records what it saw.
async fn check(
    router: &Router,
    spec: &Value,
    seen: &mut Seen,
    method: Method,
    spec_path: &str,
    path: &str,
    body: &str,
) -> (StatusCode, Value) {
    let codes = strings(&spec["components"]["schemas"]["ErrorCode"]["enum"]);
    let (status, headers, json) = call(router, req(method.clone(), path, body)).await;
    let key = (
        method.as_str().to_lowercase(),
        spec_path.to_string(),
        status.as_u16(),
    );
    let documented = &spec["paths"][spec_path][&key.0]["responses"][status.as_str()];
    assert!(
        !documented.is_null(),
        "{} {} answered {} but the spec does not document that",
        method,
        spec_path,
        status
    );

    // Documented error bodies: the standard shape, with a documented code.
    let schema_ref = documented["content"]["application/json"]["schema"]["$ref"].as_str();
    if schema_ref == Some("#/components/schemas/ErrorBody") {
        let code = json["error"]["code"].as_str().unwrap_or_default();
        assert!(
            codes.contains(code),
            "{} {} sent undocumented code {:?}",
            method,
            spec_path,
            code
        );
        assert!(
            json["error"]["message"]
                .as_str()
                .is_some_and(|m| !m.is_empty()),
            "{} {} sent no message",
            method,
            spec_path
        );
    }
    // Documented headers are really sent.
    if let Some(documented_headers) = documented["headers"].as_object() {
        for name in documented_headers.keys() {
            assert!(
                headers.contains_key(name.to_lowercase().as_str()),
                "{} {} {} is missing documented header {}",
                method,
                spec_path,
                status,
                name
            );
        }
    }
    seen.insert(key);
    (status, json)
}

/// Sends real requests to the service with no engine and then to one with an engine, and checks
/// that every (method, path, status) that comes back is documented and that every documented
/// status was seen (so the spec doesn't over-promise). `408` (request timeout) is documented but
/// not provoked here.
#[tokio::test(start_paused = true)]
async fn the_service_behaves_as_the_spec_says() {
    let spec = spec();
    let random = "7d1f1f6e-6a58-4a5e-9a6b-0d5b0f8d3c11";
    let mut seen: Seen = BTreeSet::new();

    // ---- A service with no engine ----
    let router = app(Config {
        max_jobs: 1,
        max_body_bytes: 64,
        noop_duration: Duration::from_millis(200),
        ..Config::default()
    });

    // Start a job first so later requests can refer to it.
    let (status, json) = check(
        &router,
        &spec,
        &mut seen,
        Method::POST,
        "/jobs",
        "/jobs",
        r#"{"operation":"noop"}"#,
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let id = json["id"].as_str().unwrap().to_string();
    let job_path = format!("/jobs/{id}");

    let oversized = format!(r#"{{"operation":"{}"}}"#, "x".repeat(100));
    // (method, spec path, request path, body)
    let cases: Vec<(Method, &str, String, String)> = vec![
        (Method::GET, "/health", "/health".into(), String::new()),
        (
            Method::POST,
            "/jobs",
            "/jobs".into(),
            r#"{"operation":"noop"}"#.into(),
        ), // 503: cap is 1
        (Method::POST, "/jobs", "/jobs".into(), "not json".into()),
        (
            Method::POST,
            "/jobs",
            "/jobs".into(),
            r#"{"operation":"bogus"}"#.into(),
        ),
        (
            Method::POST,
            "/jobs",
            "/jobs".into(),
            r#"{"operation":"remove_object"}"#.into(),
        ),
        (Method::POST, "/jobs", "/jobs".into(), oversized),
        (Method::GET, "/jobs/{id}", job_path.clone(), String::new()),
        (
            Method::GET,
            "/jobs/{id}",
            "/jobs/not-a-uuid".into(),
            String::new(),
        ),
        (
            Method::GET,
            "/jobs/{id}",
            format!("/jobs/{random}"),
            String::new(),
        ),
        (
            Method::DELETE,
            "/jobs/{id}",
            job_path.clone(),
            String::new(),
        ), // 204
        (
            Method::DELETE,
            "/jobs/{id}",
            job_path.clone(),
            String::new(),
        ), // 409
        (
            Method::DELETE,
            "/jobs/{id}",
            "/jobs/not-a-uuid".into(),
            String::new(),
        ),
        (
            Method::DELETE,
            "/jobs/{id}",
            format!("/jobs/{random}"),
            String::new(),
        ),
        (
            Method::GET,
            "/jobs/{id}/result",
            job_path.clone() + "/result",
            String::new(),
        ), // 409: cancelled
        (
            Method::GET,
            "/jobs/{id}/result",
            "/jobs/not-a-uuid/result".into(),
            String::new(),
        ),
        (
            Method::GET,
            "/jobs/{id}/result",
            format!("/jobs/{random}/result"),
            String::new(),
        ),
    ];
    // The first POST above already produced a 202.
    for (method, spec_path, path, body) in cases {
        check(&router, &spec, &mut seen, method, spec_path, &path, &body).await;
    }

    // ---- A service with an engine ----
    let (engine, _) = FakeEngine::mask(2, 2);
    let router = app_with_engine(
        Config {
            max_body_bytes: 256,
            noop_duration: Duration::from_millis(200),
            rate_limit_jobs: 2,
            ..Config::default()
        },
        Some(engine),
    );
    let photo = png();
    let segment = format!(r#"{{"operation":"segment_subject","photo":"{photo}"}}"#);
    let (status, json) = check(
        &router,
        &spec,
        &mut seen,
        Method::POST,
        "/jobs",
        "/jobs",
        &segment,
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let id = json["id"].as_str().unwrap().to_string();
    tokio::time::sleep(Duration::from_millis(500)).await; // the fake engine takes 50 ms

    let (_, json) = check(
        &router,
        &spec,
        &mut seen,
        Method::GET,
        "/jobs/{id}",
        &format!("/jobs/{id}"),
        "",
    )
    .await;
    assert_eq!(json["status"], "done");
    assert_eq!(json["result"]["kind"], "mask");
    let (status, _) = check(
        &router,
        &spec,
        &mut seen,
        Method::GET,
        "/jobs/{id}/result",
        &format!("/jobs/{id}/result"),
        "",
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // A noop job finishes with nothing to download.
    let (_, json) = check(
        &router,
        &spec,
        &mut seen,
        Method::POST,
        "/jobs",
        "/jobs",
        r#"{"operation":"noop"}"#,
    )
    .await;
    let noop_id = json["id"].as_str().unwrap().to_string();
    tokio::time::sleep(Duration::from_millis(500)).await;
    let (status, _) = check(
        &router,
        &spec,
        &mut seen,
        Method::GET,
        "/jobs/{id}/result",
        &format!("/jobs/{noop_id}/result"),
        "",
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    for body in [
        r#"{"operation":"segment_subject"}"#.to_string(),
        r#"{"operation":"segment_subject","photo":"!!!"}"#.to_string(),
        r#"{"operation":"segment_subject","photo":"aGVsbG8="}"#.to_string(),
    ] {
        check(
            &router,
            &spec,
            &mut seen,
            Method::POST,
            "/jobs",
            "/jobs",
            &body,
        )
        .await;
    }

    // One engine job is already counted against this client's limit of 2: one more is fine, the next is over.
    check(
        &router,
        &spec,
        &mut seen,
        Method::POST,
        "/jobs",
        "/jobs",
        &segment,
    )
    .await;
    let (status, _) = check(
        &router,
        &spec,
        &mut seen,
        Method::POST,
        "/jobs",
        "/jobs",
        &segment,
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);

    // Everything documented was observed, except the timeout.
    let mut missing = Vec::new();
    for (path, ops) in spec["paths"].as_object().unwrap() {
        for (method, op) in ops.as_object().unwrap() {
            for status in op["responses"].as_object().unwrap().keys() {
                let code: u16 = status.parse().unwrap();
                if code != 408 && !seen.contains(&(method.clone(), path.clone(), code)) {
                    missing.push(format!("{} {} {}", method, path, code));
                }
            }
        }
    }
    assert!(
        missing.is_empty(),
        "documented but never produced: {missing:?}"
    );
}
