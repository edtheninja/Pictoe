import type { SourceImage } from "@/types/editor";
import { carryPhotoInfo } from "./carryPhotoInfo";
import { convertHeicToJpeg, HeicError } from "./heic";
import { checkImageSize, isHeic, readImageSize } from "./limits";
import { convertTiffToPng, looksLikeTiff, TiffError } from "./tiff";

export const ACCEPTED_TYPES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/tiff",
  "image/heic",
  "image/heif",
];

/** For file pickers. Extensions are listed too, for systems that give these files no type. */
export const ACCEPT_ATTRIBUTE = `${ACCEPTED_TYPES.join(",")},.tif,.tiff,.heic,.heif`;

/**
 * Whether a file is one Pictoe can open, by what the browser says it is. Some systems give a TIFF
 * or HEIC no type at all, so an empty type is accepted when the name has one of their extensions.
 */
export function isAcceptedFile(file: Pick<File, "type" | "name">): boolean {
  return (
    ACCEPTED_TYPES.includes(file.type) ||
    (file.type === "" && /\.(tiff?|hei[cf])$/i.test(file.name))
  );
}

export class ImageLoadError extends Error {}

export async function loadImageFile(original: File): Promise<SourceImage> {
  if (!isAcceptedFile(original)) {
    throw new ImageLoadError(
      "Pictoe supports JPG, PNG, WebP, AVIF, TIFF and HEIC (in Safari) images right now. Try another file.",
    );
  }

  // A TIFF can't be drawn by a browser, so it becomes a lossless PNG first (its size is checked
  // before it is decoded). From here on the photo is that PNG.
  let file = original;
  let convertedFrom: "heic" | "tiff" | null = null;
  const start = new Uint8Array(await original.slice(0, 262144).arrayBuffer());
  if (isHeic(start)) {
    // Checked before decoding, like every other format.
    const size = readImageSize(start);
    if (size) {
      const check = checkImageSize(size.width, size.height);
      if (!check.ok) throw new ImageLoadError(check.message);
    }
    try {
      file = await convertHeicToJpeg(original);
      convertedFrom = "heic";
    } catch (error) {
      throw new ImageLoadError(
        error instanceof HeicError ? error.message : "Pictoe couldn't convert this HEIC photo.",
      );
    }
  } else if (looksLikeTiff(start)) {
    try {
      file = await convertTiffToPng(original);
      convertedFrom = "tiff";
    } catch (error) {
      throw new ImageLoadError(
        error instanceof TiffError
          ? error.message
          : "Pictoe couldn't convert this TIFF. Try saving it as a JPG or PNG.",
      );
    }
  } else if (original.type === "image/tiff" || original.type === "") {
    // Called a TIFF (or given no type) but not one.
    throw new ImageLoadError("Pictoe couldn't open this file as a TIFF. It may be damaged.");
  }

  // Check the size from the file header first, so a huge (or deliberately misleading) image is
  // refused before the browser tries to decode it.
  const header = readImageSize(new Uint8Array(await file.slice(0, 262144).arrayBuffer()));
  if (header) {
    const check = checkImageSize(header.width, header.height);
    if (!check.ok) throw new ImageLoadError(check.message);
  }

  const url = URL.createObjectURL(file);
  try {
    const element = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () =>
        reject(
          new ImageLoadError(
            file.type === "image/avif"
              ? // Older browsers can't open AVIF at all, and a damaged file fails the same way.
                "This browser couldn't open this AVIF image. It may be damaged, or this browser may be too old to read AVIF. Try another browser, or save the photo as JPG, PNG or WebP."
              : "Pictoe couldn't open this image. It may be damaged — try another one.",
          ),
        );
      img.src = url;
    });
    // Unrecognised headers fall through to here, so the real size is checked once more.
    const decoded = checkImageSize(element.naturalWidth, element.naturalHeight);
    if (!decoded.ok) throw new ImageLoadError(decoded.message);
    if (convertedFrom) {
      file = await carryPhotoInfo(original, file, convertedFrom, {
        width: element.naturalWidth,
        height: element.naturalHeight,
      });
    }
    return {
      element,
      width: element.naturalWidth,
      height: element.naturalHeight,
      name: file.name,
      type: file.type,
      blob: file, //File extends Blob, so this is free - just threading it through
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}
