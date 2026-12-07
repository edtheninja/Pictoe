//! What keeps a paid cloud engine from being run up by anyone who finds the endpoint (B3).
//!
//! There are no user accounts yet, so the only handle on "who" is the network address, and the
//! only handle on "how much" is a count of engine jobs. Two independent guards:
//!
//! * [`RateLimiter`]: each client may start a limited number of engine jobs per window.
//! * [`SpendCap`]: the whole service may start a limited number of engine jobs per day. This is
//!   the stand-in for money: set it to (your daily budget) / (what one job costs).
//!
//! Both live in memory, so they are per instance and start again from zero when the service
//! restarts. That makes them a first line of defence, not a billing control: also set a hard
//! spending limit at the provider.

use std::{collections::HashMap, net::IpAddr, sync::Mutex, time::Duration};

use tokio::time::Instant;

/// The most distinct clients tracked at once. A new client over this limit is refused until old
/// entries expire, so memory stays bounded even under a flood of addresses.
pub const MAX_TRACKED_CLIENTS: usize = 10_000;

/// How long the service-wide cap counts jobs before starting again.
pub const SPEND_WINDOW: Duration = Duration::from_secs(24 * 60 * 60);

/// Who a request counts as. IPv6 clients are reduced to their /64, because one person usually
/// controls a whole /64 and could otherwise rotate through addresses to dodge the limit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ClientKey {
    V4([u8; 4]),
    V6Prefix([u8; 8]),
    /// No address could be determined. All such requests share one bucket.
    Unknown,
}

impl ClientKey {
    pub fn from_ip(ip: IpAddr) -> Self {
        match ip {
            IpAddr::V4(v4) => Self::V4(v4.octets()),
            IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
                Some(v4) => Self::V4(v4.octets()),
                None => {
                    let octets = v6.octets();
                    Self::V6Prefix([
                        octets[0], octets[1], octets[2], octets[3], octets[4], octets[5],
                        octets[6], octets[7],
                    ])
                }
            },
        }
    }
}

/// At most `max` engine jobs per client per `window`, counted in fixed windows that start at the
/// client's first job.
pub struct RateLimiter {
    max: u32,
    window: Duration,
    max_clients: usize,
    clients: Mutex<HashMap<ClientKey, (Instant, u32)>>,
}

impl RateLimiter {
    pub fn new(max: u32, window: Duration) -> Self {
        Self::with_capacity(max, window, MAX_TRACKED_CLIENTS)
    }

    pub fn with_capacity(max: u32, window: Duration, max_clients: usize) -> Self {
        Self {
            max,
            window,
            max_clients,
            clients: Mutex::new(HashMap::new()),
        }
    }

    /// Counts one job for `client`, or says how long until they may try again.
    pub fn check(&self, client: ClientKey) -> Result<(), Duration> {
        let mut clients = self
            .clients
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let now = Instant::now();
        let window = self.window;

        if clients.len() >= self.max_clients {
            clients.retain(|_, (start, _)| now.duration_since(*start) < window);
        }
        if let Some((start, count)) = clients.get_mut(&client) {
            if now.duration_since(*start) >= window {
                *start = now;
                *count = 1;
                return Ok(());
            }
            if *count >= self.max {
                return Err(window - now.duration_since(*start));
            }
            *count += 1;
            return Ok(());
        }
        if clients.len() >= self.max_clients {
            return Err(window);
        }
        clients.insert(client, (now, 1));
        Ok(())
    }
}

/// At most `max` engine jobs for the whole service per [`SPEND_WINDOW`], counted from the first
/// job after the last reset.
pub struct SpendCap {
    max: u32,
    window: Duration,
    state: Mutex<Option<(Instant, u32)>>,
}

/// Proof that one unit of the cap was taken, so it can be given back.
#[derive(Debug, Clone, Copy)]
pub struct Reservation(Instant);

impl SpendCap {
    pub fn new(max: u32) -> Self {
        Self::with_window(max, SPEND_WINDOW)
    }

    pub fn with_window(max: u32, window: Duration) -> Self {
        Self {
            max,
            window,
            state: Mutex::new(None),
        }
    }

    /// Takes one unit, or says how long until the cap starts again.
    pub fn try_acquire(&self) -> Result<Reservation, Duration> {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let now = Instant::now();
        match state.as_mut() {
            Some((start, count)) if now.duration_since(*start) < self.window => {
                if *count >= self.max {
                    return Err(self.window - now.duration_since(*start));
                }
                *count += 1;
                Ok(Reservation(*start))
            }
            _ => {
                *state = Some((now, 1));
                Ok(Reservation(now))
            }
        }
    }

    /// Gives a unit back when the job it was for never started. A unit from an earlier window is
    /// ignored, so it cannot reduce the count of the current one.
    pub fn release(&self, reservation: Reservation) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some((start, count)) = state.as_mut() {
            if *start == reservation.0 {
                *count = count.saturating_sub(1);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    fn v4(last: u8) -> ClientKey {
        ClientKey::from_ip(IpAddr::V4(Ipv4Addr::new(10, 0, 0, last)))
    }

    #[tokio::test(start_paused = true)]
    async fn a_client_gets_its_allowance_then_a_wait_that_counts_down() {
        let limiter = RateLimiter::new(2, Duration::from_secs(100));
        assert!(limiter.check(v4(1)).is_ok());
        tokio::time::advance(Duration::from_secs(10)).await;
        assert!(limiter.check(v4(1)).is_ok());
        tokio::time::advance(Duration::from_secs(30)).await;
        assert_eq!(limiter.check(v4(1)), Err(Duration::from_secs(60)));
        assert!(limiter.check(v4(2)).is_ok(), "another client is unaffected");
        tokio::time::advance(Duration::from_secs(61)).await;
        assert!(limiter.check(v4(1)).is_ok(), "the window has passed");
    }

    #[tokio::test(start_paused = true)]
    async fn ipv6_clients_share_a_bucket_across_their_64() {
        let limiter = RateLimiter::new(1, Duration::from_secs(100));
        let a = ClientKey::from_ip("2001:db8:1:2:aaaa::1".parse::<Ipv6Addr>().unwrap().into());
        let b = ClientKey::from_ip("2001:db8:1:2:bbbb::9".parse::<Ipv6Addr>().unwrap().into());
        let other = ClientKey::from_ip("2001:db8:1:3::1".parse::<Ipv6Addr>().unwrap().into());
        assert_eq!(a, b);
        assert!(limiter.check(a).is_ok());
        assert!(limiter.check(b).is_err());
        assert!(limiter.check(other).is_ok());
    }

    #[test]
    fn an_ipv4_mapped_ipv6_address_is_the_same_client_as_its_ipv4() {
        let mapped: IpAddr = "::ffff:10.0.0.1".parse().unwrap();
        assert_eq!(ClientKey::from_ip(mapped), v4(1));
    }

    #[tokio::test(start_paused = true)]
    async fn a_full_table_refuses_newcomers_until_old_entries_expire() {
        let limiter = RateLimiter::with_capacity(5, Duration::from_secs(100), 2);
        assert!(limiter.check(v4(1)).is_ok());
        assert!(limiter.check(v4(2)).is_ok());
        assert_eq!(limiter.check(v4(3)), Err(Duration::from_secs(100)));
        assert!(
            limiter.check(v4(1)).is_ok(),
            "a known client still counts normally"
        );
        tokio::time::advance(Duration::from_secs(101)).await;
        assert!(limiter.check(v4(3)).is_ok(), "expired entries made room");
    }

    #[tokio::test(start_paused = true)]
    async fn the_cap_counts_down_then_starts_again() {
        let cap = SpendCap::with_window(2, Duration::from_secs(1000));
        assert!(cap.try_acquire().is_ok());
        assert!(cap.try_acquire().is_ok());
        tokio::time::advance(Duration::from_secs(400)).await;
        assert_eq!(cap.try_acquire().unwrap_err(), Duration::from_secs(600));
        tokio::time::advance(Duration::from_secs(601)).await;
        assert!(cap.try_acquire().is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn a_released_unit_can_be_used_again_but_never_from_an_old_window() {
        let cap = SpendCap::with_window(1, Duration::from_secs(1000));
        let first = cap.try_acquire().unwrap();
        assert!(cap.try_acquire().is_err());
        cap.release(first);
        let again = cap.try_acquire().unwrap();

        tokio::time::advance(Duration::from_secs(1001)).await;
        let next_window = cap.try_acquire().unwrap();
        cap.release(again); // from the old window: must not free the new window's unit
        assert!(cap.try_acquire().is_err());
        cap.release(next_window);
        assert!(cap.try_acquire().is_ok());
    }
}
