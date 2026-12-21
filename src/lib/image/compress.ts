/**
 * Downscale + JPEG-compress an image in the browser before upload. Field photos
 * straight off a phone are multi-MB (and on iPhone often HEIC), which is what
 * stalls the direct-to-storage upload on weak job-site signal. Shrinking to a
 * sane max dimension and re-encoding as JPEG makes the upload small, fast, and
 * a consistent format.
 *
 * Returns a JPEG Blob. Throws if the image can't be decoded (e.g. a HEIC the
 * browser can't render) — callers should fall back to the original file.
 */
export async function compressImage(
  file: Blob,
  maxDim = 1600,
  quality = 0.82,
): Promise<Blob> {
  // Decode straight to a small size first. Loading a 50-200 MP photo (Samsung
  // high-res mode, ~20 MB) at full size into an <img> runs the browser out of
  // memory, which left those photos unshrunk and too big for the server.
  let source: CanvasImageSource;
  let width: number;
  let height: number;
  let release = () => {};
  try {
    const bitmap = await decodeSmall(file, maxDim);
    source = bitmap;
    width = bitmap.width;
    height = bitmap.height;
    release = () => bitmap.close();
  } catch {
    const img = await decodeImg(file);
    source = img.el;
    width = img.el.width;
    height = img.el.height;
    release = img.release;
  }

  try {
    const longest = Math.max(width, height) || maxDim;
    const scale = Math.min(1, maxDim / longest);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not supported");
    ctx.drawImage(source, 0, 0, w, h);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    if (!blob) throw new Error("Could not encode image");
    return blob;
  } finally {
    release();
  }
}

/**
 * Decode at reduced size. Only the width is given so the browser keeps the
 * aspect ratio; a portrait photo comes out a little taller than maxDim and the
 * canvas step trims it. The EXIF rotation is applied ("from-image").
 */
async function decodeSmall(file: Blob, maxDim: number): Promise<ImageBitmap> {
  if (typeof createImageBitmap !== "function") throw new Error("createImageBitmap not supported");
  return createImageBitmap(file, {
    resizeWidth: maxDim,
    resizeQuality: "high",
    imageOrientation: "from-image",
  });
}

async function decodeImg(file: Blob): Promise<{ el: HTMLImageElement; release: () => void }> {
  const url = URL.createObjectURL(file);
  try {
    const el = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Could not decode image"));
      i.src = url;
    });
    return { el, release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}
