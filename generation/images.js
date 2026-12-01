/* Image models are trained overwhelmingly on English captions. Imperfection
 * is what makes a photo believable. */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const root = path.join(__dirname, "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));

/* Short on purpose. A 700-character style buries the subject: FLUX weighs the
 * whole prompt, so twenty adjectives about lighting compete with the two words
 * that say what the dish is. The subject leads, the style supports. */
/* A model gives you what you NAME, and nothing here named a single concrete
 * imperfection — so it produced a clean dish, centred, wiped, lit evenly. */
/* No furniture named: "Worn wooden table" and "one corner of the table
 * visible" are what pulled the camera back far enough to include a room. */
/* Where it sits, and what is behind it: named without a distance it became
 * the subject; named WITH one it is depth. */
const SURFACES = [
  "on a honed marble counter, warm wood cabinetry blurred behind",
  "on a pale oak worktop, a softly lit kitchen falling away behind",
  "on a matte ceramic plate on dark stone, warm light and soft shapes behind",
  "on a light concrete counter, the warm blur of a kitchen behind"
];

/* No light here: saying it twice cost 50 characters and pushed three prompts
 * over the 500 limit — where the clause that gets dropped is this one, the
 * style. */
const STYLE = [
  "candid home photo, handheld",
  "shallow depth of field, 85mm macro"
].join(", ");

/* Two of these are drawn per recipe. More than two and the picture starts to
 * look staged in a different way — deliberately messy, which reads as fake
 * just as fast. */
/* ONE mark per recipe, and short: one concrete imperfection does the work. */
/* "One piece broken open" earns its place twice: it is the imperfection that
 * says a person was here, AND it is the only way to show the crumb — which is
 * what tells a parent whether their own batch came out right. */
const IMPERFECTIONS = [
  "one broken open so the crumb shows",
  "one cut in half, the inside facing the camera",
  "crumbs beside it",
  "uneven browning across the top",
  "a spoon left beside it",
  /* Sideways only: the hero's title covers the lower third. */
  "the dish a little to one side"
];


/* Close: every framing now states the distance, and every one is close. */
/* Each framing states the distance and where the dish sits; the hero's
 * title covers the lower third. Checked by tools/framing.js. */
const FRAMINGS = [
  "close-up from 30 cm, the dish high in frame",
  "three-quarter from 40 degrees, very close, the dish high in frame",
  "tight overhead crop, the dish filling the upper two thirds",
  "low eye-level, close to the crumb, the dish high in frame"
];

/* Warm and directional, all three: the model got opposite instructions, and
 * the flat grey windowsill in the first muffin photo is what that looks like. */
const MOMENTS = [
  "warm light raking across from the left, deep soft shadows",
  "warm light from behind and to the side, the edges glowing",
  "warm overhead light pooling on the surface, the background dim"
];

const NEGATIVE = [
  "no whole nuts", "no whole grapes", "no candy", "no text", "no logos",
  "no watermark", "no people", "no hands", "no faces",
  "no polished silverware", "no black background", "no studio lighting",
  "no artificial steam", "no garnish that is not listed",
  /* The catalogue tells: these are what made every render look bought
   * rather than baked. */
  "not a cookbook photo", "no food styling", "no perfect symmetry",
  /* The framing stops the room, not these: naming furniture pulled the camera
   * back only because nothing said how close to stand. */
  "not shot from across a room", "no wide shot", "no empty space around the dish",
  "no blown-out highlights", "no bare wall behind the dish",
  "no cluttered background", "no visible room corners",
  "no wiped plate rim", "no garnish placed for the photo",
  "no props arranged around the dish", "no even studio-flat lighting",
  "blurry", "grainy", "noisy", "distorted", "deformed", "low quality",
  "oversaturated", "plastic looking", "cgi", "illustration", "cartoon"
].join(", ");

/* English ingredient names. This is presentation, not safety data — allergens
 * are still derived from the catalogue. */
const PHOTO_NAMES = {
  wheat_flour: "wheat flour", oat_flour: "oat flour", rice_flour: "rice flour",
  chickpea_flour: "chickpea flour", gf_flour_blend: "gluten-free flour blend",
  cornstarch: "cornstarch", rolled_oats: "rolled oats", breadcrumbs: "breadcrumbs",
  gf_breadcrumbs: "gluten-free breadcrumbs", wheat_pasta: "wheat pasta",
  rice_pasta: "rice pasta", rice: "rice", couscous: "couscous", quinoa: "quinoa",
  flour_tortillas: "flour tortillas", corn_tortillas: "corn tortillas",

  egg: "egg", applesauce: "unsweetened applesauce", mashed_banana: "mashed banana",
  ground_flaxseed: "ground flaxseed", chia_seeds: "chia seeds", aquafaba: "aquafaba",

  cow_milk: "milk", butter: "butter", heavy_cream: "heavy cream",
  cheddar: "cheddar cheese", parmesan: "parmesan",
  mozzarella: "mozzarella", plain_yogurt: "plain yogurt",
  greek_yogurt: "greek yogurt", soy_beverage: "soy milk", oat_beverage: "oat milk",
  coconut_milk: "coconut milk", coconut_yogurt: "coconut yogurt", soy_yogurt: "soy yogurt",
  dairy_free_margarine: "dairy-free margarine", nutritional_yeast: "nutritional yeast",

  olive_oil: "olive oil", canola_oil: "canola oil", mashed_avocado: "mashed avocado",
  peanut_butter: "peanut butter", sunflower_seed_butter: "sunflower seed butter",
  soy_butter: "soy butter", tahini: "tahini", almond_butter: "almond butter",
  walnuts: "walnuts",

  chicken: "chicken", ground_turkey: "ground turkey", white_fish: "white fish",
  salmon: "salmon", shrimp: "shrimp", firm_tofu: "firm tofu",
  lentils: "cooked lentils", chickpeas: "chickpeas",

  honey: "honey", maple_syrup: "maple syrup", sugar: "sugar", dates: "pitted dates",

  banana: "banana", apple: "apple", mango: "mango", blueberries: "blueberries",
  raisins: "raisins", dried_apricots: "dried apricots", lemon_juice: "lemon juice",

  sweet_potato: "sweet potato", butternut_squash: "butternut squash",
  carrot: "cooked carrot", raw_carrot: "raw carrot", cucumber: "cucumber",
  zucchini: "zucchini", spinach: "spinach", green_peas: "green peas",
  bell_pepper: "bell pepper", broccoli: "broccoli", onion: "onion", garlic: "garlic",
  crushed_tomatoes: "crushed tomatoes",

  dijon_mustard: "dijon mustard", salt: "salt", cinnamon: "cinnamon",
  vanilla: "vanilla", basil: "basil", ginger: "ginger",
  soy_sauce: "soy sauce", tamari: "tamari", coconut_aminos: "coconut aminos",
  fish_sauce: "fish sauce", baking_powder: "baking powder",
  baking_soda: "baking soda", unsalted_broth: "chicken broth", water: "water"
};

/* The KIND of dish is described rather than the title translated: a title
 * rendered word for word produces awkward prompts. */
/* The categories are English in the data now; the French keys were left over
 * from before the conversion and every recipe fell through to the generic
 * fallback. */
const DISH_TYPES = {
  "Breakfast": "breakfast", "Meal": "meal",
  "Snack": "snack", "Dessert": "dessert"
};

/* How the dish is PRESENTED, read off the servings field: the servings field
 * already carries the answer — "12 muffins", "10 patties", "1 loaf" — so the
 * shape and the vessel are derived from it. */
/* How many, and how close: a count belongs in the presentation, because it is
 * the presentation: three muffins photographed close say more about the
 * recipe than twelve photographed from across a room. */
const PRESENTATION = [
  [/muffins?/i,             "three muffins in paper liners, close together"],
  [/cr[e\u00ea]pes?|pancakes?/i, "a short stack of three pancakes"],
  [/patties|galettes?/i,    "two browned patties"],
  [/nuggets?|croquettes?/i, "four baked nuggets"],
  [/meatballs?/i,           "five meatballs"],
  [/bites?|balls?/i,        "four small round bites"],
  [/cookies?|biscuits?/i,   "three cookies overlapping"],
  [/bars?/i,                "two cut bars, one stacked on the other"],
  [/loaf|loaves/i,          "a loaf on a board, two slices cut and leaning"],
  [/frittatas?/i,           "three mini frittatas"],
  [/glass(es)?/i,           "one tall glass, filled"],
  [/\bml\b|cups?/i,        "one shallow bowl, filled to the rim"]
];

function presentationFor(recipe) {
  const p = String(recipe.servings || "");
  for (let i = 0; i < PRESENTATION.length; i++) {
    if (PRESENTATION[i][0].test(p)) return PRESENTATION[i][1];
  }
  /* The fallback needs a count too: it also named a table, which is the word
   * that pulled the camera back in the first place. */
  return "one shallow bowl, filled to the rim";
}

/* Keyed on the catalogue's allergen ids. They were French — lait, ble — and
 * the catalogue says milk, wheat, so no exclusion ever matched: the model
 * breaded four wheat-free patties by reflex. */
const EXCLUSIONS = {
  milk: "no cheese, cream or white sauce",
  egg: "no visible egg, no glossy glaze",
  peanut: "no visible peanuts",
  tree_nut: "no visible tree nuts, whole or chopped",
  wheat: "no breadcrumbs, no breaded coating",
  soy: "no visible soy sauce",
  sesame: "no visible sesame seeds",
  fish: "no visible fish",
  shellfish: "no shrimp or crab",
  mustard: "no visible mustard",
  sulphites: "no bright orange dried fruit"
};

function englishName(id, catalogue) {
  if (PHOTO_NAMES[id]) return PHOTO_NAMES[id];
  const d = catalogue[id];
  return d ? d.name.toLowerCase().replace(/\(.*?\)/g, "").trim() : id;
}

/* Deterministic choice: same recipe, same framing, always. */
function seed(text) {
  let h = 0;
  for (const byte of Buffer.from(text, "utf8")) h = (h * 31 + byte) >>> 0;
  return h;
}

function promptFor(recipe, data) {
  const catalogue = data.catalogue;
  const order = ["protein", "flour", "vegetable", "fruit", "dairy", "liquid", "fat", "sweetener"];

  const visible = recipe.ingredients
    .map(function (u) {
      const d = catalogue[u.id];
      if (!d) return null;
      const role = u.role || d.roles[0];
      return { name: englishName(u.id, catalogue), role: role,
               rank: order.indexOf(role) === -1 ? 99 : order.indexOf(role) };
    })
    .filter(Boolean)
    .filter(function (x) { return ["seasoning", "leavening"].indexOf(x.role) === -1; })
    .sort(function (a, b) { return a.rank - b.rank; })
    .slice(0, 6)
    .map(function (x) { return x.name; });

  const present = require(path.join(__dirname, "..", "engine", "engine.js"))
    .analyseAllergens(recipe, catalogue);
  /* Only what the model actually confuses with THIS dish: a patty invites
   * breadcrumbs, a fish dish invites shellfish. Naming all eleven absent
   * allergens would double the prompt and dilute the subject. */
  const REFLEXES = {
    wheat: /pattie|cake|nugget|croquette|ball|bite|fritter/i,
    egg: /pattie|cake|muffin|bread|pancake|fritter/i,
    milk: /puree|soup|sauce|pasta|risotto|oatmeal|mash|rice/i,
    shellfish: /fish|salmon|risotto|rice|paella/i,
    fish: /pasta|rice|patty|cake/i
  };
  const exclusions = Object.keys(EXCLUSIONS)
    .filter(function (id) { return present.indexOf(id) === -1; })
    .filter(function (id) { return REFLEXES[id] && REFLEXES[id].test(recipe.name); })
    .map(function (id) { return EXCLUSIONS[id]; })
    /* One only: past 500 characters the style clause at the end is what the
     * model drops, and the photo stops looking like the others. The negative
     * prompt still carries every absent allergen. */
    .slice(0, 1);

  const g = seed(recipe.id);
  const framing = FRAMINGS[g % FRAMINGS.length];
  /* Same seed as the framing, so one recipe always gets the same kitchen. */
  const surface = SURFACES[g % SURFACES.length];
  const moment = MOMENTS[Math.floor(g / FRAMINGS.length) % MOMENTS.length];
  const dishType = DISH_TYPES[recipe.category] || "home-cooked dish";

  /* Two imperfections per recipe, keyed to the same seed as the framing so
   * the corpus stays reproducible — a parent reopening a recipe sees the
   * same picture. */
  const marks = IMPERFECTIONS[g % IMPERFECTIONS.length];

  /* The exclusions are stated POSITIVELY, in the prompt itself: FLUX is
   * distilled without negative guidance, so the negative is subtracted rather
   * than steered away from. */
  /* THE RECIPE NAME LEADS, then how it is presented, then what it is made of.
   * Naming the dish is what stops FLUX from drawing a bowl of loose
   * ingredients: it renders what you name, and it was never named. */
  return {
    positive: [
      /* The dish, cooked and finished. Saying "cooked and ready to eat" stops
       * FLUX from laying out raw ingredients, which is what a list of them
       * invites — it drew a bowl of loose oats for a muffin recipe. */
      "Homemade " + recipe.name.toLowerCase() + ", cooked and ready to eat",
      presentationFor(recipe),
      "made with " + visible.slice(0, 4).join(", "),
      framing,
      surface,
      moment,
      /* Named imperfections, before the style block. The subject still
       * leads; these say the picture was taken, not assembled. */
      marks,
      /* Stated positively too: FLUX is distilled without negative guidance,
       * so a negative prompt alone is not subtracted. */
      exclusions.length ? exclusions.join(", ") : null,
      STYLE
    ].filter(Boolean).join(". "),
    negative: NEGATIVE + ", " + Object.keys(EXCLUSIONS)
      .filter(function (id) { return present.indexOf(id) === -1; })
      .map(function (id) { return EXCLUSIONS[id]; }).join(", "),
    /* Passed to the vision check so it can be asked whether the image looks
     * like THIS dish, not merely whether the ingredients are present. */
    dish: recipe.name,
    dishType: dishType,
    /* The review list is for a human reader, not for the model. */
    toVerify: [
      "the dish looks like: " + recipe.name,
      "the visible ingredients match: " + visible.join(", "),
      "no ingredient outside the recipe appears in the image"
    ].concat(exclusions.map(function (x) { return "check: " + x; }))
  };
}

function fingerprint(recipe) {
  return crypto.createHash("sha1")
    .update(recipe.id + "|" + recipe.ingredients.map(function (u) { return u.id; }).sort().join(","))
    .digest("hex").slice(0, 12);
}

function toGenerate(corpus, data, manifest, imagesFolder) {
  manifest = manifest || {};
  const base = imagesFolder || root;

  return corpus.map(function (r) {
    const print = fingerprint(r);
    const current = manifest[r.id];
    /* The manifest says what was verified; the disk says what exists. */
    const onDisk = current && current.file && fs.existsSync(path.join(base, current.file));
    const state = !current ? "missing"
      : (!onDisk ? "file missing"
      : (current.fingerprint !== print ? "stale" : "current"));
    if (state === "current") return null;

    const p = promptFor(r, data);
    return {
      id: r.id, name: r.name, state: state, fingerprint: print,
      file: "images/" + r.id + "-" + print + ".webp",
      prompt: p.positive, negative: p.negative, toVerify: p.toVerify
    };
  }).filter(Boolean);
}

function validateEntry(entry, recipe, imagesFolder) {
  const e = [];
  if (!entry.file) e.push("file missing");
  else if (imagesFolder !== false) {
    const base = imagesFolder || root;
    if (!fs.existsSync(path.join(base, entry.file))) e.push("file not found on disk");
  }
  if (!entry.fingerprint) e.push("fingerprint missing");
  if (recipe && entry.fingerprint !== fingerprint(recipe))
    e.push("stale fingerprint: the ingredients changed after the photo was made");
  if (!entry.reviewedBy) e.push("no review — the image cannot be published");
  if (entry.reviewedBy && /automatic/i.test(entry.reviewedBy)) {
    if (!entry.verification) e.push("automatic review with no vision verdict");
    else if (!entry.verification.recognized) e.push("the vision recognised no ingredient of the recipe");
    else if (entry.verification.engine === "absent") e.push("no vision engine actually checked it");
  }
  /* The display needs 1320 px on an iPhone Pro Max, 1640 on an iPad, and the
   * view crops before it fills. Anything under 1320 is upscaled on screen —
   * which is exactly how a set of soft photos got shipped once. */
  const MIN_WIDTH = 1320;
  if (entry.width && entry.width < MIN_WIDTH)
    e.push("image too small: " + entry.width + " px wide, " + MIN_WIDTH + " required");
  return { ok: e.length === 0, errors: e };
}

function visualFor(recipe, result, manifest, imagesFolder) {
  const entry = manifest && manifest[recipe.id];
  const usable = entry && validateEntry(entry, recipe, imagesFolder).ok;
  if (usable && result.status === "as_is") {
    return { type: "photo", file: entry.file };
  }
  return { type: "illustration",
           reason: !usable ? "no reviewed photo"
                               : "the recipe is adapted — the photo would show something else" };
}

if (require.main === module) {
  const data = {
    catalogue: read("data/ingredients.json"),
    substitutions: read("data/substitutions.json"),
    base: read("data/base.json")
  };
  let corpus = read("data/recipes.json");
  for (const p of ["data/imported/imported-recipes.json",
                   "data/generated/generated-recipes.json"]) {
    try { corpus = corpus.concat(read(p)); } catch (e) {}
  }
  let manifest = {};
  try { manifest = read("generation/images/manifest.json"); } catch (e) {}

  const plan = toGenerate(corpus, data, manifest);
  fs.mkdirSync(path.join(root, "generation", "images"), { recursive: true });
  fs.writeFileSync(path.join(root, "generation", "images", "to-generate.json"),
    JSON.stringify(plan, null, 2) + "\n");
  if (!fs.existsSync(path.join(root, "generation", "images", "manifest.json"))) {
    fs.writeFileSync(path.join(root, "generation", "images", "manifest.json"), "{}\n");
  }
  console.log("To generate: " + plan.length + " image(s) of " + corpus.length + " recipes");
  if (plan.length) {
    console.log("\nExample prompt:\n");
    console.log(plan[0].prompt);
    console.log("\nNegative:\n");
    console.log(plan[0].negative);
  }
}

module.exports = { promptFor: promptFor, toGenerate: toGenerate, validateEntry: validateEntry,
                   visualFor: visualFor, fingerprint: fingerprint, STYLE: STYLE,
                   PHOTO_NAMES: PHOTO_NAMES, FRAMINGS: FRAMINGS };
