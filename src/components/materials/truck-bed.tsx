import Image from "next/image";
import type { MaterialKind } from "@/lib/materials/types";
import { MaterialArt } from "./material-art";
import styles from "./talk-to-order.module.css";

const MOST = 12;

/** Where each thing sits on the bed floor, back row first, larger toward the tailgate. */
function place(index: number, count: number) {
  const rows = count <= 3 ? 1 : count <= 8 ? 2 : 3;
  const perRow = Math.ceil(count / rows);
  const row = Math.floor(index / perRow);
  const inRow = row === rows - 1 ? count - perRow * row : perRow;
  const column = index - row * perRow;
  const depth = rows === 1 ? 0.6 : row / (rows - 1);
  const size = (rows === 1 ? 20 : rows === 2 ? 19.5 : 16) * (0.86 + depth * 0.24);
  const floor = 50 + depth * 16;
  const step = Math.min(floor / inRow, size * 1.12);
  return {
    left: `${50 + (column - (inRow - 1) / 2) * step - size / 2}%`,
    bottom: `${rows === 1 ? 28 : 46 - depth * 38}%`,
    width: `${size}%`,
    zIndex: row + 1,
  };
}

/** Looking down into the truck. Whatever is on the order is lying in it. */
export function TruckBed({ load, children, className = "" }: {
  load: { key: string; kind: MaterialKind }[]; children?: React.ReactNode; className?: string;
}) {
  const shown = load.slice(-MOST);
  return (
    <div className={`relative aspect-[3/2] w-full overflow-hidden rounded-xl bg-[#1d1e20] ${className}`}>
      <Image src="/materials/truck-bed.webp" alt="" fill priority sizes="(min-width: 1024px) 900px, 100vw" className="object-cover" />
      {shown.map((item, i) => (
        <div key={item.key} className={styles.cargo} style={place(i, shown.length)}>
          <MaterialArt kind={item.kind} className="h-full w-full" />
        </div>
      ))}
      {children}
    </div>
  );
}
