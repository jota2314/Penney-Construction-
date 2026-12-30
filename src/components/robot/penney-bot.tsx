/** Penney's own robot: an orange hard hat with the house-and-nail P from the company logo. */
export function PenneyBot({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 116" aria-hidden className={className}>
      {/* ears */}
      <rect x="9" y="61" width="18" height="30" rx="9" fill="#FF6200" />
      <rect x="93" y="61" width="18" height="30" rx="9" fill="#FF6200" />
      {/* head */}
      <rect x="18" y="42" width="84" height="70" rx="29" fill="#FFFFFF" />
      <path d="M18 83v0a29 29 0 0 0 29 29h26a29 29 0 0 0 29-29c-8 13-22 19-42 19s-34-6-42-19Z" fill="#CBD0D0" />
      {/* face */}
      <rect x="28" y="61" width="64" height="38" rx="19" fill="#2B2B2B" />
      <path d="M39 80c2.500-7 11.500-7 14 0M67 80c2.500-7 11.500-7 14 0" fill="none" stroke="#FF8A3D" strokeWidth="5" strokeLinecap="round" />
      <path d="M54.500 87c3 3.600 8 3.600 11 0" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
      {/* hard hat */}
      <path d="M20 50C20 21 38 5 60 5s40 16 40 45Z" fill="#FF6200" />
      <path d="M30 42c1-15 8-25 18-30-6 8-9 18-10 30Z" fill="#FF9350" />
      <rect x="10" y="46" width="100" height="11" rx="5.500" fill="#E25200" />
      {/* the company mark */}
      <path d="M60 9 80 25.500h-4V46H44V25.500h-4Z" fill="#434343" />
      <path d="M54.500 16h7.600v1c-1 .1-1.500.5-1.500 1.500v18.500L58.500 42.500 56.400 37V19.500c0-1.700-.6-2.300-1.900-2.500Z" fill="#D9DDDD" />
      <path d="M63.300 16c5 .1 7.200 2.200 7.200 5.700 0 3.700-2.500 5.800-8.300 5.900v-1.200c2.700-.2 3.600-1.700 3.600-4.700 0-2.700-.8-4.200-2.500-4.600Z" fill="#FF6200" />
    </svg>
  );
}
