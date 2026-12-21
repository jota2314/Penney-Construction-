"use client";

import { useEffect, useState } from "react";
import { Loader2, CloudUpload } from "lucide-react";
import { subscribeUploadQueue, retryPhotoUploads, dismissLostPhotos, type QueueState } from "@/lib/upload/daily-log-upload-queue";
import { useRouter } from "next/navigation";

/**
 * Floating banner that shows daily-log photo upload progress. Mounts
 * once at the layout root so users see uploads continuing as they
 * navigate away from the composer.
 */
export function UploadQueueBanner() {
  const router = useRouter();
  const [state, setState] = useState<QueueState>({ pending: 0, inFlight: 0, total: 0, completed: 0, failed: 0, memoryOnly: 0 });

  useEffect(() => {
    const unsubscribe = subscribeUploadQueue(setState);
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => router.refresh(), 400); };
    const retry = () => { void retryPhotoUploads(); };
    window.addEventListener("daily-log-photo-saved", refresh);
    window.addEventListener("online", retry);
    return () => { unsubscribe(); clearTimeout(refreshTimer); window.removeEventListener("daily-log-photo-saved", refresh); window.removeEventListener("online", retry); };
  }, [router]);

  const uploading = state.pending + state.inFlight > 0;
  // Once drained, keep failures on screen (the queue clears them after a delay).
  const lost = state.lost ?? 0;
  const tooBig = state.tooBig ?? 0;
  if (!uploading && state.failed === 0 && !state.recoveryError) {
    if (lost === 0 && tooBig === 0) return null;
    // Saved copies the phone could no longer read. They were dropped so the
    // banner can't sit on "uploading" forever; the originals are in the gallery.
    return (
      <div
        className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 flex w-[min(92vw,24rem)] items-center gap-2 rounded-2xl bg-zinc-900/95 backdrop-blur-md border border-red-500/50 px-4 py-2 shadow-xl shadow-black/40"
      >
        <CloudUpload className="h-4 w-4 shrink-0 text-red-400" />
        <span className="text-xs font-medium text-red-300">
          {lost > 0 && <>{lost} photo{lost > 1 ? "s" : ""} from an earlier post could not be read on this phone. </>}
          {tooBig > 0 && <>{tooBig} photo{tooBig > 1 ? "s were" : " was"} too large to upload. </>}
          Open that post and add {lost + tooBig > 1 ? "them" : "it"} again from your gallery.
        </span>
        <button type="button" onClick={() => dismissLostPhotos()} className="shrink-0 text-xs font-semibold text-amber-300">OK</button>
      </div>
    );
  }

  const done = state.completed;
  const total = state.total;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div
      className={`fixed bottom-20 left-1/2 -translate-x-1/2 z-50 inline-flex items-center gap-2 rounded-full bg-zinc-900/95 backdrop-blur-md border px-4 py-2 shadow-xl shadow-black/40 ${
        state.failed > 0 && !uploading ? "border-red-500/50" : "border-amber-500/40"
      }`}
      style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom, 0.5rem))" }}
    >
      <CloudUpload className={`h-4 w-4 ${state.failed > 0 && !uploading ? "text-red-400" : "text-amber-400"}`} />
      {uploading ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
          <span className="text-xs font-medium text-zinc-100">Uploading photos — keep the app open</span>
          <span className="font-mono text-xs text-amber-400 tabular-nums">
            {done}/{total}
          </span>
          <span className="text-[10px] text-zinc-500 tabular-nums">{pct}%</span>
        </>
      ) : (
        <span className="text-xs font-medium text-red-300">
          {state.recoveryError || (state.memoryOnly > 0
            ? `${state.failed} photo${state.failed > 1 ? "s" : ""} not uploaded yet. Keep the app open and tap Retry`
            : `${state.failed} photo${state.failed > 1 ? "s" : ""} saved on this device, waiting to upload`)}
        </span>
      )}
      {!uploading && <button type="button" onClick={() => void retryPhotoUploads()} className="text-xs font-semibold text-amber-300">Retry</button>}
      {uploading && state.failed > 0 && (
        <span className="text-[10px] font-medium text-red-400">{state.failed} failed</span>
      )}
    </div>
  );
}
