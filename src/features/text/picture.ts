/** Turns a chosen file into the stored form of a logo or sticker: a PNG no larger than needed. */
export const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_PICTURE_EDGE = 2048;
const MAX_PICTURE_BYTES = 25 * 1024 * 1024;

export class PictureError extends Error {}

export function pictureSize(width: number, height: number) {
  const scale = Math.min(1, MAX_PICTURE_EDGE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export async function preparePicture(file: File) {
  if (!PICTURE_TYPES.includes(file.type)) {
    throw new PictureError("Choose a PNG, JPG or WebP picture.");
  }
  if (file.size > MAX_PICTURE_BYTES) throw new PictureError("That picture is over 25 MB.");
  const unreadable = new PictureError("Pictoe couldn't read that picture.");
  const original = await createImageBitmap(file).catch(() => null);
  if (!original) throw unreadable;

  const size = pictureSize(original.width, original.height);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.getContext("2d")?.drawImage(original, 0, 0, size.width, size.height);
  original.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw unreadable;
  return { blob, image: await createImageBitmap(canvas), aspect: size.width / size.height };
}
