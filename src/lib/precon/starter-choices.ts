// The starter set of pre-construction choices: only the answers that move the
// price of the job. The office loads the ones a job needs from the project's
// Portal tab, edits them for that job, and publishes them. The client answers
// before the estimate is priced.
//
// Brand, line and color names are real and were checked at the manufacturers
// on 12/22/2026; `url` opens the maker's own page. Pictures in
// public/precon-options are examples of the look, not product photos. `level`
// compares cost inside one choice only (1 lowest, 3 highest) and is left off
// where we have no basis for it. No dollar amounts live here.

import type { SelectionOption } from "@/lib/portal/types";

export type StarterOption = Omit<SelectionOption, "image_url" | "image_bucket" | "image_path" | "price_delta"> & {
  /** File in public/precon-options. */
  image?: string;
};

export interface StarterChoice {
  key: string;
  section: string;
  category: string;
  description: string;
  /** Finds the estimate line this choice prices, to suggest the link. */
  lineMatch?: RegExp;
  /** Only for some jobs: starts unticked in the office's list. */
  special?: boolean;
  options: StarterOption[];
}

export const SECTION_ORDER = ["The plan", "Systems", "Outside", "Inside", "Kitchen and baths"];

const ANDERSEN = "https://www.andersenwindows.com/windows-and-doors/series";
const TIMBERTECH = "https://timbertech.com/colors";
const TREX = "https://www.trex.com/products/decking";
const COLOR = (...values: string[]) => ({ name: "Color", values });

const LVP = {
  label: "COREtec Pro Plus vinyl plank", description: "Waterproof and hard to scratch.", level: 1 as const,
  url: "https://coretecfloors.com/en-us",
  variant: COLOR("Laguna Oak", "Chesapeake Oak", "Biscayne Oak", "Flagstaff Oak", "Quincy Oak", "Belmont Hickory"),
};

const ENGINEERED = {
  label: "Mirage engineered white oak", description: "Real white oak on top of a stable wood core. Comes finished, so there's no sanding or fumes in the house.", level: 3 as const,
  url: "https://www.miragefloors.com/en-us/hardwood-flooring", image: "floor-engineered.jpg",
  variant: COLOR("Natural", "White Mist", "Stardust", "Rachel", "Ada", "Eleanor"),
};

export const STARTER_CHOICES: StarterChoice[] = [
  // ── The plan
  {
    key: "use", section: "The plan", category: "What happens when it's finished?", special: true,
    description: "This sets the finish level for the whole house.",
    options: [
      { id: "rent", label: "Rent both units", description: "Finishes that hold up and are easy to maintain." },
      { id: "sell", label: "Sell", description: "Finishes buyers notice, kitchens and baths first." },
      { id: "live", label: "Live in one, rent the other", description: "One unit finished for you, one finished to last." },
    ],
  },
  {
    key: "same", section: "The plan", category: "Should both units match?", special: true,
    description: "One set of finishes is simpler to order and to build.",
    options: [
      { id: "same", label: "Yes, the same finishes in both", description: "Your answers here cover both units." },
      { id: "different", label: "No, one is a step up", description: "Tell us which unit in a note." },
    ],
  },
  {
    key: "basement", section: "The plan", category: "How should the basement work?", special: true,
    description: "This decides the walls, the stairs and how many electric meters you need.",
    options: [
      { id: "split", label: "Split between the units", description: "A wall down the middle. Each unit has its own side, stairs and equipment. Two electric meters can cover the house.", image: "basement-split.jpg" },
      { id: "shared", label: "Shared by both units", description: "One open space both can use. Shared lights need a third electric meter for the house.", image: "basement-shared.jpg" },
      { id: "one", label: "Belongs to one unit", description: "The other unit gets no basement access. Its equipment needs another spot." },
    ],
  },
  // ── Systems
  {
    key: "heating", section: "Systems", category: "Heating and cooling", lineMatch: /heat pump|hvac|heating/i,
    description: "The biggest system in the house. It also sets the size of the electric service.",
    options: [
      { id: "ducted", label: "Ducted heat pump, all electric", description: "Heats and cools through vents in every room, with electric backup for the coldest days. Mitsubishi Electric or equal.", image: "heating-ducted-heat-pump.jpg", url: "https://www.mitsubishicomfort.com/products/ducted-solutions" },
      { id: "ductless", label: "Ductless heat pump, all electric", description: "A wall unit in each main room and no ductwork. Mitsubishi Electric or equal.", image: "heating-ductless.jpg", url: "https://www.mitsubishicomfort.com" },
      { id: "dual", label: "Heat pump with a gas furnace behind it", description: "The heat pump does most of the year and gas takes over in deep cold. Needs gas service.", image: "heating-dual-fuel.jpg" },
      { id: "gas", label: "Gas furnace and central air", description: "The traditional setup, with vents in every room. Needs gas service.", image: "heating-gas-furnace.jpg" },
    ],
  },
  {
    key: "zones", section: "Systems", category: "Thermostats", lineMatch: /thermostat/i,
    description: "Upstairs runs warmer than downstairs. A second zone evens it out.",
    options: [
      { id: "one", label: "One per unit", description: "One temperature for both floors.", level: 1 },
      { id: "two", label: "Two per unit", description: "Upstairs and downstairs set separately.", level: 2 },
    ],
  },
  {
    key: "electric", section: "Systems", category: "Electric service", lineMatch: /electrical service|service.*meter/i,
    description: "How much power comes in. All electric heat, cooking and car charging need more.",
    options: [
      { id: "200", label: "200 amps for each unit", description: "Room for all electric heat, range, dryer and a car charger.", level: 2 },
      { id: "100", label: "100 amps for each unit", description: "Works when heat and cooking are on gas.", level: 1 },
    ],
  },
  {
    key: "cooking", section: "Systems", category: "Range and dryer",
    description: "Gas needs piping to each kitchen and laundry. Electric needs its own heavy circuits.",
    options: [
      { id: "electric", label: "Both electric", description: "No gas needed inside the units.", image: "range-electric.jpg" },
      { id: "gas-range", label: "Gas range, electric dryer", description: "Gas piped to the kitchens only.", image: "range-gas.jpg" },
      { id: "gas-both", label: "Both gas", description: "Gas piped to the kitchens and the upstairs laundries.", image: "cooking-gas-both.jpg" },
    ],
  },
  {
    key: "hot-water", section: "Systems", category: "Hot water", lineMatch: /water heater/i,
    description: "Each unit gets its own water heater.",
    options: [
      { id: "tank", label: "Electric tank, 50 gallon", description: "Simple and reliable. Rheem or A. O. Smith.", level: 1, image: "hot-water-electric-tank.jpg" },
      { id: "hybrid", label: "Heat pump water heater", description: "Uses far less power than a standard tank. Rheem ProTerra.", level: 2, image: "hot-water-heat-pump.jpg" },
      { id: "tankless", label: "Gas tankless", description: "Hot water that doesn't run out, hung on the wall. Navien. Needs gas service.", level: 3, image: "hot-water-tankless.jpg" },
    ],
  },
  {
    key: "water-meter", section: "Systems", category: "Water bills", special: true,
    description: "Decides how the water comes into the house.",
    options: [
      { id: "separate", label: "A meter for each unit", description: "Each unit pays for its own water." },
      { id: "shared", label: "One meter for the house", description: "You pay the bill, or include it in the rent." },
    ],
  },
  {
    key: "lighting", section: "Systems", category: "Lighting", lineMatch: /wiring|lighting/i,
    description: "How many lights we wire. You choose the decorative fixtures later.",
    options: [
      { id: "basic", label: "Basic", description: "Recessed lights in the kitchen, living room and baths. One ceiling light in each bedroom.", level: 1, image: "lighting-basic.jpg" },
      { id: "recessed", label: "Recessed in every room", description: "Slim LED recessed lights throughout, bedrooms included.", level: 2, image: "lighting-recessed.jpg" },
      { id: "full", label: "Recessed, dimmers and under cabinet", description: "Everything above, plus dimmers and lights under the kitchen cabinets.", level: 3, image: "lighting-full.jpg" },
    ],
  },
  {
    key: "ev", section: "Systems", category: "Electric car charging",
    description: "Much easier to run now than after the walls and paving are finished.",
    options: [
      { id: "none", label: "Not needed", description: "No charging circuits.", level: 1 },
      { id: "ready", label: "Get it ready", description: "Conduit to the parking area, so a charger can be added later.", level: 2 },
      { id: "circuit", label: "A charging circuit for each unit", description: "Wired and ready for your charger.", level: 3 },
    ],
  },
  // ── Outside
  {
    key: "siding", section: "Outside", category: "Siding", lineMatch: /siding/i,
    description: "The addition gets new siding either way. The question is the rest of the house.",
    options: [
      { id: "match", label: "Keep it and match the addition", description: "New vinyl on the addition, matched as closely as we can to what's there.", level: 1, image: "siding-keep-match.jpg" },
      { id: "vinyl", label: "New CertainTeed vinyl on the whole house", description: "Monogram clapboard. One color, all new, never needs paint.", level: 2, image: "siding-vinyl.jpg", url: "https://www.certainteed.com/products/siding-products" },
      { id: "hardie", label: "James Hardie on the whole house", description: "Fiber cement clapboard with a baked on color. The closest look to painted wood.", level: 3, image: "siding-fiber-cement.jpg", url: "https://www.jameshardie.com/statement-collection-colors/" },
    ],
  },
  {
    key: "windows", section: "Outside", category: "Windows", lineMatch: /window/i,
    description: "One line for the whole house. We'll confirm sizes from the plans.",
    options: [
      { id: "harvey", label: "Harvey Classic", description: "Vinyl inside and out, with nothing to paint.", level: 1, image: "window-color-white.jpg", variant: COLOR("White") },
      { id: "andersen-200", label: "Andersen 200 Series", description: "Wood inside, vinyl outside.", level: 2, image: "window-style-double-hung.jpg", url: ANDERSEN, variant: COLOR("White", "Sandtone") },
      { id: "andersen-400", label: "Andersen 400 Series", description: "Wood inside, vinyl outside. Andersen's most popular line, with the most colors.", level: 3, image: "window-color-black-out.jpg", url: ANDERSEN, variant: COLOR("White", "Black", "Dark Bronze", "Canvas", "Sandtone", "Terratone", "Forest Green") },
    ],
  },
  {
    key: "decking", section: "Outside", category: "Porch floors", lineMatch: /deck/i,
    description: "The same boards on every porch.",
    options: [
      { id: "trex", label: "Trex Enhance composite", description: "Low upkeep. No staining.", level: 1, image: "decking-trex.jpg", url: TREX, variant: COLOR("Clam Shell", "Foggy Wharf", "Pebble Grey", "Rocky Harbor", "Saddle", "Beach Dune") },
      { id: "timbertech", label: "TimberTech Terrain+ composite", description: "Low upkeep, with a deeper wood grain.", level: 2, image: "decking-timbertech.jpg", url: TIMBERTECH, variant: COLOR("Weathered Oak", "Dark Oak", "Natural White Oak") },
      { id: "pvc", label: "TimberTech Vintage PVC", description: "No wood in it at all, so it won't rot. The longest lasting.", level: 3, image: "decking-pvc.jpg", url: TIMBERTECH, variant: COLOR("Weathered Teak", "Coastline", "Dark Hickory", "English Walnut", "Mahogany", "Cypress") },
    ],
  },
  {
    key: "railing", section: "Outside", category: "Porch railings", lineMatch: /railing/i,
    description: "For the porches and their stairs.",
    options: [
      { id: "composite", label: "White composite", description: "TimberTech or equal. Looks like painted wood without the painting.", level: 1, image: "railing-composite.jpg" },
      { id: "aluminum", label: "Black aluminum", description: "Slim and nearly maintenance free.", level: 2, image: "railing-aluminum.jpg" },
    ],
  },
  {
    key: "chimney", section: "Outside", category: "The chimney", special: true,
    description: "Your drawings show it both ways, so we need your call.",
    options: [
      { id: "remove", label: "Take it down", description: "Roofed over, and you gain the space inside.", image: "chimney-remove.jpg" },
      { id: "keep", label: "Keep it", description: "Repaired and flashed into the new roof.", image: "chimney-keep.jpg" },
    ],
  },
  {
    key: "parking", section: "Outside", category: "Parking and driveway", lineMatch: /paving|driveway|parking/i, special: true,
    description: "The surface for the parking on the plan.",
    options: [
      { id: "stone", label: "Crushed stone", description: "Lowest cost, and drains on its own.", level: 1, image: "parking-stone.jpg" },
      { id: "asphalt", label: "Asphalt", description: "Smooth and easy to plow.", level: 2, image: "parking-asphalt.jpg" },
      { id: "pavers", label: "Pavers", description: "The most finished look. Can be set to drain.", level: 3, image: "parking-pavers.jpg" },
    ],
  },
  // ── Inside
  {
    key: "living-floor", section: "Inside", category: "Living area floors", lineMatch: /floor(ing)?\b/i,
    description: "Living, dining, kitchen and entry.",
    options: [
      { id: "lvp", ...LVP, image: "floor-lvp.jpg" },
      { id: "engineered", ...ENGINEERED },
      { id: "red-oak", label: "Red oak hardwood", description: "Solid wood, sanded and finished in place. Can be refinished for decades.", level: 2, image: "floor-red-oak.jpg" },
      { id: "white-oak", label: "White oak hardwood", description: "Solid wood with a calmer grain and a more current color.", level: 3, image: "floor-white-oak.jpg" },
    ],
  },
  {
    key: "bedroom-floor", section: "Inside", category: "Bedroom floors", lineMatch: /floor(ing)?\b/i,
    description: "Bedrooms, closets and the upstairs hall.",
    options: [
      { id: "carpet", label: "Carpet", description: "Warm and quiet. Shaw or Mohawk.", level: 1, image: "floor-carpet.jpg" },
      { id: "lvp", ...LVP, image: "floor-lvp.jpg" },
      { id: "engineered", ...ENGINEERED },
      { id: "oak", label: "Oak hardwood", description: "The same hardwood as downstairs.", level: 3, image: "bedroom-floor-oak.jpg" },
    ],
  },
  {
    key: "interior-doors", section: "Inside", category: "Interior doors", lineMatch: /interior doors?/i,
    description: "Solid core doors are heavier and block more sound. Hollow core costs less.",
    options: [
      { id: "six", label: "6 panel", description: "The traditional New England door. Masonite or equal.", image: "interior-door-six-panel.jpg", variant: { name: "Core", values: ["Solid core", "Hollow core"] } },
      { id: "two", label: "2 panel", description: "Simpler and a little more current. Masonite or equal.", image: "door-two-panel.jpg", variant: { name: "Core", values: ["Solid core", "Hollow core"] } },
      { id: "three", label: "3 panel", description: "Craftsman style. Masonite or equal.", image: "door-three-panel.jpg", variant: { name: "Core", values: ["Solid core", "Hollow core"] } },
    ],
  },
  {
    key: "trim", section: "Inside", category: "Trim", lineMatch: /casing|baseboard|trim/i,
    description: "Baseboard and the casing around doors and windows.",
    options: [
      { id: "flat", label: "Flat", description: "Square edges, clean lines.", image: "trim-flat.jpg" },
      { id: "colonial", label: "Colonial", description: "Curved profile that suits an older house.", image: "trim-colonial.jpg" },
    ],
  },
  // ── Kitchen and baths
  {
    key: "cabinets", section: "Kitchen and baths", category: "Kitchen cabinets", lineMatch: /cabinet/i,
    description: "Just the level for now. You'll choose the door and color with us later.",
    options: [
      { id: "medium", label: "Medium", description: "Fabuwood Allure. Well built, set sizes, soft close.", level: 1, image: "cabinets-medium.jpg", url: "https://fabuwood.com/doors/galaxy-frost" },
      { id: "high", label: "High end", description: "KraftMaid. Semi custom, with more sizes, finishes and storage inside.", level: 2, image: "cabinets-high.jpg" },
      { id: "custom", label: "Custom", description: "Built for the room by a cabinet shop.", level: 3, image: "cabinets-custom.jpg" },
    ],
  },
  {
    key: "counters", section: "Kitchen and baths", category: "Kitchen counters", lineMatch: /counter/i,
    description: "All quartz. The pattern is what moves the price.",
    options: [
      { id: "frost", label: "MSI Frost White", description: "Plain bright white.", level: 1, image: "counter-frost-white.jpg", url: "https://www.msisurfaces.com/quartz-countertops/frost-white-quartz/" },
      { id: "laza", label: "MSI Calacatta Laza", description: "Milky white with soft brown veins.", level: 2, image: "counter-calacatta-laza.jpg", url: "https://www.msisurfaces.com/quartz-countertops/calacatta-laza-quartz/" },
      { id: "brittanicca", label: "Cambria Brittanicca", description: "Creamy white with bold grey veins. Made in the USA.", level: 3, image: "counter-brittanicca.jpg", url: "https://www.cambriausa.com/quartz-colors/brittanicca/" },
    ],
  },
  {
    key: "baths", section: "Kitchen and baths", category: "Full bathrooms", lineMatch: /tile/i,
    description: "How much tile goes on the tub and shower walls.",
    options: [
      { id: "acrylic", label: "Acrylic walls", description: "Sterling by Kohler tub and shower. Tile on the floor only. No grout to maintain.", level: 1, image: "baths-acrylic.jpg" },
      { id: "mixed", label: "Tiled shower, acrylic tub walls", description: "Tile where it shows most, acrylic in the second bath.", level: 2, image: "baths-mixed.jpg" },
      { id: "tile", label: "Tile in every bath", description: "Tile to the ceiling at the tub and the shower, with a glass shower door.", level: 3, image: "baths-tile.jpg" },
    ],
  },
];

/** A starter choice's options as they're stored on the client_selections row. */
export const storedOptions = (c: StarterChoice): SelectionOption[] =>
  c.options.map(({ image, ...o }) => ({ ...o, image_url: image ? `/precon-options/${image}` : undefined }));
