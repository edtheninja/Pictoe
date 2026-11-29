/**
 * Colour profile handling for Pictoe's photos.
 *
 * Pictoe edits and exports in sRGB. Two jobs follow from that:
 *  1. Say what happened to a photo that came in with another profile (a wide-gamut one from a
 *     phone or camera): the browser converts it to sRGB as it opens the photo, which tones down
 *     the most saturated colours, and the person should be told.
 *  2. Say sRGB in the exported file, with a profile (JPEG) or the PNG sRGB chunk, so no program has
 *     to guess. (A WebP without a profile is sRGB by its own specification, so it is left as it is.)
 *
 * This never converts a pixel: the browser does the conversion; this reads the source's profile to
 * report it, and tags the output. Everything is total: anything unreadable gives "unreadable" or the
 * same bytes back, never an exception.
 */
import {
  buildIccSegments,
  findIccProfile,
  isJpeg,
  readJpegLayout,
  withIccSegments,
} from "./jpegSegments";
import { findPngColour, isPng, withSrgbChunks } from "./pngChunks";
import { findWebpIcc, isWebp } from "./webpChunks";
import { blobReader, type RangeReader } from "./rangeReader";
import { buildSrgbProfile, parseIccProfile, type ProfileSummary } from "./iccProfile";

export type SourceColour =
  /** No profile: sRGB is assumed, as everywhere on the web. */
  | { kind: "none" }
  | { kind: "srgb" }
  /** Wider than sRGB (Display P3, Adobe RGB, ProPhoto and so on). */
  | { kind: "wide"; name: string | null }
  /** Some other profile: converted to sRGB too. */
  | { kind: "other"; name: string | null }
  /** A profile is there but couldn't be read, so nothing is claimed about it. */
  | { kind: "unreadable" };

const MAX_JPEG_READ = 1_048_576; // profiles sit with the other metadata at the start

function fromSummary(summary: ProfileSummary | null): SourceColour {
  if (!summary) return { kind: "unreadable" };
  // A grey profile only describes tone, not hue, so there is nothing worth telling the person.
  if (summary.colorSpace === "GRAY") return { kind: "srgb" };
  if (summary.kind === "srgb") return { kind: "srgb" };
  return { kind: summary.kind, name: summary.description };
}

/** Inflates the zlib data of a PNG profile. Null if it can't (damaged, too big, or no support). */
export async function inflateZlib(data: Uint8Array, maxBytes: number): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const stream = new DecompressionStream("deflate");
    const writer = stream.writable.getWriter();
    writer.write(data as BufferSource).catch(() => {});
    writer.close().catch(() => {});
    const out = stream.readable.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await out.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await out.cancel();
        return null;
      }
      parts.push(value);
    }
    const joined = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      joined.set(p, at);
      at += p.length;
    }
    return joined;
  } catch {
    return null;
  }
}

/** The colour profile a photo came in with, read from the original file. */
export async function readSourceColourFromReader(reader: RangeReader): Promise<SourceColour> {
  try {
    const head = await reader.read(0, 16);
    if (isJpeg(head)) {
      const bytes = await reader.read(0, Math.min(reader.size, MAX_JPEG_READ));
      const layout = readJpegLayout(bytes);
      if (!layout) return { kind: "none" };
      const profile = findIccProfile(bytes, layout);
      if (profile) return fromSummary(parseIccProfile(profile));
      // Profile segments that are there but don't add up are "unreadable", not "none".
      const hasPieces = layout.segments.some(
        (s) =>
          s.marker === 0xe2 && bytes[s.payloadStart] === 0x49 && bytes[s.payloadStart + 1] === 0x43,
      );
      return hasPieces ? { kind: "unreadable" } : { kind: "none" };
    }
    if (isPng(head)) {
      const colour = await findPngColour(reader);
      if (colour.iccp) {
        const profile = await inflateZlib(colour.iccp.compressed, 2_000_000);
        return profile ? fromSummary(parseIccProfile(profile)) : { kind: "unreadable" };
      }
      return colour.srgb ? { kind: "srgb" } : { kind: "none" };
    }
    if (isWebp(head)) {
      const profile = await findWebpIcc(reader);
      return profile ? fromSummary(parseIccProfile(profile)) : { kind: "none" };
    }
    return { kind: "none" };
  } catch {
    return { kind: "unreadable" };
  }
}

export const readSourceColour = (file: Blob) => readSourceColourFromReader(blobReader(file));

/** What to tell the person about the photo's colour, or null when there is nothing to tell. */
export function describeSourceColour(colour: SourceColour | undefined): string | null {
  if (!colour) return null;
  if (colour.kind === "wide") {
    const name = colour.name ? `the ${colour.name} colour profile` : "a wide-gamut colour profile";
    return `This photo uses ${name}, which holds more colour than sRGB. Pictoe works in sRGB, so its most saturated colours are brought into range.`;
  }
  if (colour.kind === "other") {
    const name = colour.name ? ` (${colour.name})` : "";
    return `This photo has its own colour profile${name}. Pictoe works in sRGB, so its colours are converted.`;
  }
  return null;
}

/**
 * The exported image tagged as sRGB: a profile in a JPEG, the sRGB chunk in a PNG. A WebP is left
 * as it is (no profile means sRGB there). The very same bytes back for anything else, or if it
 * can't be done. Never throws.
 */
export function tagAsSrgb(image: Uint8Array): Uint8Array {
  try {
    if (isJpeg(image)) return withIccSegments(image, buildIccSegments(buildSrgbProfile()));
    if (isPng(image)) return withSrgbChunks(image);
    return image;
  } catch {
    return image;
  }
}

/** The exported image tagged as sRGB; the same blob back if nothing changed. */
export async function withSrgbTag(image: Blob): Promise<Blob> {
  try {
    const bytes = new Uint8Array(await image.arrayBuffer());
    const out = tagAsSrgb(bytes);
    return out === bytes ? image : new Blob([out as BlobPart], { type: image.type });
  } catch {
    return image;
  }
}
