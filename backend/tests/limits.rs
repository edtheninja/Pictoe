//! The guards in front of the paid engine, through the real router with paused time.

mod support;

use std::{net::SocketAddr, time::Duration};

use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{header, HeaderMap, Method, Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use pictoe_api::{app, app_with_engine, Config};
use serde_json::{json, Value};
use support::{png, FakeEngine, Script};
use tower::ServiceExt;

fn config() -> Config {
    Config {
        max_body_bytes: 4096,
        rate_limit_jobs: 1000,
        daily_job_cap: 1000,
        ..Config::default()
    }
}

fn router(script: Script, config: Config) -> Router {
    let (engine, _) = FakeEngine::new(script);
    app_with_engine(config, Some(engine))
}

fn quick() -> Script {
    Script::Mask {
        width: 2,
        height: 2,
        delay: Duration::from_millis(10),
    }
}

/// A POST /jobs as seen from `peer`, optionally with an `X-Forwarded-For` value.
fn post(peer: Option<&str>, forwarded: Option<&str>, body: Value) -> Request<Body> {
    let mut builder = Request::builder()
        .method(Method::POST)
        .uri("/jobs")
        .header(header::CONTENT_TYPE, "application/json");
    if let Some(value) = forwarded {
        builder = builder.header("x-forwarded-for", value);
    }
    let mut request = builder.body(Body::from(body.to_string())).unwrap();
    if let Some(ip) = peer {
        let addr = SocketAddr::new(ip.parse().unwrap(), 4000);
        request.extensions_mut().insert(ConnectInfo(addr));
    }
    request
}

fn segment() -> Value {
    json!({"operation": "segment_subject", "photo": png()})
}

async fn send(router: &Router, request: Request<Body>) -> (StatusCode, HeaderMap, Value) {
    let response = router.clone().oneshot(request).await.unwrap();
    let (parts, body) = response.into_parts();
    let bytes = body.collect().await.unwrap().to_bytes();
    (
        parts.status,
        parts.headers,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn status_of(router: &Router, request: Request<Body>) -> StatusCode {
    send(router, request).await.0
}

async fn pass(seconds: u64) {
    tokio::time::sleep(Duration::from_secs(seconds)).await;
}

#[tokio::test(start_paused = true)]
async fn each_client_gets_its_own_allowance_that_comes_back_with_time() {
    let router = router(
        quick(),
        Config {
            rate_limit_jobs: 2,
            rate_limit_window: Duration::from_secs(100),
            ..config()
        },
    );
    let a = Some("10.0.0.1");
    assert_eq!(
        status_of(&router, post(a, None, segment())).await,
        StatusCode::ACCEPTED
    );
    assert_eq!(
        status_of(&router, post(a, None, segment())).await,
        StatusCode::ACCEPTED
    );

    let (status, headers, body) = send(&router, post(a, None, segment())).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["error"]["code"], "rate_limited");
    assert_eq!(headers["retry-after"], "100");

    pass(40).await;
    let (_, headers, _) = send(&router, post(a, None, segment())).await;
    assert_eq!(headers["retry-after"], "60", "the wait counts down");

    assert_eq!(
        status_of(&router, post(Some("10.0.0.2"), None, segment())).await,
        StatusCode::ACCEPTED,
        "another client is unaffected"
    );
    pass(61).await;
    assert_eq!(
        status_of(&router, post(a, None, segment())).await,
        StatusCode::ACCEPTED
    );
}

#[tokio::test(start_paused = true)]
async fn requests_that_are_refused_for_other_reasons_never_use_up_the_allowance() {
    let router = router(
        quick(),
        Config {
            rate_limit_jobs: 2,
            daily_job_cap: 2,
            ..config()
        },
    );
    let a = Some("10.0.0.1");
    for _ in 0..5 {
        let bad = json!({"operation": "segment_subject", "photo": "aGVsbG8="});
        assert_eq!(
            status_of(&router, post(a, None, bad)).await,
            StatusCode::UNSUPPORTED_MEDIA_TYPE
        );
        let none = json!({"operation": "segment_subject"});
        assert_eq!(
            status_of(&router, post(a, None, none)).await,
            StatusCode::BAD_REQUEST
        );
        let other = json!({"operation": "remove_object", "photo": png()});
        assert_eq!(
            status_of(&router, post(a, None, other)).await,
            StatusCode::NOT_IMPLEMENTED
        );
    }
    assert_eq!(
        status_of(&router, post(a, None, segment())).await,
        StatusCode::ACCEPTED
    );
    assert_eq!(
        status_of(&router, post(a, None, segment())).await,
        StatusCode::ACCEPTED
    );
    assert_eq!(
        status_of(&router, post(a, None, segment())).await,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test(start_paused = true)]
async fn the_free_noop_job_is_not_limited() {
    let router = router(
        quick(),
        Config {
            rate_limit_jobs: 1,
            daily_job_cap: 1,
            ..config()
        },
    );
    for _ in 0..5 {
        let noop = json!({"operation": "noop"});
        assert_eq!(
            status_of(&router, post(Some("10.0.0.1"), None, noop)).await,
            StatusCode::ACCEPTED
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_forwarded_header_is_ignored_unless_the_operator_says_to_trust_it() {
    let router = router(
        quick(),
        Config {
            rate_limit_jobs: 1,
            ..config()
        },
    );
    let a = Some("10.0.0.1");
    assert_eq!(
        status_of(&router, post(a, Some("1.1.1.1"), segment())).await,
        StatusCode::ACCEPTED
    );
    // Same connection, a different forged address: still the same client.
    assert_eq!(
        status_of(&router, post(a, Some("2.2.2.2"), segment())).await,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test(start_paused = true)]
async fn behind_a_proxy_the_last_forwarded_address_is_the_client() {
    let router = router(
        quick(),
        Config {
            rate_limit_jobs: 1,
            client_ip_header: Some("X-Forwarded-For".into()),
            ..config()
        },
    );
    let proxy = Some("10.0.0.1");
    // The client can write anything at the front of the list; only the proxy's own addition,
    // the last entry, counts.
    assert_eq!(
        status_of(&router, post(proxy, Some("1.1.1.1, 9.9.9.9"), segment())).await,
        StatusCode::ACCEPTED
    );
    assert_eq!(
        status_of(&router, post(proxy, Some("2.2.2.2, 9.9.9.9"), segment())).await,
        StatusCode::TOO_MANY_REQUESTS,
        "a forged first entry doesn't make a new client"
    );
    assert_eq!(
        status_of(&router, post(proxy, Some("8.8.8.8"), segment())).await,
        StatusCode::ACCEPTED
    );
    // A missing or unreadable header falls back to the connection's own address.
    assert_eq!(
        status_of(&router, post(proxy, Some("not-an-ip"), segment())).await,
        StatusCode::ACCEPTED
    );
    assert_eq!(
        status_of(&router, post(proxy, None, segment())).await,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test(start_paused = true)]
async fn requests_with_no_known_address_share_one_bucket() {
    let router = router(
        quick(),
        Config {
            rate_limit_jobs: 1,
            ..config()
        },
    );
    assert_eq!(
        status_of(&router, post(None, None, segment())).await,
        StatusCode::ACCEPTED
    );
    assert_eq!(
        status_of(&router, post(None, None, segment())).await,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test(start_paused = true)]
async fn the_daily_cap_stops_everyone_then_starts_again() {
    let router = router(
        quick(),
        Config {
            daily_job_cap: 3,
            ..config()
        },
    );
    for client in ["10.0.0.1", "10.0.0.2", "10.0.0.3"] {
        assert_eq!(
            status_of(&router, post(Some(client), None, segment())).await,
            StatusCode::ACCEPTED
        );
    }
    let (status, headers, body) = send(&router, post(Some("10.0.0.4"), None, segment())).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "daily_limit_reached");
    assert_eq!(headers["retry-after"], "86400");

    pass(24 * 60 * 60 + 1).await;
    assert_eq!(
        status_of(&router, post(Some("10.0.0.4"), None, segment())).await,
        StatusCode::ACCEPTED
    );
}

#[tokio::test(start_paused = true)]
async fn a_job_that_could_not_start_gives_its_unit_of_the_cap_back() {
    // Room for one job at a time, two per day.
    let router = router(
        Script::Hang,
        Config {
            max_jobs: 1,
            daily_job_cap: 2,
            ..config()
        },
    );
    let a = Some("10.0.0.1");
    let (status, _, body) = send(&router, post(a, None, segment())).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let id = body["id"].as_str().unwrap().to_string();

    let (status, _, body) = send(&router, post(a, None, segment())).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        body["error"]["code"], "too_many_jobs",
        "full, not out of budget"
    );

    let cancel = Request::builder()
        .method(Method::DELETE)
        .uri(format!("/jobs/{id}"))
        .body(Body::empty())
        .unwrap();
    assert_eq!(status_of(&router, cancel).await, StatusCode::NO_CONTENT);

    // Had the refused request kept its unit, this one would be out of budget.
    assert_eq!(
        status_of(&router, post(a, None, segment())).await,
        StatusCode::ACCEPTED
    );
    let (status, _, body) = send(&router, post(a, None, segment())).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "daily_limit_reached");
}

#[tokio::test(start_paused = true)]
async fn a_client_over_its_own_limit_does_not_use_up_the_services_budget() {
    let router = router(
        quick(),
        Config {
            rate_limit_jobs: 1,
            daily_job_cap: 2,
            ..config()
        },
    );
    assert_eq!(
        status_of(&router, post(Some("10.0.0.1"), None, segment())).await,
        StatusCode::ACCEPTED
    );
    for _ in 0..5 {
        assert_eq!(
            status_of(&router, post(Some("10.0.0.1"), None, segment())).await,
            StatusCode::TOO_MANY_REQUESTS
        );
    }
    assert_eq!(
        status_of(&router, post(Some("10.0.0.2"), None, segment())).await,
        StatusCode::ACCEPTED
    );
    let (status, _, body) = send(&router, post(Some("10.0.0.3"), None, segment())).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "daily_limit_reached");
}

#[tokio::test(start_paused = true)]
async fn a_service_with_no_engine_is_unchanged() {
    let router = app(Config {
        rate_limit_jobs: 1,
        daily_job_cap: 1,
        ..config()
    });
    for _ in 0..3 {
        assert_eq!(
            status_of(&router, post(Some("10.0.0.1"), None, segment())).await,
            StatusCode::NOT_IMPLEMENTED
        );
    }
}
