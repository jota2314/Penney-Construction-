/** Stores Penney buys material from, taken from booked receipts (June to December 2026). */
export const STORES: { name: string; sells: string; find: string }[] = [
  { name: "Home Depot", sells: "general material, fasteners, electrical, small plumbing, tools, paint supplies, one-off items", find: "Home Depot Danvers MA" },
  { name: "Building Center of Essex", sells: "framing lumber, sheathing, LVLs, decking, exterior trim, siding, doors and windows, insulation", find: "Building Center Essex MA" },
  { name: "Building Center of Gloucester", sells: "same as Essex, closer to Gloucester and Rockport jobs", find: "Building Center Gloucester MA" },
  { name: "Moynihan Lumber", sells: "framing lumber, siding, flooring", find: "Moynihan Lumber Beverly MA" },
  { name: "Jackson Lumber & Millwork", sells: "doors, windows, interior trim and millwork", find: "Jackson Lumber and Millwork MA" },
  { name: "Aubuchon Ace Hardware", sells: "small hardware, last-minute items", find: "Aubuchon Ace Hardware MA" },
  { name: "Lowe's", sells: "general material, plumbing, insulation", find: "Lowe's Danvers MA" },
  { name: "ABC Supply", sells: "roofing and siding", find: "ABC Supply MA" },
  { name: "Floor & Decor", sells: "tile, setting material, flooring", find: "Floor and Decor MA" },
  { name: "Fitzgerald Tile", sells: "tile, setting material, shower systems", find: "Fitzgerald Tile Woburn MA" },
  { name: "Peabody Supply", sells: "plumbing fixtures and fittings", find: "Peabody Supply MA" },
  { name: "Timberline Enterprises", sells: "fasteners, insulation, paint, contractor supplies", find: "Timberline Enterprises Gloucester MA" },
];

export function mapsLink(store: string): string {
  const query = STORES.find((s) => s.name === store)?.find ?? `${store} MA`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
