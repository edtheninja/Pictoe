import type { SourceImage } from "@/types/editor";
import { checkImageSize, readImageSize } from "./limits";
import { convertTiffToPng, looksLikeTiff, TiffError } from "./tiff";

export const ACCEPTED_TYPES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/tiff",
];

/**
 * Whether a file is one Pictoe can open, by what the browser says it is. Some systems give a TIFF
 * no type at all, so an empty type is accepted when the name ends in .tif or .tiff.
 */
export function isAcceptedFile(file: Pick<File, "type" | "name">): boolean {
  return ACCEPTED_TYPES.includes(file.type) || (file.type === "" && /\.tiff?$/i.test(file.name));
}

export class ImageLoadError extends Error {}

export async function loadImageFile(original: File): Promise<SourceImage> {
  if (!isAcceptedFile(original)) {
    throw new ImageLoadError(
      "Pictoe supports JPG, PNG, WebP, AVIF and TIFF images right now. Try another file.",
    );
  }

  // A TIFF can't be drawn by a browser, so it becomes a lossless PNG first (its size is checked
  // before it is decoded). From here on the photo is that PNG.
  let file = original;
  if (looksLikeTiff(new Uint8Array(await original.slice(0, 8).arrayBuffer()))) {
    try {
      file = await convertTiffToPng(original);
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
