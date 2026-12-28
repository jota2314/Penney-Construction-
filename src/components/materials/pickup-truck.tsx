import type { MaterialKind } from "@/lib/materials/types";
import { MaterialArt } from "./material-art";
import styles from "./talk-to-order.module.css";

/** Rick's truck. The bed fills with whatever is on the order; `leaving` drives it off. */
export function PickupTruck({ load, leaving = false }: {
  load: { key: string; kind: MaterialKind }[]; leaving?: boolean;
}) {
  const shown = load.slice(-10);
  return (
    <div className={`${styles.truck} ${leaving ? styles.leaving : ""}`} aria-hidden="true">
      <div className={styles.bed}>
        {shown.map((item, i) => (
          <span key={item.key} className={styles.cargo} style={{ left: `${(i % 5) * 18.5}%`, bottom: `${Math.floor(i / 5) * 40}%`, zIndex: 10 - i }}>
            <MaterialArt kind={item.kind} className="h-full w-full" />
          </span>
        ))}
      </div>
      <svg viewBox="0 0 340 140" className="relative z-10 block w-full">
        <ellipse cx="172" cy="129" rx="158" ry="5" fill="#000" opacity=".13" />
        <path d="M12 68h170v42H20a8 8 0 0 1-8-8Z" fill="#D9660B" /><path d="M8 62h178v9H8Z" fill="#B4510A" />
        <path d="M182 70V28a8 8 0 0 1 8-8h46a12 12 0 0 1 10 5l25 37 44 9a13 13 0 0 1 11 13v26H182Z" fill="#E8750F" />
        <path d="M194 31h26v31h-26Zm33 0h7a7 7 0 0 1 6 3l19 28h-32Z" fill="#CFE6EE" /><path d="m199 58 17-22M232 58l9-15" stroke="#F1FAFD" strokeWidth="4" />
        <path d="M223 66v44M182 71v39" stroke="#B4510A" strokeWidth="2" /><rect x="229" y="73" width="13" height="4" rx="2" fill="#8F3F06" />
        <path d="M313 78h13v11h-9a4 4 0 0 1-4-4Z" fill="#FFF1C2" /><path d="M12 76h7v14h-7Z" fill="#A3180F" /><path d="M6 104h20v8H6Zm294 0h32v8h-32Z" fill="#5B5550" />
        <text x="140" y="95" textAnchor="middle" fill="#FFF4E8" fontSize="16" fontWeight="700" letterSpacing="1.5">PENNEY</text>
        {[68, 272].map((x) => (
          <g key={x}>
            <path d={`M${x - 29} 110a29 29 0 0 1 58 0Z`} fill="#3A3531" />
            <g className={styles.wheel} style={{ transformOrigin: `${x}px 110px` }}>
              <circle cx={x} cy="110" r="21" fill="#211E1C" /><circle cx={x} cy="110" r="11" fill="#C9C4BE" />
              <path d={`M${x} 100v20M${x - 10} 110h20`} stroke="#7D766F" strokeWidth="3" />
            </g>
          </g>
        ))}
      </svg>
    </div>
  );
}
