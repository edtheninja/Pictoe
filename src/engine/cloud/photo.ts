import type { SourceImage } from "@/types/editor";
import { rasterSizeFor } from "@/engine/image/maskRaster";

/**
 * What is sent to the cloud engine: the original photo, made smaller, as a fresh JPEG.
 *
 * - Smaller: a cut-out mask is at most 1024 pixels on its long side, so more pixels would only
 *   cost upload time and money.
 * - A fresh JPEG drawn on a canvas: this drops everything that is not pixels (location, camera
 *   and date metadata, colour profiles). Only the picture leaves the device.
 * - The original, not the edited picture: a mask covers the whole source image, so it still fits
 *   after any crop, rotation or adjustment.
 */
export const CLOUD_PHOTO_MAX_SIDE = 1024;
export const CLOUD_PHOTO_QUALITY = 0.9;

export type PhotoPlan = { width: number; height: number };

/** The size to send: the photo's shape, its long side at most [CLOUD_PHOTO_MAX_SIDE]. */
export function planPhoto(width: number, height: number): PhotoPlan {
  return rasterSizeFor(width, height, CLOUD_PHOTO_MAX_SIDE);
}

/** Standard base64 of some bytes. Chunked, because spreading a big array into one call overflows
 *  the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export type PreparedPhoto = {
  /** Base64 of the JPEG, ready for the request. */
  base64: string;
  width: number;
  height: number;
  /** Size of the JPEG itself, before base64. */
  bytes: number;
};

/** Draws the source smaller onto a white canvas (so transparency doesn't turn black) and encodes
 *  it. Needs a browser; the maths it relies on is tested on its own. */
export async function preparePhoto(source: SourceImage): Promise<PreparedPhoto> {
  const { width, height } = planPhoto(source.width, source.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare the photo.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source.element, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", CLOUD_PHOTO_QUALITY),
  );
  canvas.width = 0; // release the pixels now rather than at the next garbage collection
  canvas.height = 0;
  if (!blob) throw new Error("This browser couldn't prepare the photo.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { base64: bytesToBase64(bytes), width, height, bytes: bytes.length };
}
