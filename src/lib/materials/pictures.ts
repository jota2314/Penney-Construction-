import type { MaterialKind } from "./types";

/**
 * Which stock photo stands in for an item nobody photographed. Every file is in
 * public/materials. A picture of the wrong thing is worse than a plain one, so
 * anything that is not recognized falls back to its kind's plain picture.
 */
export const PICTURES = [
  "sheet", "board", "lumber", "fastener", "bucket", "bag", "roll", "pipe", "wire", "tile", "tube", "paint", "door", "window", "tool",
  "hardware", "safety", "other",
  "ladder", "extension-ladder", "drill", "saw", "blade", "hammer", "level", "nailer", "compressor", "vacuum", "cord", "hose", "shovel",
  "broom", "hand-truck", "wheelbarrow", "scaffold", "clamp", "sawhorse", "heater", "fan", "cone", "fence", "light", "plastic", "tarp",
  "trash-bags", "housewrap", "insulation", "foam", "tape", "screws", "bolts", "hinge", "knob", "flashing", "trim", "post", "beam",
  "shingles", "siding", "decking", "flooring", "spray", "cleaner", "brush", "sandpaper", "toilet", "sink", "duct", "pvc-pipe", "pex",
  "outlet", "fixture-light", "form-tube", "jack", "gas-can", "tile-board", "leftovers", "cabinet", "tub", "floor-paper", "sprayer",
] as const;
export type Picture = (typeof PICTURES)[number];

/** First match wins, so the narrow ones come before the wide ones. */
const RULES: [RegExp, Picture][] = [
  [/\b(misc|miscellaneous|leftovers?|odds and ends|assorted (items|material)|bunch of)\b/, "leftovers"],
  [/\bliquid nails\b/, "tube"],
  [/\bblades?\b(?!.*scraper)/, "blade"],
  [/\bscaffold/, "scaffold"],
  [/\bjambs?\b/, "trim"],
  [/\b(vanity|recessed|ceiling|can|closet) lights?\b|\blight fixtures?\b|\b(sconces?|pendants?)\b/, "fixture-light"],
  [/\b(bath|exhaust|ceiling|range) (fans?|hoods?)\b|\bwater heaters?\b/, "other"],
  [/\bframing anchor\b/, "hardware"],
  // Fasteners first: "deck screws", "roofing nails" and "siding nails" are not decking, roofing or siding.
  [/\bpicture.hanging wire|tie wire\b/, "wire"],
  [/\b(nailers?|nail ?guns?|staplers?|staple guns?|ramset powder|fastening tool)\b/, "nailer"],
  [/\bscrew ?drivers?|tool (pouch|bag|box)|nail bag|tool organizer\b/, "tool"],
  [/\b(ledgerlok|timberlok|tapcons?|screws?|cortex)\b/, "screws"],
  [/\b(bolts?|threaded rod|all.thread|sleeve anchors?|wedge anchors?|lags?|nuts?|washers?|anchors?)\b(?! hose)/, "bolts"],
  [/\b(nails?|brads?|staples|(?<!\/)pins)\b/, "fastener"],
  [/\bhinges?\b/, "hinge"],
  [/\b(door ?knobs?|door handles?|levers?|locksets?|deadbolts?|passage set|privacy set|door hardware)\b/, "knob"],
  [/\b(joist hangers?|hangers?|post bases?|post caps?|hurricane ties?|rafter ties?|strap ties?|framing anchor|mending plates?|braces?|brackets?)\b/, "hardware"],
  // Tools and site gear.
  [/\b(extension ladder|ladder.?frame|\d{2} ?(ft|foot)\.? (aluminum )?ladder|aluminum extension)\b/, "extension-ladder"],
  [/\b(step ?ladders?|ladders?|step stool)\b/, "ladder"],
  [/\b(scaffold(ing)?|staging|walk ?board|stage plank|pump jacks?|baker)\b/, "scaffold"],
  [/\bsaw ?horses?\b/, "sawhorse"],
  [/\b(sanding|sand ?paper|abrasive|sanding discs?|sanding sponges?|grit)\b/, "sandpaper"],
  [/\b(drill|driver|impact|impact gun)\b(?! bits?\b)/, "drill"],
  [/\b(circular|skil|miter|chop|table|track|sawzall|recip(rocating)?|jig ?|band ?)\s?saws?\b|\bsawzall\b|\bskilsaws?\b/, "saw"],
  [/\b(shop ?vacs?|vacuums?|wet.dry vac|vac)\b(?!.*(filter|wand))/, "vacuum"],
  [/\bcompressors?\b/, "compressor"],
  [/\b(air hoses?|garden hoses?|water hoses?|hose coil|hoses?)\b/, "hose"],
  [/\b(extension cords?|power cords?|range cord|cords?|spider box)\b/, "cord"],
  [/\b(shovels?|spades?|post hole digger|rakes?|pitchfork|pick ?axe)\b/, "shovel"],
  [/\b(brooms?|mops?|dustpan|sweeper)\b/, "broom"],
  [/\b(hand ?trucks?|doll(y|ies)|appliance mover)\b/, "hand-truck"],
  [/\bwheel ?barrows?\b/, "wheelbarrow"],
  [/\bclamps?\b(?! work light)/, "clamp"],
  [/\bjacks?\b(?! studs?)/, "jack"],
  [/\bheaters?\b/, "heater"],
  [/\b(air scrubbers?|fans?|air mover|dehumidifiers?|negative air)\b/, "fan"],
  [/\bcones?\b/, "cone"],
  [/\bfenc(e|es|ing)\b/, "fence"],
  [/\b(work lights?|string lights?|temp(orary)? lights?|flood ?lights?|halogen)\b/, "light"],
  [/\b(gas can|fuel)\b/, "gas-can"],
  [/\b(pump sprayer|garden sprayer|sprayer)\b/, "sprayer"],
  [/\b(levels?|straight ?edge|t-square)\b(?!ing)/, "level"],
  [/\b(hammers?|pry ?bars?|flat ?bars?|crow ?bars?|cat'?s paw)\b/, "hammer"],
  // Protection and rolls.
  [/\b(trash|garbage|contractor|clean.?up) bags?\b/, "trash-bags"],
  [/\b(zip ?wall|dust barrier)\b/, "plastic"],
  [/\b(tarps?|canvas|drop ?cloths?|canopy)\b/, "tarp"],
  [/\b(ram ?board|rosin|kraft paper(?! tape)|floor protection|red paper|contact paper)\b(?!.*tape)/, "floor-paper"],
  [/\bmesh\b.*\btape\b|\btape\b.*\bmesh\b/, "roll"],
  [/\btape (measure)\b|\blong tape\b/, "tool"],
  [/\b(frog)?tapes?\b/, "tape"],
  [/\b(poly(ethylene)? (sheeting|film|sheets?|plastic)|plastic (sheeting|sheath(ing)?|roll|film)|sheet plastic|visqueen|\d ?mil|roll of plastic|poly sheeting|painter's plastic|plastic wrap)\b/, "plastic"],
  [/\b(house ?wrap|home ?wrap|tyvek|typar|building paper|tar paper|felt|underlayment rolls?|ice (and|&) water|sill seal)\b/, "housewrap"],
  [/\b(great stuff|spray foam|foam sealant|window (&|and) door (foam|sealant))\b/, "spray"],
  [/\b(foil.faced|foam ?boards?|rigid (foam|insulation)|foamular|polyiso|tuff-r|xps|eps)\b/, "foam"],
  [/\b(insulation|batts?|rock ?wool|mineral wool|comfortbatt|safe'?n'?sound|fiberglass roll|r-?(11|13|15|19|21|23|30|38))\b/, "insulation"],
  // Liquids, tubes and bags.
  [/\b(caulk guns?)\b/, "tool"],
  [/\b(spray paint|marking paint|aerosol|lacquer spray|wd-?40|flex seal|high heat spray|painter's touch|spray,|ant shield)\b/, "spray"],
  [/\b(windex|cleaner|bleach|disinfectant|goof off|spray bottles?|mold control)\b/, "cleaner"],
  [/\b(caulk|sealants?|construction adhesive|adhesive|liquid nails|power grab|silicone|glue)\b/, "tube"],
  [/\b(paint ?brush(es)?|brush(es)?|rollers? (covers?|frames?)|roller)\b(?! tool)/, "brush"],
  [/\b(joint compound|compound|mud|spackl(e|ing)|bucket|pail|(?<!\.)5 gal(lon)?)\b(?!.*filter)/, "bucket"],
  [/\b(sono ?tubes?|form tubes?)\b/, "form-tube"],
  [/\b(concrete|cement|mortar|thin ?set|grout|sand|plaster|self.leveling|dry mix)\b(?!.*(board|mixer|edger|tube|sponge|float|primer|drill))/, "bag"],
  [/\b(paint|primer|stain|polyurethane|varnish|enamel|polyshades)\b(?!.*(primed|pail|pole))/, "paint"],
  // Boards and lumber.
  [/\b(go ?boards?|kerdi.?board|wedi|cement ?board|tile backer|backer ?board|durock|hardie ?backer|densshield)\b/, "tile-board"],
  [/\b(drywall|sheet ?rock|blue ?board|gypsum|green ?board)\b(?!.*(saw|square|tool))/, "board"],
  [/\b(shingles?|roofing(?! nail))\b(?!.*(remover|ripper))/, "shingles"],
  [/\b(clapboards?|siding|hardie ?plank|shakes?)\b/, "siding"],
  [/\b(lvls?|psl|versa-?lam|glu-?lam|beams?|microlam|tji|i-joists?)\b/, "beam"],
  [/\b(composite deck|decking|trex|timbertech|azek deck|deck ?boards?)\b(?!.*hardware)/, "decking"],
  [/\b(hardwood|flooring|lvp|vinyl plank|laminate|oak floor)\b(?!.*plugs)/, "flooring"],
  [/\b(plywood|cdx|osb|advantech|sheathing|subfloor|zip system|hardboard|luan|mdf sheet)\b/, "sheet"],
  [/\btrim ?boards?\b/, "trim"],
  [/\b((?<!\/)4x4|6x6|posts?|lally|columns?)\b/, "post"],
  [/\b(flashing|drip edge|step flashing|trim coil|metal cap|window cap|aluminum sheet|galvanized sheet|sill pan)\b/, "flashing"],
  [/\b(casing|baseboard|crown|mou?lding|trim(board)?s?|primed (fj )?pine|primed 1x|nickel gap|beadboard|shiplap|brick mou?ld|historic sill|small sill|speed base|colonial base|base wm\d+|(outside|inside) corner)\b/, "trim"],
  [/\b(2x(3|4|6|8|10|12)|1x(3|4|6|8|10|12)|5\/4x\d|studs?|spruce|strapping|framing lumber|pressure.treated|pt \d|lumber|shims|balusters?)\b/, "lumber"],
  // Plumbing, electrical, HVAC and fixtures.
  [/\bpex\b/, "pex"],
  [/\b(pvc|abs|dwv)\b.*\b(pipes?|fittings?|elbows?|couplings?)\b|\b(drain ?pipe|perforated pipe)\b/, "pvc-pipe"],
  [/\b(ducts?|vent pipe|dryer vent|flex duct|adjustable elbow)\b/, "duct"],
  [/\b(toilets?|wax ring)\b/, "toilet"],
  [/\b(sinks?|faucets?|lavator(y|ies)|vanity top)\b/, "sink"],
  [/\b(bath ?tubs?|tub(?!e))\b(?!.*(open tray|clear|loose))/, "tub"],
  [/\b(vanit(y|ies)|cabinets?)\b/, "cabinet"],
  [/\b(outlets?|receptacles?|switch(es)?|gfci|cover plates?)\b/, "outlet"],
  [/\b(romex|wire|\d{2}\/\d nm|(?<!-)cable)\b/, "wire"],
  [/\bdoor slabs?\b|\bdoors?$/, "door"],
  // Safety.
  [/\b(gloves|hard ?hats?|safety glasses|goggles|respirators?|masks?|harness|ear ?plugs|first aid)\b/, "safety"],
];

/** A roll nobody described is a plain white roll, not drywall tape. */
const PLAIN: Partial<Record<MaterialKind, Picture>> = { roll: "housewrap" };

/** Old orders and the shared kinds stay as they are; only the photo gets more exact. */
export function pictureFor(kind: MaterialKind, name: string): Picture {
  const text = name.toLowerCase().replace(/[’`]/g, "'");
  for (const [rule, picture] of RULES) if (rule.test(text)) return picture;
  return PLAIN[kind] ?? kind;
}
