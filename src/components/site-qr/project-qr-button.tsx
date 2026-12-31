"use client";

import Link from "next/link";
import { Printer, QrCode as QrIcon } from "lucide-react";
import { QrCode } from "@/components/site-qr/qr-code";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** The job's site QR, just the code, in the job's top card. Tap it for a big one to scan and the printable door sign. */
export function ProjectQrButton({ projectId, projectName, url, open, className }: {
  projectId: string;
  projectName: string;
  url: string | null;
  open: boolean;
  className?: string;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={`Show the site QR for ${projectName}`}
          className={cn("flex h-[5.5rem] w-[5.5rem] shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-white transition-transform hover:scale-[1.03] active:scale-95 md:h-28 md:w-28", className)}
        >
          {url ? <QrCode value={url} title={`Scan to open ${projectName}`} className="h-full w-full" /> : <QrIcon className="h-10 w-10 text-stone-500" />}
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="pr-8">{projectName}</DialogTitle>
          <DialogDescription>
            {!url
              ? "The QR couldn't load. Open the site sign to try again."
              : open
                ? "Anyone on site can scan this and post photos to the job. No account needed."
                : "Photo posting opens when this is a live job. The printed code stays the same."}
          </DialogDescription>
        </DialogHeader>
        {url && <QrCode value={url} title={`Scan to open ${projectName}`} className="mx-auto aspect-square w-full max-w-72 rounded-xl" />}
        <Link href={`/job-qr/${projectId}`} className="flex h-12 items-center justify-center gap-2 rounded-lg bg-primary text-[15px] font-semibold text-primary-foreground hover:bg-primary/90">
          <Printer className="h-4 w-4" />Print site sign
        </Link>
      </DialogContent>
    </Dialog>
  );
}
