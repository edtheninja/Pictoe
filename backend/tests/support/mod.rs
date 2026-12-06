//! A scripted stand-in for a cloud provider, for tests only. It is never part of the service:
//! the shipped binary has no engine until a real one is written.
#![allow(dead_code)]

use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use pictoe_api::engine::{Engine, EngineError, EngineFuture, ImageFormat, MaskBitmap, SourceImage};

#[derive(Clone)]
pub enum Script {
    /// Succeeds, after `delay`, with a `width` x `height` mask whose bytes are `0, 1, 2, ...`.
    Mask {
        width: u32,
        height: u32,
        delay: Duration,
    },
    Rejected(&'static str),
    Failed(&'static str),
    /// Never finishes. Only a timeout or a cancel ends it.
    Hang,
}

#[derive(Default)]
pub struct Counters {
    pub started: AtomicUsize,
    pub completed: AtomicUsize,
    /// Futures that were dropped, whether they finished or were cut off.
    pub dropped: AtomicUsize,
    pub last_format: std::sync::Mutex<Option<ImageFormat>>,
    pub last_len: AtomicUsize,
}

pub struct FakeEngine {
    pub script: Script,
    pub counters: Arc<Counters>,
}

impl FakeEngine {
    pub fn new(script: Script) -> (Arc<Self>, Arc<Counters>) {
        let counters = Arc::new(Counters::default());
        (
            Arc::new(Self {
                script,
                counters: Arc::clone(&counters),
            }),
            counters,
        )
    }

    pub fn mask(width: u32, height: u32) -> (Arc<Self>, Arc<Counters>) {
        Self::new(Script::Mask {
            width,
            height,
            delay: Duration::from_millis(50),
        })
    }
}

struct DropCount(Arc<Counters>);

impl Drop for DropCount {
    fn drop(&mut self) {
        self.0.dropped.fetch_add(1, Ordering::SeqCst);
    }
}

impl Engine for FakeEngine {
    fn segment_subject(&self, image: SourceImage) -> EngineFuture<'_> {
        let script = self.script.clone();
        let counters = Arc::clone(&self.counters);
        Box::pin(async move {
            let _guard = DropCount(Arc::clone(&counters));
            counters.started.fetch_add(1, Ordering::SeqCst);
            *counters.last_format.lock().unwrap() = Some(image.format);
            counters.last_len.store(image.bytes.len(), Ordering::SeqCst);
            match script {
                Script::Mask {
                    width,
                    height,
                    delay,
                } => {
                    tokio::time::sleep(delay).await;
                    let data = (0..width * height).map(|i| (i % 256) as u8).collect();
                    let mask = MaskBitmap::new(width, height, data)?;
                    counters.completed.fetch_add(1, Ordering::SeqCst);
                    Ok(mask)
                }
                Script::Rejected(why) => Err(EngineError::Rejected(why.to_string())),
                Script::Failed(why) => Err(EngineError::Failed(why.to_string())),
                Script::Hang => std::future::pending().await,
            }
        })
    }
}

/// The smallest thing that is recognised as each photo format: just its first bytes.
pub fn png() -> String {
    STANDARD.encode([0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3])
}

pub fn jpeg() -> String {
    STANDARD.encode([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10])
}

pub fn webp() -> String {
    STANDARD.encode(b"RIFF\x10\0\0\0WEBPVP8 ")
}
