/**
 * HEIC import using only the browser's own decoder (no HEIC library is shipped). Where the browser
 * can decode it, the photo becomes a JPEG on opening, so saving, thumbnails, export and Batch treat
 * it like any other, and a saved photo doesn't depend on HEIC support later.
 */

export const HEIC_QUALITY = 0.95;

export class HeicError extends Error {}

const UNSUPPORTED =
  "This browser couldn't open this HEIC photo. Try Safari, or save the photo as JPG or PNG. (If this already is Safari, the file may be damaged.)";

export async function convertHeicToJpeg(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new HeicError(UNSUPPORTED));
      element.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new HeicError("Pictoe couldn't convert this HEIC photo in this browser.");
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", HEIC_QUALITY),
    );
    if (!blob) throw new HeicError("Pictoe couldn't convert this HEIC photo in this browser.");
    const name = `${file.name.replace(/\.hei[cf]$/i, "")}.jpg`;
    return new File([blob], name, { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
