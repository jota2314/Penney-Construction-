import type { Added } from "@/lib/robot/types";

/** A small copy of a photo, so the assistant can look at it. The full photo is what gets stored. */
async function smaller(file: File): Promise<string | undefined> {
  try {
    const img = await createImageBitmap(file);
    const by = Math.min(1, 1400 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * by); c.height = Math.round(img.height * by);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const data = c.toDataURL("image/jpeg", 0.75).split(",")[1];
    return data.length < 900_000 ? data : undefined;
  } catch { return undefined; } // A kind of picture this browser cannot open: it is still stored.
}

export async function addFile(file: File): Promise<Added> {
  const res = await fetch("/api/robot/file", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: file.name, type: file.type }) });
  const place = await res.json().catch(() => null) as { path?: string; url?: string; error?: string } | null;
  if (!res.ok || !place?.path || !place.url) throw new Error(place?.error ?? `${file.name} could not be added.`);
  const put = await fetch(place.url, { method: "PUT", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
  if (!put.ok) throw new Error(`${file.name} could not be added.`);
  return { name: file.name, path: place.path, ...(file.type.startsWith("image/") ? { picture: await smaller(file) } : {}) };
}
