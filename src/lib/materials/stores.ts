export interface Place { lat: number; lng: number }
export interface Branch extends Place { address: string }
export interface Store { name: string; sells: string; branches: Branch[] }

/**
 * Stores Penney buys material from, and the branches on the booked receipts
 * (June to December 2026). A store with no branch still works: the drive
 * button searches for it, it just cannot be placed on the route map.
 */
export const STORES: Store[] = [
  { name: "Home Depot", sells: "general material, fasteners, electrical, small plumbing, tools, paint supplies, one-off items", branches: [
    { address: "235 Independence Way, Danvers, MA", lat: 42.55508, lng: -70.9351 },
    { address: "92 Newbury St, Danvers, MA", lat: 42.56416, lng: -70.97779 },
    { address: "50 Traders Way, Salem, MA", lat: 42.50255, lng: -70.92352 },
    { address: "60 Walkers Brook Dr, Reading, MA", lat: 42.52027, lng: -71.09046 },
    { address: "564 Broadway, Saugus, MA", lat: 42.47849, lng: -71.02111 },
  ] },
  { name: "Building Center of Essex", sells: "framing lumber, sheathing, LVLs, decking, exterior trim, siding, doors and windows, insulation", branches: [{ address: "140 Western Ave, Essex, MA", lat: 42.6224, lng: -70.80039 }] },
  { name: "Building Center of Gloucester", sells: "same as Essex, closer to Gloucester and Rockport jobs", branches: [{ address: "1 Harbor Loop, Gloucester, MA", lat: 42.61119, lng: -70.66069 }] },
  { name: "Moynihan Lumber", sells: "framing lumber, siding, flooring", branches: [
    { address: "82 River St, Beverly, MA", lat: 42.54845, lng: -70.88636 },
    { address: "164 Chestnut St, North Reading, MA", lat: 42.56975, lng: -71.09306 },
  ] },
  { name: "Jackson Lumber & Millwork", sells: "doors, windows, interior trim and millwork", branches: [{ address: "215 Market St, Lawrence, MA", lat: 42.70102, lng: -71.15457 }] },
  { name: "Aubuchon Ace Hardware", sells: "small hardware, last-minute items", branches: [] },
  { name: "Lowe's", sells: "general material, plumbing, insulation", branches: [{ address: "153 Andover St, Danvers, MA", lat: 42.56039, lng: -70.96971 }] },
  { name: "ABC Supply", sells: "roofing and siding", branches: [] },
  { name: "Floor & Decor", sells: "tile, setting material, flooring", branches: [{ address: "180 Main St, Saugus, MA", lat: 42.4651, lng: -71.0277 }] },
  { name: "Fitzgerald Tile", sells: "tile, setting material, shower systems", branches: [{ address: "29 Concord St, North Reading, MA", lat: 42.56337, lng: -71.12545 }] },
  { name: "Peabody Supply", sells: "plumbing fixtures and fittings", branches: [{ address: "58R Pulaski St, Peabody, MA", lat: 42.54129, lng: -70.92357 }] },
  { name: "Timberline Enterprises", sells: "fasteners, insulation, paint, contractor supplies", branches: [{ address: "80 Colon St, Beverly, MA", lat: 42.56085, lng: -70.8749 }] },
];

export const SHOP: Branch = { address: "101 Foster St, Peabody, MA", lat: 42.52302, lng: -70.9316 };

/** Opens turn by turn directions on the phone, from wherever it is. */
export function driveLink(to: string, through: string[] = []): string {
  const params = new URLSearchParams({ api: "1", travelmode: "driving", destination: to });
  if (through.length) params.set("waypoints", through.join("|"));
  return `https://www.google.com/maps/dir/?${params}`;
}

/** Directions to a store by name, for callers that have no route (the MCP). */
export function mapsLink(store: string): string {
  const found = STORES.find((s) => s.name === store);
  return driveLink(found?.branches[0] ? `${found.name}, ${found.branches[0].address}` : `${store}, North Shore MA`);
}
