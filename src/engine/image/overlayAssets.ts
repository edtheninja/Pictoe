/**
 * The decoded pictures that image layers point to, by asset id. The page and the render Worker
 * each keep their own copy of this list. See docs/image-layer-storage.md.
 */
const assets = new Map<string, ImageBitmap>();

export const registerAsset = (id: string, image: ImageBitmap) => void assets.set(id, image);
export const getAsset = (id: string) => assets.get(id);
