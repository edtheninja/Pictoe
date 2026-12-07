use std::{fmt, net::SocketAddr, time::Duration};

/// Everything the service needs to know about its environment.
#[derive(Debug, Clone)]
pub struct Config {
    pub addr: SocketAddr,
    /// Browser origins allowed to call the API. An explicit list, never a wildcard.
    pub allowed_origins: Vec<String>,
    pub max_body_bytes: usize,
    pub request_timeout: Duration,
    /// Most jobs held at once; further requests are refused rather than queued without bound.
    pub max_jobs: usize,
    /// How long a finished job stays readable before it is forgotten.
    pub finished_job_ttl: Duration,
    /// How long the harmless `noop` operation pretends to work. Real operations replace this.
    pub noop_duration: Duration,
    /// How long the cloud engine may take on one job before it is given up on.
    pub job_timeout: Duration,
    /// Most bytes of finished results (cut-out masks) kept in memory at once. When a new result
    /// would go over, the oldest finished jobs are forgotten first.
    pub max_result_bytes: usize,
    /// Engine jobs one client may start per `rate_limit_window`.
    pub rate_limit_jobs: u32,
    pub rate_limit_window: Duration,
    /// Engine jobs the whole service may start per day. Set it to (daily budget) / (cost of one
    /// job). It resets when the service restarts, so also set a hard limit at the provider.
    pub daily_job_cap: u32,
    /// Name of a request header that carries the real client address, for when the service sits
    /// behind a proxy that sets it (e.g. `X-Forwarded-For`, `Fly-Client-IP`). Leave unset when
    /// clients connect directly: the header is then ignored, because a client could forge it.
    pub client_ip_header: Option<String>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            addr: SocketAddr::from(([127, 0, 0, 1], 8787)),
            allowed_origins: vec!["http://localhost:8080".to_string()],
            max_body_bytes: 64 * 1024,
            request_timeout: Duration::from_secs(30),
            max_jobs: 1000,
            finished_job_ttl: Duration::from_secs(3600),
            noop_duration: Duration::from_millis(1500),
            job_timeout: Duration::from_secs(60),
            max_result_bytes: 64 * 1024 * 1024,
            rate_limit_jobs: 10,
            rate_limit_window: Duration::from_secs(3600),
            daily_job_cap: 200,
            client_ip_header: None,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ConfigError {
    InvalidAddr(String),
    InvalidOrigin(String),
    InvalidNumber { key: &'static str, value: String },
    InvalidHeaderName(String),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidAddr(v) => write!(f, "PICTOE_ADDR must look like 127.0.0.1:8787, got {v:?}"),
            Self::InvalidOrigin(v) => write!(
                f,
                "PICTOE_ALLOWED_ORIGINS needs explicit origins like https://app.example.com (no wildcard, path or trailing slash), got {v:?}"
            ),
            Self::InvalidNumber { key, value } => {
                write!(f, "{key} must be a positive whole number, got {value:?}")
            }
            Self::InvalidHeaderName(v) => {
                write!(f, "PICTOE_CLIENT_IP_HEADER must be a header name like X-Forwarded-For, got {v:?}")
            }
        }
    }
}

impl std::error::Error for ConfigError {}

fn number(
    lookup: &impl Fn(&str) -> Option<String>,
    key: &'static str,
    default: u64,
) -> Result<u64, ConfigError> {
    match lookup(key) {
        None => Ok(default),
        Some(raw) => match raw.trim().parse::<u64>() {
            Ok(n) if n > 0 => Ok(n),
            _ => Err(ConfigError::InvalidNumber { key, value: raw }),
        },
    }
}

fn small_number(
    lookup: &impl Fn(&str) -> Option<String>,
    key: &'static str,
    default: u32,
) -> Result<u32, ConfigError> {
    let n = number(lookup, key, u64::from(default))?;
    u32::try_from(n).map_err(|_| ConfigError::InvalidNumber {
        key,
        value: n.to_string(),
    })
}

fn valid_origin(origin: &str) -> bool {
    let rest = origin
        .strip_prefix("https://")
        .or_else(|| origin.strip_prefix("http://"));
    match rest {
        Some(host) => !host.is_empty() && !host.contains(['/', '*', ' ', '?', '#']),
        None => false,
    }
}

impl Config {
    /// Reads settings through `lookup`: the process environment in `main`, a map in tests.
    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        let mut config = Self::default();

        if let Some(raw) = lookup("PICTOE_ADDR") {
            config.addr = raw
                .trim()
                .parse()
                .map_err(|_| ConfigError::InvalidAddr(raw.clone()))?;
        }

        if let Some(raw) = lookup("PICTOE_ALLOWED_ORIGINS") {
            let origins: Vec<String> = raw.split(',').map(|o| o.trim().to_string()).collect();
            if let Some(bad) = origins.iter().find(|o| !valid_origin(o)) {
                return Err(ConfigError::InvalidOrigin(bad.clone()));
            }
            config.allowed_origins = origins;
        }

        config.max_body_bytes = number(
            &lookup,
            "PICTOE_MAX_BODY_BYTES",
            config.max_body_bytes as u64,
        )? as usize;
        config.request_timeout = Duration::from_secs(number(
            &lookup,
            "PICTOE_REQUEST_TIMEOUT_SECS",
            config.request_timeout.as_secs(),
        )?);
        config.max_jobs = number(&lookup, "PICTOE_MAX_JOBS", config.max_jobs as u64)? as usize;
        config.finished_job_ttl = Duration::from_secs(number(
            &lookup,
            "PICTOE_JOB_TTL_SECS",
            config.finished_job_ttl.as_secs(),
        )?);
        config.job_timeout = Duration::from_secs(number(
            &lookup,
            "PICTOE_JOB_TIMEOUT_SECS",
            config.job_timeout.as_secs(),
        )?);
        config.max_result_bytes = number(
            &lookup,
            "PICTOE_MAX_RESULT_BYTES",
            config.max_result_bytes as u64,
        )? as usize;
        config.rate_limit_jobs =
            small_number(&lookup, "PICTOE_RATE_LIMIT_JOBS", config.rate_limit_jobs)?;
        config.rate_limit_window = Duration::from_secs(number(
            &lookup,
            "PICTOE_RATE_LIMIT_WINDOW_SECS",
            config.rate_limit_window.as_secs(),
        )?);
        config.daily_job_cap = small_number(&lookup, "PICTOE_DAILY_JOB_CAP", config.daily_job_cap)?;
        if let Some(raw) = lookup("PICTOE_CLIENT_IP_HEADER") {
            let name = raw.trim().to_string();
            if axum::http::HeaderName::from_bytes(name.as_bytes()).is_err() {
                return Err(ConfigError::InvalidHeaderName(raw));
            }
            config.client_ip_header = Some(name);
        }
        // One mask can be this big, so a smaller budget could never hold even one result.
        if config.max_result_bytes < MIN_RESULT_BYTES {
            return Err(ConfigError::InvalidNumber {
                key: "PICTOE_MAX_RESULT_BYTES",
                value: config.max_result_bytes.to_string(),
            });
        }
        Ok(config)
    }
}

/// The largest single result: a 1024 x 1024 mask, one byte a pixel.
pub const MIN_RESULT_BYTES: usize = 1024 * 1024;

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn from(pairs: &[(&str, &str)]) -> Result<Config, ConfigError> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        Config::from_lookup(|key| map.get(key).cloned())
    }

    #[test]
    fn defaults_are_safe_and_local() {
        let c = from(&[]).unwrap();
        assert_eq!(c.addr.to_string(), "127.0.0.1:8787");
        assert_eq!(c.allowed_origins, vec!["http://localhost:8080"]);
        assert_eq!(c.max_body_bytes, 64 * 1024);
    }

    #[test]
    fn reads_overrides() {
        let c = from(&[
            ("PICTOE_ADDR", "0.0.0.0:9000"),
            (
                "PICTOE_ALLOWED_ORIGINS",
                "https://a.example, https://b.example:8443",
            ),
            ("PICTOE_MAX_JOBS", "5"),
            ("PICTOE_JOB_TTL_SECS", "60"),
        ])
        .unwrap();
        assert_eq!(c.addr.port(), 9000);
        assert_eq!(
            c.allowed_origins,
            vec!["https://a.example", "https://b.example:8443"]
        );
        assert_eq!(c.max_jobs, 5);
        assert_eq!(c.finished_job_ttl, Duration::from_secs(60));
    }

    #[test]
    fn engine_limits_have_defaults_and_can_be_set() {
        let c = from(&[]).unwrap();
        assert_eq!(c.job_timeout, Duration::from_secs(60));
        assert_eq!(c.max_result_bytes, 64 * 1024 * 1024);
        let c = from(&[
            ("PICTOE_JOB_TIMEOUT_SECS", "20"),
            ("PICTOE_MAX_RESULT_BYTES", "2097152"),
        ])
        .unwrap();
        assert_eq!(c.job_timeout, Duration::from_secs(20));
        assert_eq!(c.max_result_bytes, 2 * 1024 * 1024);
    }

    #[test]
    fn a_result_budget_too_small_for_one_mask_is_refused() {
        assert!(matches!(
            from(&[("PICTOE_MAX_RESULT_BYTES", "1000")]),
            Err(ConfigError::InvalidNumber { .. })
        ));
        assert!(from(&[("PICTOE_MAX_RESULT_BYTES", "1048576")]).is_ok());
    }

    #[test]
    fn protection_limits_have_defaults_and_can_be_set() {
        let c = from(&[]).unwrap();
        assert_eq!(
            (c.rate_limit_jobs, c.rate_limit_window),
            (10, Duration::from_secs(3600))
        );
        assert_eq!(c.daily_job_cap, 200);
        assert_eq!(c.client_ip_header, None);
        let c = from(&[
            ("PICTOE_RATE_LIMIT_JOBS", "3"),
            ("PICTOE_RATE_LIMIT_WINDOW_SECS", "60"),
            ("PICTOE_DAILY_JOB_CAP", "50"),
            ("PICTOE_CLIENT_IP_HEADER", " X-Forwarded-For "),
        ])
        .unwrap();
        assert_eq!(
            (c.rate_limit_jobs, c.rate_limit_window),
            (3, Duration::from_secs(60))
        );
        assert_eq!(c.daily_job_cap, 50);
        assert_eq!(c.client_ip_header.as_deref(), Some("X-Forwarded-For"));
    }

    #[test]
    fn bad_protection_settings_are_refused() {
        for key in ["PICTOE_RATE_LIMIT_JOBS", "PICTOE_DAILY_JOB_CAP"] {
            for bad in ["0", "-1", "lots", "99999999999"] {
                assert!(
                    matches!(from(&[(key, bad)]), Err(ConfigError::InvalidNumber { .. })),
                    "{key}={bad}"
                );
            }
        }
        for bad in ["", "bad header", "x:y", "é"] {
            assert!(
                matches!(
                    from(&[("PICTOE_CLIENT_IP_HEADER", bad)]),
                    Err(ConfigError::InvalidHeaderName(_))
                ),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn rejects_a_bad_address() {
        assert!(matches!(
            from(&[("PICTOE_ADDR", "not-an-address")]),
            Err(ConfigError::InvalidAddr(_))
        ));
    }

    #[test]
    fn rejects_wildcards_paths_and_empty_origins() {
        for bad in [
            "*",
            "https://*.example.com",
            "https://a.example/",
            "a.example",
            "",
            "ftp://a",
        ] {
            assert!(
                matches!(
                    from(&[("PICTOE_ALLOWED_ORIGINS", bad)]),
                    Err(ConfigError::InvalidOrigin(_))
                ),
                "should reject {bad:?}"
            );
        }
        assert!(from(&[("PICTOE_ALLOWED_ORIGINS", "https://ok.example,*")]).is_err());
    }

    #[test]
    fn rejects_zero_and_non_numbers() {
        for bad in ["0", "-3", "ten", ""] {
            assert!(
                matches!(
                    from(&[("PICTOE_MAX_JOBS", bad)]),
                    Err(ConfigError::InvalidNumber { .. })
                ),
                "should reject {bad:?}"
            );
        }
    }
}
