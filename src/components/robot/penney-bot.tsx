import { cn } from "@/lib/utils";

/** Penney's own robot, picked by Jorge 12/30: hard hat with the company's house-and-nail P, thumbs up. */
export function PenneyBot({ className }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/penney-bot.webp" alt="" width={256} height={256} draggable={false} className={cn("rounded-full object-cover", className)} />;
}
