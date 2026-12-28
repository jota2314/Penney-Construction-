import type { MaterialKind } from "@/lib/materials/types";

/**
 * A drawn picture for every kind of material, so a card never shows a blank
 * box while the shop photos fill in. Same light source and palette throughout.
 */
const ART: Record<MaterialKind, React.ReactNode> = {
  sheet: (
    <>
      {[0, 1, 2, 3].map((i) => (
        <g key={i} transform={`translate(0 ${-i * 6})`}>
          <path d="M8 46 34 57 58 44 32 34Z" fill="#E2B981" />
          <path d="M8 46v4l26 11v-4Z" fill="#B98647" />
          <path d="M34 57v4l24-13v-4Z" fill="#9A6B35" />
        </g>
      ))}
      <path d="M17 28c8 1 14 5 24 4M23 25c8 1 13 5 22 4" stroke="#C99A5C" strokeWidth="1.4" fill="none" />
    </>
  ),
  board: (
    <>
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(0 ${-i * 8})`}>
          <path d="M8 46 34 57 58 44 32 34Z" fill="#8DB4D6" />
          <path d="M8 46v5l26 11v-5Z" fill="#E8E4DC" />
          <path d="M34 57v5l24-13v-5Z" fill="#CFC9BE" />
        </g>
      ))}
      <path d="m14 29 26 10.500M40 39.500l13-7" stroke="#6C97BD" strokeWidth="1.2" fill="none" />
    </>
  ),
  lumber: (
    <>
      {[[8, 44], [22, 44], [15, 33], [29, 33], [22, 22]].map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <path d={`M${x} ${y}l16-12h13l-16 12Z`} fill="#EBC78F" />
          <path d={`M${x + 13} ${y}l16-12v9l-16 12Z`} fill="#A87539" />
          <rect x={x} y={y} width="13" height="9" fill="#D3A061" />
          <circle cx={x + 6.5} cy={y + 4.5} r="2.4" fill="none" stroke="#A87539" />
        </g>
      ))}
    </>
  ),
  fastener: (
    <>
      <path d="M9 32h34v23H9Z" fill="#E27A1F" /><path d="m43 32 11-7v22l-11 8Z" fill="#B55A10" />
      <path d="m9 32 11-7h34l-11 7Z" fill="#7A3B08" /><rect x="14" y="38" width="24" height="11" rx="1" fill="#FFF3E2" />
      {[18, 26, 34, 42].map((x, i) => (
        <g key={x} transform={`rotate(${i * 9 - 12} ${x} 20)`}>
          <path d={`M${x - 1.5} 13h3v13l-1.5 4-1.5-4Z`} fill="#A9B0B6" /><rect x={x - 4} y="10" width="8" height="3" rx="1.5" fill="#DDE2E6" />
        </g>
      ))}
      <path d="M19 43h14" stroke="#B55A10" strokeWidth="2" />
    </>
  ),
  bucket: (
    <>
      <path d="M14 22h36l-4 35a3 3 0 0 1-3 3H21a3 3 0 0 1-3-3Z" fill="#EDEFF1" /><path d="M41 22h9l-4 35a3 3 0 0 1-3 3h-6Z" fill="#C6CCD1" />
      <ellipse cx="32" cy="21" rx="20" ry="5.5" fill="#FFF" stroke="#B9C0C6" /><path d="M16.5 34h31l-1.5 14H18Z" fill="#E27A1F" />
      <path d="M13 23C14 5 50 5 51 23" fill="none" stroke="#8A939A" strokeWidth="2" />
    </>
  ),
  bag: (
    <>
      <path d="M14 12c10 3 26 3 36 0 3 14 3 32 0 46-10-3-26-3-36 0-3-14-3-32 0-46Z" fill="#D9CDB8" />
      <path d="M42 13.500c3-.4 6-1 8-1.5 3 14 3 32 0 46-2-.6-5-1-8-1.5 3-13 3-29 0-43Z" fill="#B8A98E" />
      <rect x="17" y="26" width="26" height="17" fill="#3B6E8F" /><path d="M22 32h16M22 37h10" stroke="#FFF" strokeWidth="2.4" />
    </>
  ),
  roll: (
    <>
      <path d="M20 16h28v32H20Z" fill="#F0A9B4" /><ellipse cx="48" cy="32" rx="9" ry="16" fill="#D98593" /><ellipse cx="20" cy="32" rx="9" ry="16" fill="#F8CBD2" />
      <ellipse cx="20" cy="32" rx="5.5" ry="10" fill="none" stroke="#D98593" strokeWidth="1.6" /><ellipse cx="20" cy="32" rx="2" ry="4" fill="#8F4652" />
      <path d="M48 48c4 4 8 5 11 4v5c-9 1-30 0-39-9Z" fill="#E799A6" />
    </>
  ),
  pipe: (
    <>
      <path d="M12 48V28a10 10 0 0 1 10-10h30" fill="none" stroke="#A65B2A" strokeWidth="13" />
      <path d="M12 48V28a10 10 0 0 1 10-10h30" fill="none" stroke="#D98A52" strokeWidth="9" />
      <path d="M9.5 47V28a12 12 0 0 1 12-12h30" fill="none" stroke="#F4BE95" strokeWidth="2" />
      <rect x="3.5" y="46" width="17" height="9" rx="2" fill="#8F4A1E" /><rect x="50" y="9.5" width="9" height="17" rx="2" fill="#8F4A1E" />
    </>
  ),
  wire: (
    <>
      {[21, 16, 11].map((r) => <circle key={r} cx="31" cy="32" r={r} fill="none" stroke={r === 16 ? "#D9A514" : "#F2C230"} strokeWidth="5" />)}
      <path d="M50 41c5 5 4 11 9 13" fill="none" stroke="#F2C230" strokeWidth="5" /><path d="m57 52 5 1m-6 1 4 4" stroke="#B9692E" strokeWidth="2" />
    </>
  ),
  tile: (
    <>
      {[[10, 10], [33, 10], [10, 33], [33, 33]].map(([x, y], i) => (
        <g key={i}><rect x={x} y={y} width="21" height="21" rx="1.5" fill={i % 3 ? "#8FB0AE" : "#A9C6C3"} /><path d={`M${x + 3} ${y + 14}l11-11`} stroke="#DCECEA" strokeWidth="2" /></g>
      ))}
    </>
  ),
  tube: (
    <g transform="rotate(38 32 32)">
      <path d="m29 3 3-3 3 3 2 13h-10Z" fill="#F4F6F7" /><rect x="24" y="15" width="16" height="41" rx="2" fill="#EDEFF1" /><path d="M35 15h3a2 2 0 0 1 2 2v37a2 2 0 0 1-2 2h-3Z" fill="#C6CCD1" />
      <rect x="24" y="23" width="16" height="22" fill="#2F7D5B" /><path d="M28 29h8M28 34h8" stroke="#FFF" strokeWidth="2" />
    </g>
  ),
  paint: (
    <>
      <path d="M13 24h38v31c0 6-38 6-38 0Z" fill="#CBD1D6" /><path d="M42 24h9v31c0 2-4 3.5-9 4Z" fill="#9FA8AF" /><ellipse cx="32" cy="24" rx="19" ry="5.5" fill="#E9ECEE" />
      <ellipse cx="32" cy="24" rx="14.5" ry="3.8" fill="#3B6E8F" /><path d="M20 27c0 6 0 12 3 12s1-7 4-7 1 14 4 14 2-12 2-18Z" fill="#3B6E8F" />
      <path d="M13 26C10 6 54 6 51 26" fill="none" stroke="#8A939A" strokeWidth="1.8" />
    </>
  ),
  door: (
    <>
      <path d="M16 6h32v53H16Z" fill="#9A6B35" /><path d="M19 9h26v50H19Z" fill="#EFE7DA" />
      <path d="M23 13h8v18h-8Zm10 0h8v18h-8ZM23 35h8v19h-8Zm10 0h8v19h-8Z" fill="none" stroke="#C9BBA3" strokeWidth="1.8" /><circle cx="42.5" cy="33" r="1.9" fill="#B07C1E" />
    </>
  ),
  window: (
    <>
      <rect x="11" y="7" width="42" height="48" fill="#F4F6F7" stroke="#A9B0B6" strokeWidth="1.5" /><path d="M16 12h32v17H16Zm0 21h32v17H16Z" fill="#A8D0E2" />
      <path d="M20 26 32 14M27 26l8-8M20 47l12-12" stroke="#E4F3FA" strokeWidth="2.4" /><rect x="8" y="55" width="48" height="4" fill="#C6CCD1" />
    </>
  ),
  tool: (
    <>
      <path d="M8 18h34v14H8Z" fill="#E9B214" /><path d="M42 20h8v10h-8Z" fill="#4A5157" /><path d="M50 23.500h11v3H50Z" fill="#A9B0B6" />
      <path d="M14 32h13l-3 16H11Z" fill="#2E3438" /><path d="M7 47h21v10H7Z" fill="#E9B214" /><path d="M27 32h5c0 5-2 7-6 7Z" fill="#4A5157" /><path d="M13 22h16" stroke="#7A5C00" strokeWidth="2.4" />
    </>
  ),
  hardware: (
    <>
      <path d="M12 10h9v30h30v9H12Z" fill="#B7BEC4" /><path d="M21 40V10l5 4v21h25l0 5Z" fill="#8A939A" />
      {[[16.5, 17], [16.5, 27], [28, 44.5], [39, 44.5], [47, 44.5]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2" fill="#4A5157" />)}
    </>
  ),
  safety: (
    <>
      <path d="M10 42c0-32 44-32 44 0Z" fill="#E27A1F" /><path d="M27 18h10v24H27Z" fill="#F6A04D" /><path d="M5 41h54c0 6-6 8-27 8S5 47 5 41Z" fill="#B55A10" />
    </>
  ),
  other: (
    <>
      <path d="m32 8 24 11v26L32 57 8 45V19Z" fill="#D3A061" /><path d="m32 30 24-11v26L32 57Z" fill="#A87539" /><path d="m32 8 24 11-24 11L8 19Z" fill="#EBC78F" />
      <path d="m20 13.5 24 11v8l-5 2v-8l-24-11Z" fill="#F6E3C0" />
    </>
  ),
};

export function MaterialArt({ kind, className }: { kind: MaterialKind; className?: string }) {
  return <svg viewBox="0 0 64 64" className={className} aria-hidden="true">{ART[kind]}</svg>;
}

/** The shop's photo or the crew's photo when there is one, the drawing when there is not. */
export function MaterialPicture({ kind, src, name, className = "" }: {
  kind: MaterialKind; src?: string | null; name: string; className?: string;
}) {
  return (
    <div className={`shrink-0 overflow-hidden rounded-lg bg-[#F3EDE3] dark:bg-[#352e27] ${className}`}>
      {src
        // Signed storage links and local previews: next/image has nothing to add.
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt={name} className="h-full w-full object-cover" />
        : <MaterialArt kind={kind} className="h-full w-full p-[9%]" />}
    </div>
  );
}
