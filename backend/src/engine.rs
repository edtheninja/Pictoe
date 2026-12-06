//! The seam between the job API and whatever does the cloud work (B3).
//!
//! The routes only know this trait, so a provider can be swapped without touching them. Nothing
//! in this module talks to a provider or fakes a result: with no engine configured the service
//! keeps answering `501`, exactly as before.

use std::{fmt, future::Future, pin::Pin};

/// Longest side of a mask, in pixels. Keep equal to `MAX_RASTER_MASK_SIDE` in the editor's
/// `src/types/editor.ts`: a larger mask would be refused by the editor.
pub const MAX_MASK_SIDE: u32 = 1024;

/// The photo formats the engine accepts, recognised by their first bytes (never by file name or
/// a client-supplied type).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
    Jpeg,
    Png,
    Webp,
}

impl ImageFormat {
    pub fn sniff(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
            Some(Self::Jpeg)
        } else if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
            Some(Self::Png)
        } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            Some(Self::Webp)
        } else {
            None
        }
    }
}

/// A photo sent for processing. It lives only as long as the job; it is never logged or stored.
pub struct SourceImage {
    pub format: ImageFormat,
    pub bytes: Vec<u8>,
}

impl fmt::Debug for SourceImage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "SourceImage({:?}, {} bytes)",
            self.format,
            self.bytes.len()
        )
    }
}

/// A cut-out: one byte of coverage per pixel (0 none, 255 full), row by row, laid over the whole
/// photo. Only [`MaskBitmap::new`] makes one, so every mask in the system is already one the
/// editor will accept.
#[derive(Clone, PartialEq, Eq)]
pub struct MaskBitmap {
    width: u16,
    height: u16,
    data: Vec<u8>,
}

impl MaskBitmap {
    /// A mask of `width` x `height` pixels, each side 1 to [`MAX_MASK_SIDE`], with exactly one
    /// byte per pixel. Anything else is a provider bug and is refused.
    pub fn new(width: u32, height: u32, data: Vec<u8>) -> Result<Self, EngineError> {
        let sides_ok =
            (1..=MAX_MASK_SIDE).contains(&width) && (1..=MAX_MASK_SIDE).contains(&height);
        if !sides_ok || data.len() as u64 != u64::from(width) * u64::from(height) {
            return Err(EngineError::Failed(format!(
                "unusable mask: {width}x{height} with {} bytes",
                data.len()
            )));
        }
        Ok(Self {
            width: width as u16,
            height: height as u16,
            data,
        })
    }

    pub fn width(&self) -> u16 {
        self.width
    }

    pub fn height(&self) -> u16 {
        self.height
    }

    pub fn data(&self) -> &[u8] {
        &self.data
    }
}

impl fmt::Debug for MaskBitmap {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "MaskBitmap({}x{})", self.width, self.height)
    }
}

/// Why the engine did not produce a result. The text is for the service's own logs and must not
/// contain any part of the photo. It is never sent to the editor.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EngineError {
    /// The engine understood the request but cannot use this photo (too small, no subject...).
    Rejected(String),
    /// Anything else that went wrong: the provider is down, answered nonsense, ran out of quota.
    Failed(String),
}

impl fmt::Display for EngineError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(why) => write!(f, "rejected: {why}"),
            Self::Failed(why) => write!(f, "failed: {why}"),
        }
    }
}

pub type EngineFuture<'a> =
    Pin<Box<dyn Future<Output = Result<MaskBitmap, EngineError>> + Send + 'a>>;

/// Does the cloud work. Implementations hold any provider credentials themselves and keep them
/// out of logs and errors. The job runs the returned future under a timeout, and cancelling the
/// job drops it, so an implementation must stop its provider call when it is dropped (an HTTP
/// request that is simply dropped does).
pub trait Engine: Send + Sync + 'static {
    /// Cut out the photo's main subject.
    fn segment_subject(&self, image: SourceImage) -> EngineFuture<'_>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_are_recognised_by_their_first_bytes() {
        assert_eq!(
            ImageFormat::sniff(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0]),
            Some(ImageFormat::Jpeg)
        );
        assert_eq!(
            ImageFormat::sniff(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0]),
            Some(ImageFormat::Png)
        );
        assert_eq!(
            ImageFormat::sniff(b"RIFF\x10\0\0\0WEBPVP8 "),
            Some(ImageFormat::Webp)
        );
    }

    #[test]
    fn anything_else_is_not_a_photo() {
        for bytes in [
            &b""[..],
            b"hello",
            b"GIF89a",
            b"RIFF\x10\0\0\0WAVEfmt ",
            b"RIFF\x10\0\0\0WEB",
            &[0xFF, 0xD8],
            &[0x89, b'P', b'N', b'G'],
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
        ] {
            assert_eq!(ImageFormat::sniff(bytes), None, "{bytes:?}");
        }
    }

    #[test]
    fn a_mask_must_match_its_size_and_stay_within_the_limit() {
        assert!(MaskBitmap::new(4, 3, vec![0; 12]).is_ok());
        assert!(MaskBitmap::new(1024, 1024, vec![0; 1024 * 1024]).is_ok());
        for (w, h, len) in [
            (0, 3, 0),
            (3, 0, 0),
            (4, 3, 11),
            (4, 3, 13),
            (1025, 1, 1025),
            (1, 1025, 1025),
            (70_000, 1, 70_000),
        ] {
            assert!(
                MaskBitmap::new(w, h, vec![0; len]).is_err(),
                "{w}x{h} {len}"
            );
        }
    }

    #[test]
    fn debug_output_never_includes_pixels_or_photo_bytes() {
        let mask = MaskBitmap::new(2, 2, vec![7; 4]).unwrap();
        assert_eq!(format!("{mask:?}"), "MaskBitmap(2x2)");
        let photo = SourceImage {
            format: ImageFormat::Png,
            bytes: vec![1, 2, 3],
        };
        assert_eq!(format!("{photo:?}"), "SourceImage(Png, 3 bytes)");
    }
}
