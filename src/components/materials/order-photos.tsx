"use client";

import { useRef, useState } from "react";
import { Check, ImagePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { compressImage } from "@/lib/image/compress";

interface Picture { key: string; blob: Blob; preview: string; lineId: string | null; name: string; path: string | null }
interface OrderPhotosProps {
  token: string; number: string; job: string; pickup: boolean; practice: boolean;
  lines: { id: string; name: string; hasPhoto: boolean }[];
}
const MAX = 20;

/** Opened from Claude on a phone: pick the pictures, say what they are, send. */
export function OrderPhotos({ token, number, job, pickup, practice, lines }: OrderPhotosProps) {
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [busy, setBusy] = useState<"reading" | "sending" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const batch = useRef<string | null>(null);

  const change = (key: string, update: Partial<Picture>) => {
    batch.current = null;
    setPictures((all) => all.map((p) => (p.key === key ? { ...p, ...update } : p)));
  };

  const pick = async (files: File[]) => {
    if (!files.length) return;
    setError(null);
    setBusy("reading");
    batch.current = null;
    const room = MAX - pictures.length;
    let bad = 0;
    for (const file of files.slice(0, room)) {
      try {
        const blob = await compressImage(file, 1600, 0.8);
        const added: Picture = { key: crypto.randomUUID(), blob, preview: URL.createObjectURL(blob), lineId: null, name: "", path: null };
        setPictures((all) => [...all, added]);
      } catch { bad++; }
    }
    if (bad) setError(`${bad} ${bad === 1 ? "picture" : "pictures"} would not open. Try taking a screenshot of it.`);
    else if (files.length > room) setError(`Up to ${MAX} pictures at a time.`);
    setBusy(null);
  };

  const post = async (body: BodyInit, json = false) => {
    const res = await fetch("/api/order-photos", {
      method: "POST", body, headers: { "x-photo-link": token, ...(json ? { "Content-Type": "application/json" } : {}) },
    });
    const out = (await res.json().catch(() => null)) as { path?: string; added?: number; error?: string } | null;
    if (!res.ok || !out) throw new Error(out?.error ?? "That did not go through. Try again.");
    return out;
  };

  const send = async () => {
    if (!pickup && pictures.some((p) => !p.lineId && !p.name.trim())) return setError("Say what each new item is, so Rick gets the right thing.");
    setError(null);
    setBusy("sending");
    batch.current ??= crypto.randomUUID();
    try {
      const done: Picture[] = [];
      for (const p of pictures) {
        let path = p.path;
        if (!path) {
          const form = new FormData();
          form.set("photo", p.blob, "picture.jpg");
          path = (await post(form)).path!;
          // Kept, so a dropped signal picks up where it stopped.
          setPictures((all) => all.map((x) => (x.key === p.key ? { ...x, path } : x)));
        }
        done.push({ ...p, path });
      }
      const { added } = await post(JSON.stringify({
        batch: batch.current, pictures: done.map((p) => ({ path: p.path, lineId: p.lineId, name: p.name.trim() })),
      }), true);
      setSent(added ?? done.length);
    } catch (e) {
      setError(e instanceof Error && !/fetch|network|load failed/i.test(e.message) ? e.message : "No signal. Your pictures are still here, try again.");
    }
    setBusy(null);
  };

  if (sent) {
    return (
      <div className="pt-10 text-center">
        <Check className="mx-auto h-14 w-14 text-green-600" aria-hidden />
        <h1 className="mt-4 text-3xl font-bold">{practice ? "Practice pictures sent" : "Rick has them"}</h1>
        <p className="mt-2 text-muted-foreground">{sent} {sent === 1 ? "picture" : "pictures"} on {number}, {job}.</p>
        <Button size="lg" variant="outline" className="mt-8 h-14 w-full text-base" onClick={() => { batch.current = null; setPictures([]); setSent(0); }}>Add more</Button>
      </div>
    );
  }

  return (
    <>
      {practice && <p className="mb-4 rounded-md bg-amber-100 px-3 py-2 text-sm font-medium text-amber-950">Practice order. Rick will not see this.</p>}
      <h1 className="text-3xl font-bold">Pictures for Rick</h1>
      <p className="mt-1 text-muted-foreground">{pickup ? "Pick up at " : ""}{job}, {number}</p>
      <input
        ref={input} type="file" accept="image/*" multiple className="hidden" aria-label="Choose pictures"
        onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void pick(files); }}
      />
      <Button size="lg" variant={pictures.length ? "outline" : "default"} className="mt-6 h-16 w-full text-lg" disabled={!!busy || pictures.length >= MAX} onClick={() => input.current?.click()}>
        <ImagePlus className="h-6 w-6" />{busy === "reading" ? "Getting them ready..." : pictures.length ? "Add more" : "Choose pictures"}
      </Button>
      <ul className="mt-6 space-y-4">
        {pictures.map((p, i) => (
          <li key={p.key} className="flex gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.preview} alt={`Picture ${i + 1}`} className="h-28 w-28 shrink-0 rounded-md object-cover" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex gap-2">
                <select
                  value={p.lineId ?? ""} disabled={!!busy} aria-label={`What picture ${i + 1} is for`}
                  onChange={(e) => change(p.key, { lineId: e.target.value || null })}
                  className="h-11 min-w-0 flex-1 rounded-md border bg-background px-2 text-base"
                >
                  <option value="">Something new</option>
                  {lines.map((l) => <option key={l.id} value={l.id}>{l.name}{l.hasPhoto ? " (replace picture)" : ""}</option>)}
                </select>
                <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" disabled={!!busy} aria-label={`Remove picture ${i + 1}`} onClick={() => { batch.current = null; URL.revokeObjectURL(p.preview); setPictures((all) => all.filter((x) => x.key !== p.key)); }}>
                  <X className="h-5 w-5" />
                </Button>
              </div>
              {!p.lineId && (
                <Input value={p.name} maxLength={160} disabled={!!busy} className="h-11 text-base" aria-label={`What is in picture ${i + 1}`}
                  placeholder={pickup ? "What is it? (optional)" : "What is it?"} onChange={(e) => change(p.key, { name: e.target.value })} />
              )}
            </div>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-4 text-sm font-medium text-destructive">{error}</p>}
      {pictures.length > 0 && (
        <Button size="lg" className="mt-6 h-16 w-full text-lg" disabled={!!busy} onClick={() => void send()}>
          {busy === "sending" ? "Sending..." : `Send ${pictures.length} ${pictures.length === 1 ? "picture" : "pictures"}`}
        </Button>
      )}
    </>
  );
}
