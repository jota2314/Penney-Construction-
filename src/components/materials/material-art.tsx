import { pictureFor } from "@/lib/materials/pictures";
import type { MaterialKind } from "@/lib/materials/types";

/** The stock photo closest to what the item is, cut out so it can sit on a card. */
export function MaterialArt({ kind, name, className }: { kind: MaterialKind; name: string; className?: string }) {
  // Small static cut-outs already sized for this use.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/materials/${pictureFor(kind, name)}.webp`} alt="" className={className} draggable={false} />;
}

/** The crew's photo or the shop's photo when there is one, the stock photo when there is not. */
export function MaterialPicture({ kind, src, name, className = "" }: {
  kind: MaterialKind; src?: string | null; name: string; className?: string;
}) {
  return (
    <div className={`shrink-0 overflow-hidden rounded-md bg-[#e9e7e3] ${className}`}>
      {src
        // Signed storage links and local previews: next/image has nothing to add.
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt={name} className="h-full w-full object-cover" />
        : <MaterialArt kind={kind} name={name} className="h-full w-full object-contain p-[7%]" />}
    </div>
  );
}
