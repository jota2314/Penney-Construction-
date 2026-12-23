// The starter set of pre-construction choices. The office loads the ones a job
// needs from the project's Portal tab, edits them for that job, and publishes
// them. The client picks before the estimate is priced.
//
// Pictures are generic examples of each TYPE (public/precon-options), never a
// specific product. `level` compares cost inside one choice only: 1 lowest,
// 3 highest. No dollar amounts live here.

export type CostLevel = 1 | 2 | 3;

export interface StarterOption {
  id: string;
  label: string;
  description: string;
  level?: CostLevel;
  /** File in public/precon-options. */
  image?: string;
}

export interface StarterChoice {
  key: string;
  section: string;
  category: string;
  description: string;
  /** Finds the estimate line this choice prices, to suggest the link. */
  lineMatch?: RegExp;
  options: StarterOption[];
}

const opt = (key: string, id: string, label: string, description: string, level?: CostLevel): StarterOption => ({
  id, label, description, level, image: `${key}-${id}.jpg`,
});

export const STARTER_CHOICES: StarterChoice[] = [
  // ── Exterior
  {
    key: "siding", section: "Exterior", category: "Siding", lineMatch: /siding/i,
    description: "The main siding on the outside of the house.",
    options: [
      opt("siding", "vinyl", "Vinyl clapboard", "Never needs paint. The easiest to match to existing vinyl.", 1),
      opt("siding", "fiber-cement", "Fiber cement clapboard", "Crisp painted look, very durable. Repaint in time.", 2),
      opt("siding", "cedar", "Cedar shingle", "Natural New England look that weathers or takes a stain.", 3),
    ],
  },
  {
    key: "window-style", section: "Exterior", category: "Window style", lineMatch: /window/i,
    description: "How the windows open.",
    options: [
      opt("window-style", "double-hung", "Double hung", "Slides up and down. The classic look for a New England house.", 1),
      opt("window-style", "casement", "Casement", "Cranks open like a door. More glass, tight seal.", 2),
    ],
  },
  {
    key: "window-grids", section: "Exterior", category: "Window grids", lineMatch: /window/i,
    description: "The bars that divide the glass.",
    options: [
      opt("window-grids", "none", "No grids", "Clear glass, the most open view.", 1),
      opt("window-grids", "two-over-one", "2 over 1", "Divided on top, clear on the bottom.", 2),
      opt("window-grids", "six-over-six", "6 over 6", "Traditional Colonial look, top and bottom.", 2),
    ],
  },
  {
    key: "window-color", section: "Exterior", category: "Window color", lineMatch: /window/i,
    description: "The frame color.",
    options: [
      opt("window-color", "white", "White inside and out", "Clean, and works with every siding color.", 1),
      opt("window-color", "black-out", "Black outside, white inside", "Modern from the street, light inside.", 2),
      opt("window-color", "black-both", "Black inside and out", "A bold frame in every room.", 3),
    ],
  },
  {
    key: "front-door", section: "Exterior", category: "Front door", lineMatch: /exterior door|entry door/i,
    description: "The style of the entry door.",
    options: [
      opt("front-door", "six-panel", "Six panel", "Traditional and solid.", 1),
      opt("front-door", "craftsman", "Craftsman with glass", "Small windows up top let light in.", 2),
      opt("front-door", "full-glass", "Full glass", "The most light in the entry.", 3),
    ],
  },
  {
    key: "decking", section: "Exterior", category: "Porch and deck floor", lineMatch: /decking/i,
    description: "The boards you walk on.",
    options: [
      opt("decking", "pressure-treated", "Pressure treated wood", "Lowest cost up front. Needs stain or sealer.", 1),
      opt("decking", "composite", "Composite", "Looks like wood, no staining.", 2),
      opt("decking", "pvc", "PVC", "Stays the cleanest and handles moisture best.", 3),
    ],
  },
  {
    key: "railing", section: "Exterior", category: "Porch and deck railing", lineMatch: /railing/i,
    description: "The style of the railing.",
    options: [
      opt("railing", "white", "White composite", "Traditional, no painting.", 1),
      opt("railing", "black-aluminum", "Black aluminum", "Slim and clean, easier to see through.", 2),
      opt("railing", "cable", "Cable", "The most open view.", 3),
    ],
  },
  // ── Interior
  {
    key: "main-floor", section: "Interior", category: "Living area floors", lineMatch: /hardwood|flooring|lvp/i,
    description: "Living room, dining room, kitchen and halls.",
    options: [
      opt("main-floor", "lvp", "Luxury vinyl plank (LVP)", "Waterproof and tough. Good with kids, pets and rentals.", 1),
      opt("main-floor", "engineered", "Engineered hardwood", "Real wood on top, already finished.", 2),
      opt("main-floor", "oak", "Oak hardwood", "Solid wood, sanded and finished in place. Can be refinished.", 3),
    ],
  },
  {
    key: "bedroom-floor", section: "Interior", category: "Bedroom floors", lineMatch: /hardwood|flooring|carpet/i,
    description: "What you want underfoot in the bedrooms.",
    options: [
      opt("bedroom-floor", "carpet", "Carpet", "Warm, soft and quiet.", 1),
      opt("bedroom-floor", "lvp", "Luxury vinyl plank (LVP)", "Same tough floor through the whole home.", 2),
      opt("bedroom-floor", "oak", "Oak hardwood", "Real wood in every bedroom.", 3),
    ],
  },
  {
    key: "interior-door", section: "Interior", category: "Interior doors", lineMatch: /interior door/i,
    description: "The style of the bedroom, bath and closet doors.",
    options: [
      opt("interior-door", "six-panel", "Six panel", "Traditional.", 1),
      opt("interior-door", "two-panel", "Two panel shaker", "Simple square lines.", 2),
      opt("interior-door", "flat", "Flat", "Smooth and modern.", 1),
    ],
  },
  {
    key: "trim", section: "Interior", category: "Trim style", lineMatch: /baseboard|casing|interior trim/i,
    description: "Baseboard and the casing around doors and windows.",
    options: [
      opt("trim", "colonial", "Colonial", "A shaped profile, the traditional look.", 1),
      opt("trim", "flat", "Flat stock", "Square and simple, a cleaner look.", 2),
    ],
  },
  // ── Kitchen
  {
    key: "cabinet-style", section: "Kitchen", category: "Cabinet style", lineMatch: /cabinet/i,
    description: "The shape of the cabinet doors.",
    options: [
      opt("cabinet-style", "shaker", "Shaker", "The most popular. Works with any style.", 1),
      opt("cabinet-style", "slim-shaker", "Slim shaker", "A thinner frame, a little more modern.", 2),
      opt("cabinet-style", "flat", "Flat panel", "Smooth fronts, fully modern.", 2),
    ],
  },
  {
    key: "cabinet-color", section: "Kitchen", category: "Cabinet color", lineMatch: /cabinet/i,
    description: "The overall direction. We settle the exact color later.",
    options: [
      opt("cabinet-color", "white", "White", "Bright and timeless.", 1),
      opt("cabinet-color", "wood", "Wood tone", "Warm natural oak or walnut.", 2),
      opt("cabinet-color", "two-tone", "Two tone", "White perimeter with a colored island or base.", 2),
    ],
  },
  {
    key: "countertop", section: "Kitchen", category: "Kitchen countertops", lineMatch: /quartz|counter/i,
    description: "The top on the cabinets and island.",
    options: [
      opt("countertop", "laminate", "Laminate", "Lowest cost, many patterns.", 1),
      opt("countertop", "quartz-plain", "Quartz, light and simple", "No sealing. Even color, hides seams well.", 2),
      opt("countertop", "quartz-veined", "Quartz, marble look", "No sealing. Bold veins.", 3),
      opt("countertop", "granite", "Granite", "Natural stone, every slab is different. Seal it yearly.", 2),
    ],
  },
  {
    key: "backsplash", section: "Kitchen", category: "Backsplash", lineMatch: /backsplash/i,
    description: "The wall between the counter and the upper cabinets.",
    options: [
      opt("backsplash", "subway", "Classic subway tile", "White tile in a brick pattern.", 1),
      opt("backsplash", "handmade", "Handmade look tile", "Soft shine with color variation.", 2),
      opt("backsplash", "slab", "Full slab", "The countertop runs up the wall, no grout.", 3),
    ],
  },
  {
    key: "range", section: "Kitchen", category: "Range", lineMatch: /kitchen plumbing|gas line/i,
    description: "This sets the gas and electrical work.",
    options: [
      opt("range", "gas", "Gas", "Open flame. Needs a gas line."),
      opt("range", "electric", "Electric smooth top", "Glass top, no gas line."),
      opt("range", "induction", "Induction", "Fast and cool to the touch. Needs magnetic pans."),
    ],
  },
  // ── Bathrooms
  {
    key: "shower", section: "Bathrooms", category: "Tub and shower", lineMatch: /shower pan|shower|bath.*tile/i,
    description: "The main bathroom.",
    options: [
      opt("shower", "acrylic", "Tub with acrylic walls", "No grout to clean. The lowest cost.", 1),
      opt("shower", "tile-tub", "Tub with tile walls", "A tub and a finished tile look.", 2),
      opt("shower", "walk-in", "Walk-in tile shower", "Tile walls and floor with a glass door.", 3),
    ],
  },
  {
    key: "bath-floor", section: "Bathrooms", category: "Bathroom floor", lineMatch: /bath.*tile/i,
    description: "The tile on the floor.",
    options: [
      opt("bath-floor", "porcelain", "Large porcelain tile", "Stone look with few grout lines.", 1),
      opt("bath-floor", "hex", "Hexagon mosaic", "Small tiles, classic New England bath.", 2),
      opt("bath-floor", "wood-look", "Wood look tile", "Warm look, fully waterproof.", 1),
    ],
  },
  {
    key: "vanity", section: "Bathrooms", category: "Vanity", lineMatch: /vanit/i,
    description: "The bathroom cabinet and sink.",
    options: [
      opt("vanity", "white-shaker", "White shaker", "Clean, with plenty of storage.", 1),
      opt("vanity", "wood", "Natural wood", "Warm wood with a white top.", 2),
      opt("vanity", "floating", "Floating", "Wall hung, the floor runs underneath.", 3),
    ],
  },
];

export const SECTION_ORDER = ["The house", "Exterior", "Interior", "Kitchen", "Bathrooms"];
