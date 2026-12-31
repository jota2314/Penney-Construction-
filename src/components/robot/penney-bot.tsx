import { cn } from "@/lib/utils";

/** Penney's own robot, picked by Jorge 12/30: hard hat with the company's house-and-nail P, thumbs up. Cut out, no circle around it (12/31). */
export function PenneyBot({ className }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/penney-bot-cutout.webp" alt="" width={288} height={288} draggable={false} className={cn("object-contain", className)} />;
}
