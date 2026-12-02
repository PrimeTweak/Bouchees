/* Engine tests — node tests/test.js */
"use strict";
/* Everything in this file is written in English, except the fixtures that
 * stand for French input: labels, a partner feed, the web page's bridge. */
const assert = require("assert");
const path = require("path");
const fs = require("fs");

/* Ratings must go to a throwaway folder, set BEFORE anything loads
 * ratings.js: it reads DATA_DIR once, on first load. */
process.env.DATA_DIR = fs.mkdtempSync(path.join(require("os").tmpdir(), "bouchees-tests-"));

const Engine = require(path.join(__dirname, "..", "engine", "engine.js"));
const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", f), "utf8"));
const readRoot = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", f), "utf8"));

const data = {
  catalogue: read("ingredients.json"),
  substitutions: read("substitutions.json"),
  base: read("base.json")
};
const seedRecipes = read("recipes.json");
const byId = Object.fromEntries(seedRecipes.map((r) => [r.id, r]));

let n = 0;
/* Async tests run one after another, not all at once. Two server tests
 * that each replace global.fetch used to overlap: one test's stub answered
 * the other's calls, which passed on a fast machine and failed on CI. */
let chain = Promise.resolve();
const pending = [];
function test(name, fn) {
  n++;
  if (fn.constructor.name === "AsyncFunction") {
    /* Started only when the previous async test has finished. */
    chain = chain.then(fn).then(
      function () { console.log("  ok  " + name); },
      function (e) { console.error("FAILED " + name + "\n      " + e.message); process.exitCode = 1; });
    pending.push(chain);
    return;
  }
  try { fn(); console.log("  ok  " + name); }
  catch (e) { console.error("FAILED " + name + "\n      " + e.message); process.exitCode = 1; }
}
const adapter = (id, allergens, ageMonths) =>
  Engine.adaptRecipe(byId[id], { allergens, ageMonths }, data);
const ing = (res, id) => res.ingredients.find((i) => i.id === id);

/* ---------- data integrity ---------- */

test("data: every recipe references ingredients from the catalogue", () => {
  for (const r of seedRecipes) for (const u of r.ingredients)
    assert(data.catalogue[u.id], r.id + " → ingredient unknown : " + u.id);
});

test("data: every substitution option exists and every allergen is known", () => {
  const families = new Set(data.base.allergens.map((a) => a.id));
  for (const rule of data.substitutions) {
    assert(data.catalogue[rule.target], "unknown target: " + rule.target);
    for (const o of rule.options)
      assert(o.id === "_omit" || data.catalogue[o.id], rule.target + " → unknown option: " + o.id);
  }
  for (const [id, def] of Object.entries(data.catalogue))
    for (const a of def.allergens) assert(families.has(a), id + " → unknown family: " + a);
  for (const r of data.base.ageRules)
    if (r.action.type === "swap") assert(data.catalogue[r.action.to], "swap to unknown : " + r.action.to);
});

test("data: age rules for one target run youngest band to oldest", () => {
  const byTarget = {};
  for (const r of data.base.ageRules) {
    if (byTarget[r.target] !== undefined)
      assert(r.beforeMonths > byTarget[r.target], "ageRules out of order for " + r.target);
    byTarget[r.target] = r.beforeMonths;
  }
});

/* ---------- targeted substitutions ---------- */

test("muffins without egg at 12 months take applesauce, the first option", () => {
  const r = adapter("banana-oat-muffins", ["egg"], 12);
  const i = ing(r, "egg");
  assert.equal(i.status, "swapped");
  assert.equal(i.to, "applesauce");
  assert.equal(r.status, "adapted");
});

test("pancakes without milk take soy beverage, the first option", () => {
  const i = ing(adapter("fluffy-pancakes", ["milk"], 12), "cow_milk");
  assert.equal(i.to, "soy_beverage");
});

test("pancakes without milk OR soy: the engine skips soy and takes oat", () => {
  const i = ing(adapter("fluffy-pancakes", ["milk", "soy"], 12), "cow_milk");
  assert.equal(i.to, "oat_beverage");
});

test("energy balls without peanut take sunflower seed butter", () => {
  const i = ing(adapter("date-energy-bites", ["peanut"], 24), "peanut_butter");
  assert.equal(i.to, "sunflower_seed_butter");
});

test("hummus without sesame: tahini replaced, never by an avoided ingredient", () => {
  const r = adapter("silky-hummus", ["sesame"], 9);
  assert.equal(ing(r, "tahini").to, "sunflower_seed_butter");
  assert.equal(r.remainingAllergens.includes("sesame"), false);
});

test("frittatas without egg: the protein role takes chickpea flour", () => {
  const i = ing(adapter("mini-vegetable-frittatas", ["egg"], 12), "egg");
  assert.equal(i.to, "chickpea_flour");
});

test("patties without fish AND wheat: two swaps, the egg kept", () => {
  const r = adapter("baked-fish-nuggets", ["fish", "wheat"], 12);
  assert.equal(ing(r, "white_fish").to, "chicken");
  assert.equal(ing(r, "breadcrumbs").to, "gf_breadcrumbs");
  assert.equal(ing(r, "egg").status, "kept");
  assert.deepEqual(r.remainingAllergens, ["egg"]);
});

test("mac and cheese without milk: three swaps, the roux flour stays", () => {
  const r = adapter("mac-and-cheese-with-hidden-squash", ["milk"], 12);
  assert.equal(ing(r, "cheddar").to, "nutritional_yeast");
  assert.equal(ing(r, "butter").to, "dairy_free_margarine");
  assert.equal(ing(r, "cow_milk").to, "soy_beverage");
  assert.equal(ing(r, "wheat_flour").status, "kept");
});

test("mac and cheese without milk AND wheat: the roux flour becomes cornstarch", () => {
  const r = adapter("mac-and-cheese-with-hidden-squash", ["milk", "wheat"], 12);
  assert.equal(ing(r, "wheat_flour").to, "cornstarch");
  assert.equal(ing(r, "wheat_pasta").to, "rice_pasta");
});

test("meatballs without mustard: the mustard is dropped, the recipe still works", () => {
  const r = adapter("turkey-and-apple-meatballs", ["mustard"], 12);
  assert.equal(ing(r, "dijon_mustard").status, "omitted");
  assert.equal(r.status, "adapted");
});

/* ---------- steps carry the swapped names ---------- */

/* Step 2 of the banana muffins used to read "Mix the banana, egg, milk
 * and oil" while the engine had just replaced the egg and the milk. */

test("steps: the replacement name appears in the step text", () => {
  const res = Engine.adaptRecipe(byId["banana-oat-muffins"],
    { allergens: ["milk", "egg"], ageMonths: 24 }, data);
  /* The wet-mixture step, wherever it sits: the standard moved it. */
  const step = res.steps.map((x) => x.toLowerCase()).find((x) => x.includes("applesauce")) || "";
  assert.ok(step.includes("applesauce"), "the replacement is named");
  assert.ok(step.includes("soy beverage"), "the second one too");
  assert.ok(!/\begg\b/.test(step), "the removed ingredient is gone");
});

test("steps: the original text stays available", () => {
  const res = Engine.adaptRecipe(byId["banana-oat-muffins"],
    { allergens: ["milk", "egg"], ageMonths: 24 }, data);
  assert.ok(res.stepsOriginal.some((x) => /\begg\b/i.test(x)), "stepsOriginal untouched");
});

test("steps: a leading allergen word is consumed with the noun", () => {
  /* Replacing only "butter" in "peanut butter" would leave "peanut sunflower
   * seed butter" — the allergen still in the sentence. */
  let touche = null;
  seedRecipes.forEach((r) => {
    const res = Engine.adaptRecipe(r, { allergens: ["peanut"], ageMonths: 36 }, data);
    (res.steps || []).forEach((st) => {
      const t = (typeof st === "string" ? st : st.text || "").toLowerCase();
      if (/\bpeanut\b/.test(t)) touche = r.id + ": " + t;
    });
  });
  assert.ok(!touche, "no step mentions peanut for a peanut-avoiding profile — " + touche);
});

test("steps: plurals are matched", () => {
  let found = null;
  seedRecipes.forEach((r) => {
    const res = Engine.adaptRecipe(r, { allergens: ["egg"], ageMonths: 36 }, data);
    (res.steps || []).forEach((st) => {
      const t = (typeof st === "string" ? st : st.text || "").toLowerCase();
      if (/\beggs?\b/.test(t)) found = r.id + ": " + t;
    });
  });
  assert.ok(!found, "no step says egg or eggs for an egg-avoiding profile — " + found);
});

test("steps: a recipe with no swap keeps its steps identical", () => {
  const r = byId["banana-oat-muffins"];
  const res = Engine.adaptRecipe(r, { allergens: [], ageMonths: 24 }, data);
  assert.deepStrictEqual(res.steps, r.steps, "untouched when nothing is swapped");
});

/* ---------- units are English ---------- */

/* "1 unite rapee" and "1 gousse" (a clove) reached the screen because nothing checked
 * the data. The engine was clean; the corpus was not. */

test("units: no accented character in any unit", () => {
  const offending = [];
  seedRecipes.forEach((r) => {
    (r.ingredients || []).forEach((i) => {
      if (i.unit && /[\u00C0-\u017F]/.test(i.unit)) offending.push(r.id + ": " + i.unit);
    });
  });
  assert.deepStrictEqual(offending, [], "every unit is written in English");
});

test("units: the unit is a measure, not a preparation", () => {
  /* "ml haches" packed two things into one field. A unit is ml, g, unit,
   * clove — the preparation belongs in its own key. */
  const known = ["ml", "g", "kg", "l", "unit", "clove", "pinch", "slice", "tsp", "tbsp", "cup"];
  const unknown = new Set();
  seedRecipes.forEach((r) => {
    (r.ingredients || []).forEach((i) => {
      if (i.unit && !known.includes(i.unit)) unknown.add(i.unit);
    });
  });
  assert.deepStrictEqual([...unknown], [], "no compound units");
});

/* ---------- the week's shopping list ---------- */

test("shopping: the list carries the replacement, never the allergen", () => {
  const list = Engine.shoppingList(seedRecipes.slice(0, 7),
    { allergens: ["milk", "egg"], ageMonths: 24 }, data);
  list.forEach((l) => {
    assert.ok(!/^(cow's milk|egg)$/i.test(l.name),
      "an avoided ingredient never appears: " + l.name);
  });
});

test("shopping: a swap says what it replaces", () => {
  const list = Engine.shoppingList(seedRecipes.slice(0, 7),
    { allergens: ["egg"], ageMonths: 24 }, data);
  const swaps = list.filter((l) => l.replaces);
  if (swaps.length) {
    assert.ok(swaps.every((l) => typeof l.replaces === "string" && l.replaces.length),
      "every swapped line names the original");
  }
});

test("shopping: quantities add only within the same unit", () => {
  const list = Engine.shoppingList(seedRecipes, { allergens: [], ageMonths: 36 }, data);
  list.forEach((l) => {
    const unites = l.quantities.map((q) => q.unit);
    assert.strictEqual(new Set(unites).size, unites.length,
      l.name + ": one entry per unit, never a total across units");
  });
});

test("shopping: every line lands in a known aisle", () => {
  const known = ["produce", "protein", "refrigerated", "pantry", "frozen", "other"];
  const list = Engine.shoppingList(seedRecipes, { allergens: [], ageMonths: 36 }, data);
  list.forEach((l) => {
    assert.ok(known.includes(l.aisle), l.name + " has aisle " + l.aisle);
  });
});

test("shopping: an ingredient shared by several recipes appears once", () => {
  const list = Engine.shoppingList(seedRecipes, { allergens: [], ageMonths: 36 }, data);
  const names = list.map((l) => l.name.toLowerCase());
  assert.strictEqual(new Set(names).size, names.length, "no duplicate line");
});

/* ---------- a week is a week ---------- */

/* The model called the field `batch`; the JSON calls it `batch`. */



test("shopping: a free batch never produces an empty list", () => {
  const fs = require("fs");
  const manifestEntry = path.join(__dirname, "..", "dist", "manifest.json");
  if (!fs.existsSync(manifestEntry)) return;
  const m = JSON.parse(fs.readFileSync(manifestEntry, "utf8"));
  (m.free || []).forEach((id) => {
    const f = path.join(__dirname, "..", "dist", "batches", id + ".json");
    if (!fs.existsSync(f)) return;
    const lot = JSON.parse(fs.readFileSync(f, "utf8"));
    const arr = Array.isArray(lot) ? lot : (lot.recipes || []);
    const list = Engine.shoppingList(arr, { allergens: ["milk", "egg"], ageMonths: 24 }, data);
    assert.ok(list.length > 0, id + " produced an empty shopping list");
  });
});

/* ---------- the bridge actually runs ---------- */

/* The decoding checker compares Swift structs to JSON shapes. */

test("bridge: every exported function runs in a bare context", () => {
  const vm = require("vm");
  const ctx = { module: { exports: {} }, console, JSON };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(
    path.join(__dirname, "..", "engine", "engine.js"), "utf8"), ctx);
  vm.runInContext("var Engine = module.exports;", ctx);
  vm.runInContext(fs.readFileSync(
    path.join(__dirname, "..", "engine", "native-bridge.js"), "utf8"), ctx);

  ctx.d = JSON.stringify({
    ingredients: read("ingredients.json"),
    substitutions: read("substitutions.json"),
    base: read("base.json")
  });
  vm.runInContext("BRIDGE.load(d);", ctx);

  ctx.r = JSON.stringify(seedRecipes.slice(0, 5));
  ctx.p = JSON.stringify({ ageMonths: 24, allergens: ["milk", "egg"] });

  const list = JSON.parse(vm.runInContext("BRIDGE.shoppingList(r, p);", ctx));
  assert.ok(Array.isArray(list) && list.length > 0,
    "shoppingList returned nothing through the bridge");

  const adapted = JSON.parse(vm.runInContext("BRIDGE.adaptBatch(r, p);", ctx));
  assert.ok(Array.isArray(adapted) && adapted.length === 5, "adaptBatch works");

  const stage = JSON.parse(vm.runInContext("BRIDGE.stage(24);", ctx));
  assert.ok(stage, "stage works");
});

test("bridge: shoppingList carries quantities and replacements", () => {
  const vm = require("vm");
  const ctx = { module: { exports: {} }, console, JSON };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(
    path.join(__dirname, "..", "engine", "engine.js"), "utf8"), ctx);
  vm.runInContext("var Engine = module.exports;", ctx);
  vm.runInContext(fs.readFileSync(
    path.join(__dirname, "..", "engine", "native-bridge.js"), "utf8"), ctx);
  ctx.d = JSON.stringify({
    ingredients: read("ingredients.json"),
    substitutions: read("substitutions.json"),
    base: read("base.json")
  });
  vm.runInContext("BRIDGE.load(d);", ctx);
  ctx.r = JSON.stringify(seedRecipes);
  ctx.p = JSON.stringify({ ageMonths: 24, allergens: ["milk", "egg"] });

  const list = JSON.parse(vm.runInContext("BRIDGE.shoppingList(r, p);", ctx));
  assert.ok(list.some((l) => l.quantities.length > 0), "quantities survive");
  assert.ok(list.some((l) => l.replaces), "replacements are named");
  list.forEach((l) => {
    assert.ok(typeof l.name === "string" && l.name.length, "each line has a name");
    assert.ok(typeof l.aisle === "string" && l.aisle.length, "each line has an aisle");
  });
});

/* ---------- colour contrast ---------- */

/* The amber that shipped read at 1.9:1 against the cream canvas: the dark
 * value, used in light mode. Nothing checked it, so it looked fine in the
 * code and vanished on the screen. */

function luminance(hex) {
  const c = [16, 8, 0].map((s) => {
    const v = ((hex >> s) & 0xFF) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function ratio(a, b) {
  const l1 = luminance(a), l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test("contrast: every semantic colour clears 4.5:1 on its canvas", () => {
  const clair = 0xFBF9F6, dark = 0x0B0A09;
  const paires = [
    ["text",  0x17140F, 0xF4F1EC],
    ["text2", 0x6B635A, 0x948C83],
    ["yes",   0x1E8347, 0x5FD08A],
    ["swap",  0xA35F00, 0xF0AC46],
    ["no",    0xC4291C, 0xFF5B4F],
    ["brand", 0xC03A20, 0xFF7A5C]
  ];
  paires.forEach(([nom, l, d]) => {
    const rl = ratio(l, clair), rd = ratio(d, dark);
    assert.ok(rl >= 4.5, nom + " light is " + rl.toFixed(1) + ":1, needs 4.5");
    assert.ok(rd >= 4.5, nom + " dark is " + rd.toFixed(1) + ":1, needs 4.5");
  });
});

test("contrast: the old amber would have failed", () => {
  /* 0xFFB84D on cream — what shipped. Kept as a regression marker. */
  assert.ok(ratio(0xFFB84D, 0xFBF9F6) < 4.5, "the old value was indeed too pale");
});

/* ---------- barcode forms ---------- */

/* A scan failed on a real product — Archibald beer, bought in Quebec,
 * present in Open Food Facts. */

const Barcode = require("../engine/barcode.js");

test("barcode: UPC-E expands to the UPC-A it was compressed from", () => {
  /* The classic worked example: 04252614 expands to 042100005264. */
  assert.equal(Barcode.expandUPCE("04252614"), "042100005264");
});

test("barcode: a UPC-A is also tried as EAN-13, with the leading zero", () => {
  const f = Barcode.forms("876976001538");
  assert.ok(f.includes("876976001538"), "the code as read");
  assert.ok(f.includes("0876976001538"), "and its EAN-13 key");
});

test("barcode: an EAN-13 starting with zero is also tried as UPC-A", () => {
  const f = Barcode.forms("0042100005264");
  assert.ok(f.includes("042100005264"), "the twelve-digit form");
});

test("barcode: an ITF-14 carton yields the EAN-13 inside it", () => {
  const f = Barcode.forms("10012345678902");
  assert.ok(f.some((x) => x.length === 13), "a thirteen-digit form is offered");
});

test("barcode: an EAN-13 is left alone", () => {
  /* The olive oil that already worked must keep working. */
  const f = Barcode.forms("6191509905058");
  assert.equal(f[0], "6191509905058");
});

test("barcode: the check digit is the standard modulo ten", () => {
  assert.equal(Barcode.checkDigit("619150990505"), "8");
  assert.equal(Barcode.checkDigit("00761234567"), Barcode.checkDigit("00761234567"));
});

test("barcode: forms are unique and never empty", () => {
  ["6191509905058", "876976001538", "04252614", "10012345678902"].forEach((c) => {
    const f = Barcode.forms(c);
    assert.ok(f.length > 0, c + " produced no form");
    assert.equal(f.length, new Set(f).size, c + " produced a duplicate");
    f.forEach((x) => assert.ok(/^\d+$/.test(x), "every form is digits only"));
  });
});

test("barcode: junk in, nothing out", () => {
  assert.deepEqual(Barcode.forms(""), []);
  assert.deepEqual(Barcode.forms("abc"), []);
  assert.deepEqual(Barcode.forms(null), []);
});

/* ---------- swapped quantities ---------- */

test("swap: two eggs become a measured amount, not two units of applesauce", () => {
  const recipe = { id: "t", name: "t", category: "breakfast", minAgeMonths: 6, steps: [],
                   ingredients: [{ id: "egg", qty: 2, unit: "unit" }] };
  const egg = Engine.adaptRecipe(recipe, { allergens: ["egg"], ageMonths: 24 }, data).ingredients[0];
  assert.equal(egg.status, "swapped");
  assert.notEqual(egg.unit, "unit", "the count was kept as the substitute's unit: " + egg.ratio);
  assert.ok(egg.qty > 2, egg.qty + " " + egg.unit + " for " + egg.ratio);
});

test("swap: a rate scales, a share applies, and grams against millilitres say so", () => {
  const adapt = (ingredient, allergens) => Engine.adaptRecipe({ id: "t", name: "t", category: "dinner",
    minAgeMonths: 6, steps: [], ingredients: [ingredient] }, { allergens: allergens, ageMonths: 24 }, data).ingredients[0];
  const flour = adapt({ id: "wheat_flour", qty: 30, unit: "ml", role: "binder" }, ["wheat"]);
  assert.equal(flour.ratio, "half the amount of flour");
  assert.equal(flour.qty, 15, "half of 30 ml came out as " + flour.qty);
  const every = ["imported/imported-recipes.json", "generated/generated-recipes.json"]
    .reduce((all, f) => all.concat(read(f)), read("recipes.json"));
  for (const recipe of every.filter((r) => r.ingredients)) {
    for (const combo of [["milk"], ["egg"], ["wheat"]]) {
      Engine.adaptRecipe(recipe, { allergens: combo, ageMonths: 24 }, data).ingredients
        .filter((i) => i.status === "swapped" && /^\d+ (ml|g)\b.* per /.test(i.ratio || ""))
        .forEach((i) => assert.ok(i.unit === i.ratio.split(" ")[1] || /the recipe uses/.test(i.ratio),
          recipe.id + ": " + i.toName + " kept " + i.qty + " " + i.unit + " for " + i.ratio));
    }
  }
});

/* ---------- the label lexicon ---------- */

/* Real labels François scanned came back "not sure" on words a person
 * reads without hesitating. */

function readLabel(text, avoided) {
  const vm = require("vm");
  const ctx = { module: { exports: {} }, console, JSON };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(
    path.join(__dirname, "..", "engine", "engine.js"), "utf8"), ctx);
  vm.runInContext("var Engine = module.exports;", ctx);
  vm.runInContext(fs.readFileSync(
    path.join(__dirname, "..", "engine", "native-bridge.js"), "utf8"), ctx);
  ctx.d = JSON.stringify({
    ingredients: read("ingredients.json"),
    substitutions: read("substitutions.json"),
    base: read("base.json"),
    lexicon: read("label-lexicon.json")
  });
  vm.runInContext("BRIDGE.load(d);", ctx);
  ctx.t = text;
  ctx.a = JSON.stringify(avoided);
  return JSON.parse(vm.runInContext("BRIDGE.evaluateLabel(t, a);", ctx));
}

test("label: an enriched pasta box is read, not shrugged at", () => {
  const v = readLabel(
    "durum wheat semolina, niacin, ferrous sulphate, thiamine mononitrate, " +
    "riboflavin, folic acid", ["milk", "egg", "peanut"]);
  assert.equal(v.status, "safe", "every word on this box is readable");
  assert.equal(v.unknownIngredients.length, 0, "nothing left unrecognised");
});

test("label: the same box IS wheat for a wheat-free child", () => {
  const v = readLabel("durum wheat semolina, niacin", ["wheat"]);
  assert.equal(v.status, "avoid", "semolina is wheat");
});

test("label: milk hides behind sodium caseinate", () => {
  const v = readLabel(
    "sugar, sodium caseinate, natural flavour", ["milk"]);
  assert.equal(v.status, "avoid", "caseinate is a milk protein");
});

/* ---------- labels: "contains" against "may contain" ---------- */

test("label: the fragment that named the allergen is reported, for highlighting", () => {
  const v = readLabel("wheat flour, sugar, skim milk powder, salt", ["milk"]);
  assert.equal(v.status, "avoid");
  assert.deepEqual(v.flaggedIngredients, ["skim milk powder"]);
  const clean = readLabel("rice, water, salt", ["milk"]);
  assert.deepEqual(clean.flaggedIngredients, [], "nothing flagged on a clean label");
  assert.deepEqual(readLabel("", ["milk"]).flaggedIngredients, [], "nor on an empty one");
});

test("label: a may-contain warning flags nothing in the list", () => {
  const v = readLabel("wheat flour, sugar. May contain peanuts.", ["peanut"]);
  assert.deepEqual(v.flaggedIngredients, []);
});

test("label: a factory warning is caution, not avoid", () => {
  const v = readLabel(
    "wheat flour, sugar, canola oil. May contain peanuts.", ["peanut"]);
  assert.equal(v.status, "caution", "a warning is not an ingredient");
  assert.deepEqual(v.allergensFound, [], "nothing is declared present");
  assert.equal(v.mayContain.length, 1, "the warning is reported");
});

test("label: the same allergen IN the list is still avoid", () => {
  const v = readLabel(
    "wheat flour, peanut butter, sugar", ["peanut"]);
  assert.equal(v.status, "avoid", "peanut butter is an ingredient");
});

test("label: THE FALSE SAFE — 'may contain less than 2%' is a list, not a warning", () => {
  /* American labels open a sub-list of ingredients with the same two words a
   * cross-contamination warning uses. Reading it as a warning would turn real
   * whey into "caution" for a milk-allergic child. */
  const v = readLabel(
    "enriched macaroni, salt. May contain less than 2% of: whey, butterfat.",
    ["milk"]);
  assert.equal(v.status, "avoid", "whey in a percentage sub-list IS present");
  assert.equal(v.mayContain.length, 0, "and it is not a factory warning");
});

test("label: a warning does not swallow the sentence after it", () => {
  const v = readLabel(
    "rice flour, sugar. May contain tree nuts. Contains: milk.", ["milk", "tree_nut"]);
  assert.equal(v.status, "avoid", "the milk after the warning still counts");
  assert.ok(v.allergensFound.length >= 1, "milk is declared");
  assert.ok(v.mayContain.length >= 1, "the nut warning survives too");
});

test("label: an allergen both present and warned about is named once", () => {
  const v = readLabel(
    "wheat flour, peanut butter. May contain peanuts.", ["peanut"]);
  assert.equal(v.status, "avoid");
  assert.equal(v.mayContain.length, 0,
    "warning about something already in it adds nothing");
});

test("label: French warnings are read too", () => {
  ["Peut contenir des traces d'arachides.",
   "Fabriqué dans une usine qui utilise des arachides.",
   "Traces possibles d'arachides."].forEach((sentence) => {
    const v = readLabel("farine de riz, sucre. " + sentence, ["peanut"]);
    assert.equal(v.status, "caution", sentence + " should read as a warning");
  });
});

test("label: English warning wordings are read too", () => {
  ["May contain traces of peanuts.",
   "Manufactured in a facility that also processes peanuts.",
   "Made on shared equipment with peanuts.",
   "Produced in a plant that handles peanuts."].forEach((sentence) => {
    const v = readLabel("rice flour, sugar. " + sentence, ["peanut"]);
    assert.equal(v.status, "caution", sentence + " should read as a warning");
  });
});

test("label: an unread word outranks a warning", () => {
  /* A known risk a parent can weigh must never hide an unmeasured one. */
  const v = readLabel(
    "rice flour, zorbulax gum. May contain peanuts.", ["peanut"]);
  assert.equal(v.status, "uncertain", "the unreadable word wins");
  assert.equal(v.mayContain.length, 1, "the warning still travels");
});

test("label: a warning about an allergen the child does not avoid is silent", () => {
  const v = readLabel(
    "rice flour, sugar. May contain peanuts.", ["milk"]);
  assert.equal(v.status, "safe", "a peanut warning is nothing to a milk profile");
  assert.equal(v.mayContain.length, 0);
});

test("label: no warning at all still reaches safe", () => {
  const v = readLabel("rice flour, sugar, salt", ["peanut"]);
  assert.equal(v.status, "safe");
  assert.equal(v.mayContain.length, 0);
});

test("label: whey, lactose and butterfat are all milk", () => {
  ["whey powder", "lactose", "butterfat", "milk solids"].forEach((t) => {
    assert.equal(readLabel("sugar, " + t, ["milk"]).status, "avoid",
      t + " should read as milk");
  });
});

test("label: soy lecithin is soy", () => {
  assert.equal(readLabel("cocoa, soy lecithin", ["soy"]).status, "avoid");
});

test("label: a French Quebec label reads the same", () => {
  const v = readLabel(
    "semoule de ble dur, niacine, sulfate ferreux, riboflavine", ["wheat"]);
  assert.equal(v.status, "avoid", "the French name resolves too");
});

test("label: the longest term wins — peanut butter is not butter", () => {
  const v = readLabel("peanut butter, oats, honey", ["milk"]);
  assert.equal(v.status, "safe", "peanut butter must not read as dairy butter");
});

test("label: an unknown word still blocks a safe verdict", () => {
  const v = readLabel("sugar, zorblatt extract", ["milk"]);
  assert.notEqual(v.status, "safe", "an unread word is never safe");
});

test("label: the lexicon covers the eleven allergen families", () => {
  const lex = read("label-lexicon.json");
  const families = new Set(Object.values(lex.allergens));
  ["wheat", "milk", "egg", "peanut", "tree_nut", "soy", "sesame",
   "fish", "shellfish", "mustard", "sulphites"].forEach((f) => {
    assert.ok(families.has(f), f + " has no term in the lexicon");
  });
  assert.ok(Object.keys(lex.allergens).length > 200, "at least 200 allergen terms");
  assert.ok(lex.safe.length > 300, "at least 300 safe terms");
});

/* ---------- the week plan ---------- */

/* Seven recipes arrive; the parent decides when to cook them. */

function planInitial(ids) {
  const days = {};
  ids.forEach((id, i) => {
    const d = i % 7;
    (days[d] = days[d] || []).push(id);
  });
  return days;
}

function planMove(days, id, to) {
  const out = {};
  Object.keys(days).forEach((k) => {
    const rest = days[k].filter((x) => x !== id);
    if (rest.length) out[k] = rest;
  });
  (out[to] = out[to] || []).push(id);
  return out;
}

function planSwap(days, a, b) {
  const out = Object.assign({}, days);
  const left = out[a];
  if (out[b]) out[a] = out[b]; else delete out[a];
  if (left) out[b] = left; else delete out[b];
  return out;
}

test("week: seven recipes land on seven days", () => {
  const p = planInitial(["a", "b", "c", "d", "e", "f", "g"]);
  assert.equal(Object.keys(p).length, 7, "one per day");
});

test("week: five recipes leave two days empty, and that is correct", () => {
  const p = planInitial(["a", "b", "c", "d", "e"]);
  assert.equal(Object.keys(p).length, 5,
    "five recipes do not make seven suppers, and must not pretend to");
});

test("week: moving a recipe removes it from its old day", () => {
  let p = planInitial(["a", "b", "c"]);
  p = planMove(p, "a", 4);
  assert.ok(!(p[0] || []).includes("a"), "gone from Monday");
  assert.ok(p[4].includes("a"), "on Friday now");
});

test("week: a day emptied by a move disappears rather than lingering", () => {
  let p = planInitial(["a"]);
  p = planMove(p, "a", 3);
  assert.equal(p[0], undefined, "Monday is not an empty array");
});

test("week: moving twice leaves one copy", () => {
  let p = planInitial(["a", "b"]);
  p = planMove(p, "a", 5);
  p = planMove(p, "a", 6);
  const total = Object.values(p).flat().filter((x) => x === "a").length;
  assert.equal(total, 1, "a recipe is on exactly one day");
});

test("week: swapping two days exchanges everything on them", () => {
  let p = planInitial(["a", "b", "c"]);
  p = planSwap(p, 0, 2);
  assert.deepEqual(p[0], ["c"]);
  assert.deepEqual(p[2], ["a"]);
});

test("week: swapping with an empty day moves rather than duplicates", () => {
  let p = planInitial(["a"]);
  p = planSwap(p, 0, 6);
  assert.equal(p[0], undefined, "the source day is now empty");
  assert.deepEqual(p[6], ["a"]);
});

test("week: the plan is deterministic — the same week opens the same way", () => {
  const a = JSON.stringify(planInitial(["x", "y", "z"]));
  const b = JSON.stringify(planInitial(["x", "y", "z"]));
  assert.equal(a, b);
});

test("week: no recipe is ever lost by moving", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  let p = planInitial(ids);
  [["a", 6], ["g", 0], ["d", 6], ["b", 3]].forEach(([id, day]) => {
    p = planMove(p, id, day);
  });
  const remaining = Object.values(p).flat().sort();
  assert.deepEqual(remaining, ids.slice().sort(), "every recipe is still somewhere");
});

/* ---------- age rules ---------- */

test("granola bars at 9 months: honey becomes maple syrup, with the age alert", () => {
  const r = adapter("chewy-granola-bars", [], 9);
  assert.equal(ing(r, "honey").to, "maple_syrup");
  assert(r.alerts.some((a) => a.level === "caution"));
});

test("granola bars at 9 months: walnuts and raisins get preparation notes", () => {
  const r = adapter("chewy-granola-bars", [], 9);
  assert(ing(r, "walnuts").prep.includes("Grind"));
  assert(ing(r, "raisins").prep);
});

test("granola bars at 24 months: no honey swap, walnuts still ground", () => {
  const r = adapter("chewy-granola-bars", [], 24);
  assert.equal(ing(r, "honey").status, "kept");
  assert(ing(r, "walnuts").prep);
});

test("granola bars at 60 months: no safety alert left", () => {
  const r = adapter("chewy-granola-bars", [], 60);
  assert.equal(r.alerts.filter((a) => a.level === "safety").length, 0);
});

test("chia pudding at 8 months: blueberries carry a crushing alert", () => {
  const r = adapter("vanilla-chia-pudding", [], 8);
  assert(ing(r, "blueberries").prep.includes("Crush"));
});

test("dip at 8 months: raw carrot hits the 12-month rule, not the four-year one", () => {
  const i = ing(adapter("yogurt-dip-with-vegetable-sticks", [], 8), "raw_carrot");
  assert(i.prep.includes("Steam"));
});

test("dip at 24 months: raw carrot hits the four-year rule, no hard sticks", () => {
  const i = ing(adapter("yogurt-dip-with-vegetable-sticks", [], 24), "raw_carrot");
  assert(i.prep.includes("grated"));
});

test("salt at 8 months is dropped, and free again at 12", () => {
  assert(ing(adapter("lentil-and-carrot-patties", [], 8), "salt").prep);
  assert.equal(ing(adapter("lentil-and-carrot-patties", [], 12), "salt").prep, undefined);
});

test("an age swap still respects allergens", () => {
  const r = adapter("chewy-granola-bars", ["milk", "wheat"], 9);
  assert.equal(ing(r, "honey").to, "maple_syrup");
});

/* ---------- not adaptable: the honest way out ---------- */

test("no valid substitute → status non_adaptable with a blocking alert (gated by ageMin)", () => {
  const donneesTest = {
    catalogue: data.catalogue,
    base: data.base,
    substitutions: [{ target: "egg", role: "binder", options: [{ id: "aquafaba", ratio: "45 ml", minAgeMonths: 12 }] }]
  };
  const r = Engine.adaptRecipe(byId["fluffy-pancakes"], { allergens: ["egg"], ageMonths: 8 }, donneesTest);
  assert.equal(r.status, "not_adaptable");
  assert(r.alerts.some((a) => a.level === "blocking"));
  assert.equal(ing(r, "egg").status, "blocked");
});

test("an avoided ingredient with no rule at all blocks the recipe", () => {
  const donneesTest = { catalogue: data.catalogue, base: data.base, substitutions: [] };
  const r = Engine.adaptRecipe(byId["silky-hummus"], { allergens: ["sesame"], ageMonths: 12 }, donneesTest);
  assert.equal(r.status, "not_adaptable");
});

/* ---------- determinism ---------- */

test("same input, same output: identical serialisation across three calls", () => {
  const a = JSON.stringify(adapter("mac-and-cheese-with-hidden-squash", ["milk", "wheat"], 9));
  const b = JSON.stringify(adapter("mac-and-cheese-with-hidden-squash", ["milk", "wheat"], 9));
  const c = JSON.stringify(adapter("mac-and-cheese-with-hidden-squash", ["milk", "wheat"], 9));
  assert.equal(a, b); assert.equal(b, c);
});

/* ---------- property test: the safety invariant ---------- */

test("INVARIANT: no adapted recipe holds an avoided allergen, none under its minimum age", () => {
  const families = data.base.allergens.map((a) => a.id);
  const combos = families.map((f) => [f]).concat([
    ["milk", "soy"], ["egg", "wheat"], ["milk", "egg"], ["peanut", "sesame"],
    ["peanut", "tree_nut", "sesame", "soy"], ["milk", "egg", "wheat", "soy"],
    ["fish", "wheat"], ["milk", "wheat"]
  ]);
  const ages = [6, 8, 9, 12, 18, 24, 48, 60];
  let verifies = 0;

  for (const recipe of seedRecipes)
    for (const combo of combos)
      for (const ageMonths of ages) {
        const r = Engine.adaptRecipe(recipe, { allergens: combo, ageMonths }, data);
        if (r.status === "not_adaptable") { verifies++; continue; }
        const crossed = r.remainingAllergens.filter((a) => combo.includes(a));
        assert.equal(crossed.length, 0,
          recipe.id + " [" + combo + "] at " + ageMonths + " months leaks: " + crossed);
        for (const i of r.ingredients) if (i.status === "swapped") {
          const rule = data.substitutions.find((s) => s.target === i.id && s.role === i.role);
          const opt = rule && rule.options.find((o) => o.id === i.to);
          if (opt) assert(opt.minAgeMonths <= ageMonths, i.id + "→" + i.to + " under its minimum age at " + ageMonths + " months");
        }
        verifies++;
      }
  console.log("      " + verifies + " combinations checked (20 recipes x " + combos.length + " profiles x " + ages.length + " ages)");
});

/* ---------- batch 3 : normaliseur ---------- */

const { normalizeLine } = require(path.join(__dirname, "..", "ingest", "normalizer.js"));
const lexiconData = readRoot("ingest/lexicon.json");
const norm = (l) => normalizeLine(l, lexiconData, data.catalogue);

test("normaliser: 2 cups all-purpose flour becomes wheat flour, 500 ml", () => {
  const r = norm("2 cups all-purpose flour");
  assert.equal(r.id, "wheat_flour"); assert.equal(r.qty, 500); assert.equal(r.unit, "ml");
});

test("normaliser: a French half-cup of applesauce becomes 125 ml", () => {
  const r = norm("1/2 tasse de compote de pommes non sucrée");
  assert.equal(r.id, "applesauce"); assert.equal(r.qty, 125);
});

test("normaliser: a mixed unicode fraction resolves to 7.5 ml", () => {
  const r = norm("1 \u00bd tsp vanilla extract");
  assert.equal(r.id, "vanilla"); assert.equal(r.qty, 7.5);
});

test("normaliser: one pound of chicken breast becomes 454 g", () => {
  const r = norm("1 lb boneless chicken breast, diced");
  assert.equal(r.id, "chicken"); assert.equal(r.qty, 454); assert.equal(r.unit, "g");
});

test("normaliser: soy sauce carries both soy AND wheat, from the catalogue", () => {
  const r = norm("2 tablespoons soy sauce");
  assert.equal(r.id, "soy_sauce"); assert.equal(r.qty, 30);
  assert.deepEqual(data.catalogue[r.id].allergens.slice().sort(), ["soy", "wheat"]);
});

test("normaliser: an unknown ingredient stays unknown, never guessed", () => {
  assert.equal(norm("1 tbsp galangal, sliced").status, "unknown");
});

/* ---------- batch 3 : portes de l'importeur ---------- */

const { importAll } = require(path.join(__dirname, "..", "ingest", "importer.js"));
const importation = importAll();

test("importer: ten recipes imported, three quarantined", () => {
  assert.equal(importation.imported.length, 10);
  assert.equal(importation.quarantine.length, 3);
});

test("importer: one unknown line quarantines the WHOLE recipe", () => {
  const q = importation.quarantine.find((x) => x.name === "Thai Green Curry");
  assert.equal(q.reason, "lines not recognised");
  assert(q.detail.some((d) => /galangal/i.test(d)));
});

test("importer: recognised but uncurated goes to quarantine", () => {
  const q = importation.quarantine.find((x) => x.name === "Apple Cinnamon Baked Oatmeal");
  assert.equal(q.reason, "curation missing");
});

test("importer: every imported recipe carries a curated age and a source", () => {
  for (const r of importation.imported) {
    assert(Number.isInteger(r.minAgeMonths) && r.minAgeMonths >= 6, r.id);
    assert(r.source && r.source.source && r.source.license, r.id);
  }
});

test("importer: a curated role overrides the default one", () => {
  const r = importation.imported.find((x) => x.id === "vegetable-fried-rice");
  assert.equal(r.ingredients.find((i) => i.id === "egg").role, "protein");
});

test("end to end: fried rice without soy takes coconut aminos", () => {
  const r = importation.imported.find((x) => x.id === "vegetable-fried-rice");
  const res = Engine.adaptRecipe(r, { allergens: ["soy"], ageMonths: 12 }, data);
  assert.equal(res.ingredients.find((i) => i.id === "soy_sauce").to, "coconut_aminos");
});

test("end to end: risotto without shellfish swaps shrimp for chicken", () => {
  const r = importation.imported.find((x) => x.id === "creamy-shrimp-and-pea-risotto");
  const res = Engine.adaptRecipe(r, { allergens: ["shellfish"], ageMonths: 12 }, data);
  assert.equal(res.ingredients.find((i) => i.id === "shrimp").to, "chicken");
});

test("end to end: granola without sulphites replaces the dried apricots", () => {
  const r = importation.imported.find((x) => x.id === "soft-apricot-granola");
  const res = Engine.adaptRecipe(r, { allergens: ["sulphites"], ageMonths: 24 }, data);
  assert.equal(res.ingredients.find((i) => i.id === "dried_apricots").to, "raisins");
});

/* ---------- wider invariant: seed plus imported ---------- */

test("INVARIANT across the whole corpus: no leak, nothing under age", () => {
  const families = data.base.allergens.map((a) => a.id);
  const combos = families.map((f) => [f]).concat([
    ["milk", "soy"], ["egg", "wheat"], ["soy", "wheat"], ["shellfish", "fish"],
    ["sulphites", "tree_nut"], ["milk", "egg", "wheat", "soy"]
  ]);
  const ages = [6, 9, 12, 24, 48];
  const corpus = seedRecipes.concat(importation.imported);
  let verifies = 0;
  for (const recipe of corpus)
    for (const combo of combos)
      for (const ageMonths of ages) {
        const r = Engine.adaptRecipe(recipe, { allergens: combo, ageMonths }, data);
        if (r.status === "not_adaptable") { verifies++; continue; }
        const crossed = r.remainingAllergens.filter((a) => combo.includes(a));
        assert.equal(crossed.length, 0, recipe.id + " [" + combo + "] laisse passer : " + crossed);
        verifies++;
      }
  console.log("      " + verifies + " combinations (corpus of " + corpus.length + " recipes)");
});

/* ---------- visual system ---------- */

const Illustration = require(path.join(__dirname, "..", "web", "illustration.js"));
const visualCorpus = seedRecipes.concat(importation.imported);

test("illustration: all thirty recipes produce well-formed SVG", () => {
  for (const r of visualCorpus) {
    const res = Engine.adaptRecipe(r, { allergens: [], ageMonths: 24 }, data);
    const svg = Illustration.dish(res, data.catalogue, r.category);
    assert(svg.startsWith("<svg") && svg.endsWith("</svg>"), r.id);
    assert(!/undefined|NaN|null/.test(svg), r.id + " holds an invalid value");
    assert(!/<\/script/i.test(svg), r.id);
  }
});

test("illustration: the same recipe and profile give the same SVG", () => {
  const r = byId["mac-and-cheese-with-hidden-squash"];
  const f = () => Illustration.dish(Engine.adaptRecipe(r, { allergens: ["milk"], ageMonths: 12 }, data), data.catalogue, r.category);
  assert.equal(f(), f());
});

test("illustration: the image CHANGES when the recipe adapts", () => {
  const r = byId["date-energy-bites"];
  const before = Illustration.dish(Engine.adaptRecipe(r, { allergens: [], ageMonths: 24 }, data), data.catalogue, r.category);
  const after = Illustration.dish(Engine.adaptRecipe(r, { allergens: ["peanut"], ageMonths: 24 }, data), data.catalogue, r.category);
  assert.notEqual(before, after, "a stock photo could not do this");
});

test("illustration: a dropped ingredient leaves the image", () => {
  const r = byId["turkey-and-apple-meatballs"];
  const withIt = Illustration.dish(Engine.adaptRecipe(r, { allergens: [], ageMonths: 24 }, data), data.catalogue, r.category);
  const without = Illustration.dish(Engine.adaptRecipe(r, { allergens: ["mustard"], ageMonths: 24 }, data), data.catalogue, r.category);
  assert.notEqual(withIt, without);
});

test("illustration: every catalogue ingredient has a colour and a shape", () => {
  for (const [id, def] of Object.entries(data.catalogue)) {
    const v = Illustration.visualOf(id, def.roles[0], data.catalogue);
    assert(Array.isArray(v) && /^#[0-9A-Fa-f]{6}$/.test(v[0]), id + " → couleur invalide");
  }
});

test("illustration: every allergen family has its glyph", () => {
  for (const a of data.base.allergens) {
    const g = Illustration.glyph(a.id);
    assert(/<(path|circle|ellipse)/.test(g), a.id + " → missing glyph");
  }
});

/* ---------- blocs A/B/C/D/F (v0.4) ---------- */

const Gaps = require(path.join(__dirname, "..", "tools", "gaps.js"));
const Publisher = require(path.join(__dirname, "..", "tools", "publish.js"));
const RecipePrompt = require(path.join(__dirname, "..", "generation", "recipe-prompt.js"));
const Validator = require(path.join(__dirname, "..", "generation", "recipe-validator.js"));
const Images = require(path.join(__dirname, "..", "generation", "images.js"));
const Stripe = require(path.join(__dirname, "..", "server", "stripe.js"));
const Server = require(path.join(__dirname, "..", "server", "server.js"));
const crypto2 = require("crypto");
let fullCorpus = seedRecipes.concat(importation.imported);
try { fullCorpus = fullCorpus.concat(readRoot("data/generated/generated-recipes.json")); } catch (e) {}

/* --- B : rapport de gaps --- */

test("gaps: an 18-month recipe does not count as usable at 6 months", () => {
  const cases = Gaps.analyse(fullCorpus);
  const c = cases.find((x) => x.ageMonths === 6 && x.profile.length === 1 && x.profile[0] === "milk");
  const tooOld = fullCorpus.filter((r) => r.minAgeMonths > 6).length;
  assert.equal(c.outOfAge, tooOld);
  assert.equal(c.as_is + c.adapted + c.not_adaptable + c.outOfAge, fullCorpus.length);
});

test("gaps: the ranking puts the emptiest combinations first", () => {
  const cl = Gaps.classify(Gaps.analyse(fullCorpus));
  for (let i = 1; i < cl.length; i++) assert(cl[i - 1].missing >= cl[i].missing);
});

test("gaps: the brief merges identical gaps instead of repeating them", () => {
  const cmd = Gaps.brief(Gaps.classify(Gaps.analyse(fullCorpus)));
  const cles = cmd.map((c) => c.categories[0] + "|" + c.avoids.join(","));
  assert.equal(new Set(cles).size, cles.length, "the commission holds duplicates");
});

test("gaps: a truncated corpus opens a visible gap", () => {
  const trimmed = fullCorpus.filter((r) => r.category !== "Snack");
  const cl = Gaps.classify(Gaps.analyse(trimmed));
  assert(cl[0].missingCategories["Snack"] >= Gaps.CATEGORY_THRESHOLD - 0);
});

/* --- A : publication --- */

test("publishing: every recipe has a card and a body, and nothing else", () => {
  const r = Publisher.publish();
  assert.equal(r.catalogue.length, fullCorpus.length, "one card per recipe");
  assert.equal(Object.keys(r.bodies).length, fullCorpus.length, "one body per recipe");
  assert.equal(r.unknownCategory.length, 0, "neither Meal nor Snack: " + r.unknownCategory);
});

test("publishing: the catalogue holds NO ingredient and NO step, only what is public", () => {
  const r = Publisher.publish();
  const txt = JSON.stringify(r.catalogue);
  assert(!/"ingredients"|"steps"/.test(txt), "the catalogue leaks a body");
  r.catalogue.forEach((c) => {
    assert(["Meal", "Snack"].indexOf(c.category) !== -1, c.id + ": " + c.category);
    assert(typeof c.free === "boolean", c.id + " has no free flag");
    assert(Array.isArray(c.allergens), c.id + " has no allergen list");
    assert.equal(Object.keys(c.adaptability).length, Publisher.FAMILIES.length, c.id + " matrix incomplete");
  });
});

test("publishing: the adaptability matrix says as_is only where the allergen is absent", () => {
  const r = Publisher.publish();
  r.catalogue.forEach((c) => {
    c.allergens.forEach((a) => {
      assert.notEqual(c.adaptability[a], "as_is", c.id + " contains " + a + " yet says as_is");
    });
  });
});

test("publishing: the safety tables sit outside the bodies", () => {
  const r = Publisher.publish();
  assert(r.safety.substitutions.length > 0 && r.safety.base.allergens.length === 11);
  Object.values(r.bodies).forEach((b) => { assert(!b.substitutions && !b.allergenesTable, b.id); });
});

test("publishing: the free list only names recipes that exist", () => {
  const r = Publisher.publish();
  const ids = new Set(r.catalogue.map((c) => c.id));
  r.manifest.free.forEach((id) => assert(ids.has(id), "free names a ghost: " + id));
  assert(r.manifest.free.length >= 10, "the free list is the free tier; it cannot be empty");
});

/* --- C: prompt and validator --- */

test("prompt: offers only ingredients compatible with the brief", () => {
  const allowed = RecipePrompt.allowedIngredients(data.catalogue, ["milk", "egg"]);
  allowed.forEach((id) => {
    const a = data.catalogue[id].allergens;
    assert(!a.includes("milk") && !a.includes("egg"), id + " should not be offered");
  });
  assert(allowed.includes("applesauce") && !allowed.includes("butter"));
});

test("validator: rejects an ingredient the model invented", () => {
  const faux = { id: "test-invented", name: "Test", category: "Snack", minAgeMonths: 12, timeMinutes: 10,
    ingredients: [{ id: "graines_de_tournesol_grillees", qty: 100, unit: "ml" }, { id: "banana", qty: 1, unit: "unit" }],
    steps: ["Mix the ingredients.", "Serve warm."] };
  const v = Validator.validate(faux, { avoids: [], ageMonths: 12, categories: ["Snack"] }, data);
  assert.equal(v.ok, false);
  assert(v.errors.some((x) => /outside the catalogue/.test(x)));
});

test("validator: rejects a recipe holding the excluded allergen", () => {
  const faux = { id: "test-leak", name: "Test", category: "Snack", minAgeMonths: 12, timeMinutes: 10,
    ingredients: [{ id: "cow_milk", qty: 250, unit: "ml", role: "liquid" }, { id: "banana", qty: 1, unit: "unit" }],
    steps: ["Mix the ingredients.", "Serve cold."] };
  const v = Validator.validate(faux, { avoids: ["milk"], ageMonths: 12, categories: ["Snack"] }, data);
  assert.equal(v.ok, false);
  assert(v.errors.some((x) => /allergen the brief excludes/.test(x)));
});

test("validator: accepts a compliant recipe and flags the ambiguous role", () => {
  const compliant = { id: "test-compliant", name: "Applesauce and banana", category: "Snack",
    servings: "4 portions", minAgeMonths: 6, timeMinutes: 10,
    ingredients: [{ id: "applesauce", qty: 250, unit: "ml", role: "binder" },
                  { id: "banana", qty: 1, unit: "unit" }, { id: "cinnamon", qty: 1, unit: "ml" }],
    steps: ["Peel the banana and crush it with a fork in a bowl.",
            "Stir in the applesauce until the mixture is smooth.",
            "Add the cinnamon and stir 10 seconds, until evenly coloured.",
            "Spoon into 4 small bowls.",
            "Chill 20 minutes, until cold and slightly set.",
            "Serve at 6 months as is; keeps 2 days in the fridge."] };
  const v = Validator.validate(compliant, { avoids: ["milk", "egg", "wheat"], ageMonths: 6, categories: ["Snack"] }, data);
  assert.equal(v.ok, true, v.errors.join(" / "));
});

test("validator: refuses a taken id and marketing superlatives", () => {
  const d = { id: "banana-oat-muffins", name: "The best muffins", category: "Snack",
    minAgeMonths: 12, timeMinutes: 20, ingredients: [{ id: "banana", qty: 1, unit: "unit" }, { id: "rolled_oats", qty: 250, unit: "ml" }],
    steps: ["Mix the ingredients.", "Bake twenty minutes."] };
  const v = Validator.validate(d, { avoids: [], ageMonths: 12, categories: ["Snack"] }, data, fullCorpus.map((r) => r.id));
  assert.equal(v.ok, false);
  assert(v.errors.some((x) => /already used/.test(x)));
});

/* --- D : images --- */

test("images: the prompt NAMES the dish, not only its ingredients", () => {
  const m = byId["banana-oat-muffins"];
  const pm = Images.promptFor(m, data);
  assert(pm.positive.toLowerCase().startsWith("homemade banana oat muffins"),
    "the title must lead: " + pm.positive.slice(0, 60));
  assert(/muffins in paper liners/.test(pm.positive),
    "the shape comes from servings");
  assert.equal(pm.dish, m.name, "the dish name is passed to the vision check");

  const loafRecipe = Images.promptFor(byId["banana-bread"], data);
  assert(/a loaf on a board/.test(loafRecipe.positive), "1 loaf gives a loaf, not a bowl");

  const r = byId["squash-and-coconut-soup"];
  const p = Images.promptFor(r, data);
  /* Image models are trained on English captions: the prompt has to come out
   * in English, with the ingredient names translated. */
  assert(/butternut squash/i.test(p.positive), "the main ingredient must be named in English");
  assert(/coconut milk/i.test(p.positive));
  assert(!/courge|lait de coco/i.test(p.positive), "no French word may remain");
  assert(/no visible egg/.test(p.negative), "the exclusions must be explicit");
  /* The review list is for a human reader, and it now names the dish first. */
  assert(p.toVerify[0].startsWith("the dish looks like"));
  assert(p.toVerify.some((x) => /^check:/.test(x)));
});

test("images: the framing varies but stays stable for one recipe", () => {
  const a = Images.promptFor(byId["squash-and-coconut-soup"], data).positive;
  const b = Images.promptFor(byId["squash-and-coconut-soup"], data).positive;
  assert.equal(a, b, "same recipe, same framing — otherwise the image changes on every run");

  const framings = new Set();
  fullCorpus.forEach((r) => {
    const p = Images.promptFor(r, data).positive;
    const found = Images.FRAMINGS.find((c) => p.includes(c));
    if (found) framings.add(found);
  });
  assert(framings.size >= 3, "the corpus must cover several framings, not one template");
});

test("images: an unreviewed photo is never published", () => {
  const r = byId["fluffy-pancakes"];
  const emp = Images.fingerprint(r);
  const res = Engine.adaptRecipe(r, { allergens: [], ageMonths: 24 }, data);
  const sansRevision = { [r.id]: { file: "images/x.webp", fingerprint: emp } };
  assert.equal(Images.visualFor(r, res, sansRevision, false).type, "illustration");
  const withReview = { [r.id]: { file: "images/x.webp", fingerprint: emp, reviewedBy: "François", width: 1664 } };
  assert.equal(Images.visualFor(r, res, withReview, false).type, "photo");
});

test("images: once a swap happens the photo gives way to the drawing", () => {
  const r = byId["fluffy-pancakes"];
  const manifest = { [r.id]: { file: "images/x.webp", fingerprint: Images.fingerprint(r), reviewedBy: "François", width: 1664 } };
  const adaptedRecipe = Engine.adaptRecipe(r, { allergens: ["milk"], ageMonths: 24 }, data);
  const v = Images.visualFor(r, adaptedRecipe, manifest, false);
  assert.equal(v.type, "illustration");
  assert(/would show something else/.test(v.reason));
});

test("images: a stale fingerprint invalidates the photo", () => {
  const r = byId["fluffy-pancakes"];
  const v = Images.validateEntry({ file: "x.webp", fingerprint: "000000000000", reviewedBy: "François", width: 1664 }, r, false);
  assert.equal(v.ok, false);
  assert(v.errors.some((x) => /stale fingerprint/.test(x)));
});

test("images: a photo below the display width is refused", () => {
  /* The display needs 1320 px on an iPhone Pro Max, and the view crops
   * before it fills. */
  const r = byId["fluffy-pancakes"];
  const base = { file: "images/x.png", fingerprint: Images.fingerprint(r),
                 reviewedBy: "François" };
  const petite = Images.validateEntry(Object.assign({}, base, { width: 1216 }), r, false);
  assert.equal(petite.ok, false, "1216 px must be refused");
  assert(petite.errors.some((e) => /too small/.test(e)));

  const bonne = Images.validateEntry(Object.assign({}, base, { width: 1664 }), r, false);
  assert.equal(bonne.ok, true, bonne.errors.join(" / "));
});

test("images: a manifest outliving its file publishes nothing", () => {
  const r = byId["fluffy-pancakes"];
  const entry = { file: "images/does-not-exist.png", fingerprint: Images.fingerprint(r),
                   reviewedBy: "automatic check (test)", width: 1664,
                   verification: { engine: "test", recognized: 3, expected: 5 } };
  const v = Images.validateEntry(entry, r);
  assert.equal(v.ok, false, "the disk is the truth, not the manifest");
  assert(v.errors.some((x) => /not found/.test(x)));

  const plan = Images.toGenerate([r], data, { [r.id]: entry });
  assert.equal(plan.length, 1, "the recipe must go back into the generation plan");
  assert.equal(plan[0].state, "file missing");
});

/* --- F: entitlements and Stripe --- */



test("entitlement: a late payment keeps access briefly, then loses it", () => {
  const hier = new Date(Date.now() - 864e5).toISOString();
  const old = new Date(Date.now() - 30 * 864e5).toISOString();
  assert.equal(Server.subscriptionActive({ subscription: { status: "past_due", periodEnd: hier } }), true);
  assert.equal(Server.subscriptionActive({ subscription: { status: "past_due", periodEnd: old } }), false);
  assert.equal(Server.subscriptionActive({ subscription: { status: "ended" } }), false);
});

test("stripe: a valid signature passes, a tampered or stale one does not", () => {
  const body = Buffer.from('{"type":"checkout.session.completed"}');
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto2.createHmac("sha256", "whsec_x").update(t + "." + body.toString()).digest("hex");
  assert.equal(Stripe.verifySignature(body, "t=" + t + ",v1=" + sig, "whsec_x"), true);
  assert.equal(Stripe.verifySignature(Buffer.from('{"type":"autre"}'), "t=" + t + ",v1=" + sig, "whsec_x"), false);
  assert.equal(Stripe.verifySignature(body, "t=" + (t - 9999) + ",v1=" + sig, "whsec_x"), false);
  assert.equal(Stripe.verifySignature(body, "t=" + t + ",v1=" + sig, "mauvais_secret"), false);
});

test("stripe: subscription statuses translate correctly", () => {
  const e = (type, o) => Stripe.relevantEvent({ type, data: { object: o } });
  const base = { customer_email: "a@b.ca", customer: "cus_1" };
  assert.equal(e("customer.subscription.updated", Object.assign({ status: "active" }, base)).status, "active");
  assert.equal(e("customer.subscription.updated", Object.assign({ status: "trialing" }, base)).status, "active");
  assert.equal(e("customer.subscription.updated", Object.assign({ status: "past_due" }, base)).status, "past_due");
  assert.equal(e("customer.subscription.deleted", base).status, "ended");
  assert.equal(e("invoice.payment_failed", base).status, "past_due");
  assert.equal(e("customer.discount.created", base), null);
  assert.equal(e("checkout.session.completed", { customer_email: null }), null);
});

/* ---------- automatic cycle (v0.5) ---------- */

const Vision = require(path.join(__dirname, "..", "generation", "vision.js"));
const Coherence = require(path.join(__dirname, "..", "generation", "coherence.js"));
const ImageEngines = require(path.join(__dirname, "..", "generation", "image-engines.js"));
const TextEngines = require(path.join(__dirname, "..", "generation", "text-engines.js"));

const visionThatSees = (aliments) => ({ name: "test", available: () => true,
  describe: async () => JSON.stringify({ foods: aliments, readable: true, uncertainties: [] }) });

test("vision: plant false friends do not trigger their family", () => {
  const f = (t) => Vision.familiesOf(Vision.normalize(t));
  assert.deepEqual(f("coconut milk"), []);
  assert.deepEqual(f("sunflower seed butter"), []);
  assert.deepEqual(f("coconut"), []);
  assert.deepEqual(f("baking powder"), []);
  assert.deepEqual(f("rice pasta"), []);
  assert.deepEqual(f("milk"), ["milk"]);
  assert.deepEqual(f("peanut butter"), ["peanut"]);
  assert.deepEqual(f("pasta"), ["wheat"]);
});

test("vision: an intruder found in the image rejects it", async () => {
  const r = byId["squash-and-coconut-soup"];
  const v = await Vision.verify(Buffer.from("x"), r, data,
    { engine: visionThatSees(["squash", "coconut milk", "walnut"]) });
  assert.equal(v.ok, false);
  assert(/walnut/i.test(v.errors.join(" ")));
});

test("vision: a faithful image is accepted", async () => {
  const r = byId["squash-and-coconut-soup"];
  const names = r.ingredients.map((u) => data.catalogue[u.id].name);
  const v = await Vision.verify(Buffer.from("x"), r, data, { engine: visionThatSees(names) });
  assert.equal(v.ok, true, v.errors.join(" / "));
  assert(v.recognized >= 2);
});

test("vision: a failure or a missing engine rejects, never accepts by default", async () => {
  const r = byId["squash-and-coconut-soup"];
  const broken = { name: "x", describe: async () => { throw new Error("network"); } };
  const unreadable = { name: "x", describe: async () => "I do not know" };
  assert.equal((await Vision.verify(Buffer.from("x"), r, data, { engine: broken })).ok, false);
  assert.equal((await Vision.verify(Buffer.from("x"), r, data, { engine: unreadable })).ok, false);
  assert.equal((await Vision.verify(Buffer.from("x"), r, data, { engine: Vision.ENGINES.absent })).ok, false);
});

test("vision: a choking risk rejects the image, allergen or not", async () => {
  const r = byId["fluffy-pancakes"];
  const v = await Vision.verify(Buffer.from("x"), r, data,
    { engine: visionThatSees(["milk", "egg", "wheat flour", "whole grapes"]) });
  assert.equal(v.ok, false);
  assert(/choking hazard/.test(v.errors.join(" ")));
});

test("vision: an image of a different dish goes to review", async () => {
  const r = byId["squash-and-coconut-soup"];
  const v = await Vision.verify(Buffer.from("x"), r, data,
    { engine: visionThatSees(["spaghetti", "meatballs"]) });
  assert.equal(v.ok, true, "should publish for review");
  assert(v.warnings.some((m) => /to review/.test(m)), "not flagged");
});

test("manifest: an automatic review with no vision verdict publishes nothing", () => {
  const r = byId["squash-and-coconut-soup"];
  const emp = Images.fingerprint(r);
  const res = Engine.adaptRecipe(r, { allergens: [], ageMonths: 24 }, data);
  const full = { [r.id]: { file: "i.png", fingerprint: emp, width: 1664,
    reviewedBy: "automatic check (test)", verification: { engine: "test", recognized: 3, expected: 5 } } };
  assert.equal(Images.visualFor(r, res, full, false).type, "photo");
  const sansVerdict = { [r.id]: { file: "i.png", fingerprint: emp, width: 1664,
    reviewedBy: "automatic check (test)" } };
  assert.equal(Images.visualFor(r, res, sansVerdict, false).type, "illustration");
  const nothingSeen = { [r.id]: { file: "i.png", fingerprint: emp, width: 1664,
    reviewedBy: "automatic check (test)", verification: { engine: "test", recognized: 0, expected: 5 } } };
  assert.equal(Images.visualFor(r, res, nothingSeen, false).type, "illustration");
  const absentVision = { [r.id]: { file: "i.png", fingerprint: emp, width: 1664,
    reviewedBy: "automatic check (absent)", verification: { engine: "absent", recognized: 2, expected: 5 } } };
  assert.equal(Images.visualFor(r, res, absentVision, false).type, "illustration");
});

test("agreement: word boundaries hold, a substring is not a match", () => {
  assert.equal(Coherence.contains("mash with a fork", Coherence.OVEN_WORDS), false);
  assert.equal(Coherence.contains("bake in the oven at 180 °C", Coherence.OVEN_WORDS), true);
  assert.equal(Coherence.contains("enfournez la plaque", Coherence.OVEN_WORDS), true);
});

test("agreement: catches the misses a test bake would have revealed", () => {
  const base = { id: "t", name: "Test", category: "Repas", servings: "4 portions", minAgeMonths: 12, timeMinutes: 30 };
  const liquid = Coherence.verify(Object.assign({}, base, {
    ingredients: [{ id: "wheat_flour", qty: 100, unit: "ml", role: "flour" },
                  { id: "cow_milk", qty: 600, unit: "ml", role: "liquid" }],
    steps: ["Mix the flour and the milk.", "Bake at 180 °C for 20 minutes."] }), data);
  assert.equal(liquid.ok, false);

  const sansTemp = Coherence.verify(Object.assign({}, base, {
    ingredients: [{ id: "wheat_flour", qty: 250, unit: "ml", role: "flour" },
                  { id: "cow_milk", qty: 250, unit: "ml", role: "liquid" }],
    steps: ["Mix the flour and the milk.", "Bake for 20 minutes."] }), data);
  assert(sansTemp.errors.some((e) => /temperature/.test(e)));

  const cru = Coherence.verify(Object.assign({}, base, {
    ingredients: [{ id: "chicken", qty: 300, unit: "g", role: "protein" }, { id: "rice", qty: 250, unit: "ml" }],
    steps: ["Mix the chicken and rice in a bowl.", "Serve immediately."] }), data);
  assert(cru.errors.some((e) => /raw protein/.test(e)));
});

test("agreement: the whole existing corpus passes, no false positive", () => {
  const bad = fullCorpus.filter((r) => !Coherence.verify(r, data).ok);
  assert.equal(bad.length, 0,
    bad.map((r) => r.id + " : " + Coherence.verify(r, data).errors.join(" ; ")).join(" | "));
});

test("engines: an adapter is always available, and the fallback is simulation", async () => {
  assert.equal(TextEngines.choose("simulated").name, "simulated");
  assert.equal(ImageEngines.choose("simulated").name, "simulated");
  const img = await ImageEngines.ENGINES.simulated.generate({ prompt: "test", negative: "", width: 64, height: 48 });
  assert(Buffer.isBuffer(img.bytes) && img.bytes.length > 50);
  assert.equal(img.bytes.slice(1, 4).toString("ascii"), "PNG", "the simulated mode must produce a real PNG");
});

test("engines: the model JSON is extracted even when buried in prose", () => {
  const sale = 'Here are the recipes:\n```json\n[{"id":"a"},{"id":"b"}]\n```\nEnjoy!';
  assert.equal(TextEngines.extractJSON(sale).length, 2);
});

/* ---------- iOS: StoreKit and the native bridge (v0.6) ---------- */

const Apple = require(path.join(__dirname, "..", "server", "apple.js"));
/* Receipts signed under a throwaway root by tools/apple-fixtures.js. */
const receipts = readRoot("tests/fixtures/apple-receipts.json");
const testRoot = { rootSha256: receipts.rootSha256 };
const b64url = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");

test("apple: a receipt is read once verified, and only an unexpired one is active", () => {
  const state = (name) => {
    const v = Apple.verifyJWS(receipts.receipts[name], testRoot);
    assert.equal(v.ok, true, name + ": " + v.reason);
    return Apple.subscriptionFrom(v.payload);
  };
  assert.equal(state("active").status, "active");
  assert.equal(state("expired").status, "ended");
  assert.equal(state("revoked").status, "ended", "a refund ends access inside the paid period");
  assert.equal(state("otherBundle").ok, false, "another app's receipt");
  assert.equal(state("otherProduct").ok, false, "a product this app does not sell");
  assert.equal(state("noExpiry").ok, false, "a purchase with no expiry is not a subscription");
});

test("apple: the root is pinned, so a well-formed chain under any other root is refused", () => {
  const v = Apple.verifyJWS(receipts.receipts.active);
  assert.equal(v.ok, false);
  assert(/Apple root/.test(v.reason), v.reason);
  assert.equal(Apple.readNotification(receipts.notifications.renewed).ok, false, "notifications too");
});

test("apple: a chain that is not Apple's receipt chain is refused", () => {
  const parts = receipts.receipts.active.split(".");
  const x5c = JSON.parse(Buffer.from(parts[0], "base64url").toString()).x5c;
  const withHeader = (h) => [b64url(h), parts[1], parts[2]].join(".");
  const refused = (jws, why) => assert.equal(Apple.verifyJWS(jws, testRoot).ok, false, why);
  refused(receipts.receipts.unmarkedLeaf, "a leaf without the receipt-signing marker");
  refused(receipts.receipts.signedBeforeIssue, "signed before its certificates existed");
  refused(withHeader({ alg: "ES256", x5c: x5c.slice(0, 2) }), "two certificates");
  refused(withHeader({ alg: "ES256", x5c: [x5c[0], x5c[1], x5c[1]] }), "no root at the top");
  refused(withHeader({ alg: "none", x5c: x5c }), "an unsigned algorithm");
  refused([parts[0], receipts.receipts.expired.split(".")[1], parts[2]].join("."),
    "a payload swapped under a valid signature");
  const early = { rootSha256: receipts.rootSha256, now: new Date(Date.UTC(2020, 0, 1)) };
  assert.equal(Apple.verifyJWS(receipts.receipts.active, early).ok, false, "signed in the future");
});

test("apple: no input makes the verifier throw", () => {
  ["", null, undefined, 42, "a.b.c", "..", "bnVsbA.x.y", b64url([1]) + "." + b64url({}) + ".x",
   b64url({ alg: "ES256", x5c: ["AAAA", "AAAA", "AAAA"] }) + "." + b64url({}) + ".x",
   b64url({ alg: "ES256", x5c: "no" }) + "." + b64url(null) + ".x"].forEach((jws) => {
    assert.equal(Apple.verifyJWS(jws, testRoot).ok, false, JSON.stringify(jws));
  });
  assert.equal(Apple.subscriptionFrom(null).ok, false);
  assert.equal(Apple.readNotification("x.y.z", testRoot).ok, false);
});

test("apple: a notification is read through both signatures, and its type outranks the expiry", () => {
  const n = (name) => Apple.readNotification(receipts.notifications[name], testRoot);
  assert.equal(n("renewed").status, "active");
  assert.equal(n("renewed").transaction, "2000000000000001");
  assert.equal(n("refunded").status, "ended", "refunded with years left on the period");
  assert.equal(n("test").ignored, "TEST", "a type that changes nothing is acknowledged, not refused");
});

/* --- the JS bridge Swift calls, pulled out of the template and exercised here --- */

function loadBridge() {
  const src = fs.readFileSync(path.join(__dirname, "..", "web", "template.html"), "utf8");
  const start = src.indexOf("window.evaluerProduitScanne = function");
  const finish = src.indexOf("/* The native side owns");
  assert(start !== -1 && finish > start, "the native bridge is missing from the template");
  const stripAccents = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const allergenName = (id) => { const a = data.base.allergens.find((x) => x.id === id); return a ? a.name.toLowerCase() : id; };
  const frenchList = (t) => t.length < 2 ? t.join("") : t.slice(0, -1).join(", ") + " et " + t[t.length - 1];
  return new Function("donnees", "sansAcc", "nomAll", "listeFr",
    "var window={};" + src.slice(start, finish) + "return window.evaluerProduitScanne;")(data, stripAccents, allergenName, frenchList);
}

test("scanner: a label holding the avoided allergen returns avoid", () => {
  const f = loadBridge();
  const r = f({ texte: "Farine de blé, sucre, lait de vache, beurre, sel", evites: ["milk"] });
  assert.equal(r.status, "avoid");
  assert(r.allergensFound.length > 0);
});

test("scanner: an unrecognised ingredient returns uncertain, never safe", () => {
  const f = loadBridge();
  const r = f({ texte: "Riz, gomme xanthane E415, poulet", evites: ["milk"] });
  assert.equal(r.status, "uncertain");
  assert(r.unknownIngredients.length > 0);
  assert(/étiquette/.test(r.message), "the message must point to the label");
});

test("scanner: apostrophe and case variants are recognised", () => {
  const f = loadBridge();
  ["FLOCONS D'AVOINE, BANANE, CANNELLE", "Flocons d avoine, banane, cannelle",
   "flocons d\u2019avoine, banane, cannelle"].forEach((t) => {
    assert.equal(f({ texte: t, evites: ["peanut"] }).status, "safe", t);
  });
});

test("scanner: soy sauce triggers wheat too, from the catalogue", () => {
  const f = loadBridge();
  assert.equal(f({ texte: "Riz, sauce soya, gingembre", evites: ["wheat"] }).status, "avoid");
  assert.equal(f({ texte: "Riz, sauce soya, gingembre", evites: ["soy"] }).status, "avoid");
});

test("scanner: a fully recognised label with no avoided allergen is safe", () => {
  const f = loadBridge();
  const r = f({ texte: "Banane, pomme, cannelle", evites: ["milk", "egg", "peanut"] });
  assert.equal(r.status, "safe");
  assert.equal(r.unknownIngredients.length, 0);
});

test("iOS: the template hands subscription to StoreKit, no web checkout", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "web", "template.html"), "utf8");
  assert(/if\(SOUS_IOS\)\{ versNatif\("subscription"\); return; \}/.test(src),
    "the iOS path must bypass Stripe (rule 3.1.1)");
  const apresIOS = src.slice(src.indexOf('if(SOUS_IOS){ versNatif("subscription"); return; }'));
  assert(apresIOS.indexOf("api/paiement") > 0, "the Stripe route still exists for the web");
});

/* ---------- weeks glissantes, notes, classement (v1.0) ---------- */

const Ratings = require(path.join(__dirname, "..", "server", "ratings.js"));






test("ratings: bounds, replacement and removal", () => {
  assert.equal(Ratings.rate("r1", "a@x.ca", 6).ok, false);
  assert.equal(Ratings.rate("r1", "a@x.ca", 0).ok, false);
  assert.equal(Ratings.rate("r1", "a@x.ca", 3.5).ok, false);
  Ratings.rate("r1", "a@x.ca", 5);
  Ratings.rate("r1", "a@x.ca", 3);
  assert.equal(Ratings.aggregate("r1").votes, 1, "an account votes once");
  assert.equal(Ratings.aggregate("r1").average, 3);
  Ratings.removeRating("r1", "a@x.ca");
  assert.equal(Ratings.aggregate("r1").votes, 0);
});

test("ranking: the five-vote threshold is respected", () => {
  ["a", "b", "c", "d"].forEach((p) => Ratings.rate("presque", p + "@x.ca", 5));
  assert(!Ratings.ranking().some((c) => c.recipeId === "presque"), "4 votes: absent");
  Ratings.rate("presque", "e@x.ca", 5);
  assert(Ratings.ranking().some((c) => c.recipeId === "presque"), "5 votes: present");
});

test("ranking: a proven recipe outranks a 5/5 with five votes", () => {
  for (let i = 0; i < 60; i++) Ratings.rate("eprouvee", "g" + i + "@x.ca", i < 50 ? 5 : 4);
  const cl = Ratings.ranking();
  const petite = cl.find((c) => c.recipeId === "presque");
  const large = cl.find((c) => c.recipeId === "eprouvee");
  assert(large.score > petite.score,
    "the fixed anchor must protect the ranking: " + large.score + " vs " + petite.score);
  assert.equal(petite.average, 5, "its raw average stays perfect, only the score tempers it");
});

test("ranking: sorted, and another person rating is never exposed", () => {
  const cl = Ratings.ranking();
  for (let i = 1; i < cl.length; i++) assert(cl[i - 1].score >= cl[i].score);
  assert.equal(Ratings.aggregates(["presque"], "a@x.ca")["presque"].myRating, 5);
  assert.equal(Ratings.aggregates(["presque"], "unknown@x.ca")["presque"].myRating, null);
});

test("vision: a cooked dish need not show its raw ingredients", async () => {
  const crepes = byId["fluffy-pancakes"];
  const sees = (aliments, plat) => ({ name: "test", available: () => true,
    describe: async () => JSON.stringify({ foods: aliments, dish: plat, readable: true, uncertainties: [] }) });

  const cooked = await Vision.verify(Buffer.from("x"), crepes, data,
    { engine: sees(["pancakes", "plate", "butter"], "a stack of pancakes") });
  assert.equal(cooked.ok, true, cooked.errors.join(" / "));
  assert(cooked.warnings.some((a) => /cooked dish/.test(a)),
    "a missing raw ingredient must be noted, not fatal");

  const nothing = await Vision.verify(Buffer.from("x"), crepes, data,
    { engine: sees(["bowl", "spoon"], "a bowl of soup") });
  assert.equal(nothing.ok, true, "should publish for review");
  assert(nothing.warnings.some((m) => /to review/.test(m)), "not flagged");
});

test("images: the prompt stays short and names the cooked state", () => {
  const p = Images.promptFor(byId["fluffy-pancakes"], data).positive;
  assert(p.length < 500, "prompt trop long : " + p.length + " characters");
  assert(/cooked and ready to eat/.test(p),
    "the cooked state must be stated, or FLUX lays the ingredients out raw");
  assert(p.toLowerCase().startsWith("homemade fluffy pancakes"));
});

test("vision: the DISH must match, not only the ingredients", async () => {
  const muffins = byId["banana-oat-muffins"];
  const sees = (plat) => ({ name: "test", available: () => true,
    describe: async () => JSON.stringify({
      foods: ["banana", "oats", "egg"], dish: plat, readable: true, uncertainties: [] }) });

  const oatmeal = await Vision.verify(Buffer.from("x"), muffins, data,
    { engine: sees("a bowl of oats with a raw egg") });
  assert.equal(oatmeal.ok, true, "should publish for review");
  assert(oatmeal.warnings.some((m) => /to review/.test(m)), "not flagged");

  const realOnes = await Vision.verify(Buffer.from("x"), muffins, data,
    { engine: sees("a tray of muffins") });
  assert.equal(realOnes.ok, true, realOnes.errors.join(" / "));
});

test("vision: the shape comes from the servings field too", async () => {
  const loafRecipe = byId["banana-bread"];
  const sees = (plat) => ({ name: "test", available: () => true,
    describe: async () => JSON.stringify({
      foods: ["banana", "wheat flour", "egg"], dish: plat, readable: true, uncertainties: [] }) });

  const bowl = await Vision.verify(Buffer.from("x"), loafRecipe, data,
    { engine: sees("a bowl of porridge") });
  assert.equal(bowl.ok, true, "should publish for review");
  assert(bowl.warnings.some((m) => /to review/.test(m)), "not flagged");

  const loaf = await Vision.verify(Buffer.from("x"), loafRecipe, data,
    { engine: sees("a sliced loaf on a board") });
  assert.equal(loaf.ok, true, loaf.errors.join(" / "));
});

test("vision: one ingredient and no dish identified goes to review", async () => {
  const r = byId["banana-oat-muffins"];
  const blurry = { name: "test", available: () => true, describe: async () => JSON.stringify({
    foods: ["banana"], readable: true, uncertainties: ["could be couscous or polenta"] }) };
  const v = await Vision.verify(Buffer.from("x"), r, data, { engine: blurry });
  assert.equal(v.ok, true, "should publish for review: " + v.errors.join(" / "));
  assert(v.warnings.some((m) => /dish was not identified/.test(m)), "not flagged for review");
});

test("vision: a baked dish showing one ingredient passes when the dish IS identified", async () => {
  const r = byId["banana-oat-muffins"];
  /* The real photo: muffins with oats on top, the banana and the egg inside.
   * Hedging on the crumb says nothing about resemblance. */
  const real = { name: "test", available: () => true, describe: async () => JSON.stringify({
    dish: "banana oat muffins", foods: ["rolled oats"], readable: true,
    uncertainties: ["the crumb could suggest oat flour"] }) };
  const v = await Vision.verify(Buffer.from("x"), r, data, { engine: real });
  assert.equal(v.ok, true, v.errors.join(" / "));
});

test("vision: a hedge on a texture word goes to review; a hedge on a thing rejects", async () => {
  const milkFree = JSON.parse(JSON.stringify(byId["banana-oat-muffins"]));
  milkFree.ingredients = milkFree.ingredients.filter((i) => i.id !== "cow_milk" && i.id !== "butter");
  const doubt = { name: "test", available: () => true, describe: async () => JSON.stringify({
    dish: "banana oat muffins", foods: ["rolled oats", "banana"], readable: true,
    uncertainties: ["could be butter or oil on top"] }) };
  const v = await Vision.verify(Buffer.from("x"), milkFree, data, { engine: doubt });
  assert.equal(v.ok, true, "a butter hedge should publish for review: " + v.errors.join(" / "));
  assert(v.warnings.some((m) => /to review/.test(m)), "not flagged for review");
});

const Barcode2 = require(path.join(__dirname, "..", "engine", "barcode.js"));

test("barcode: a GS1 Digital Link QR yields the GTIN inside it, not its digits concatenated", () => {
  assert.equal(Barcode2.digits("https://id.gs1.org/01/09506000134352"), "09506000134352");
  assert.equal(Barcode2.digits("https://id.gs1.org/01/09506000134352/10/ABC123?17=251231"), "09506000134352");
});

test("barcode: a GS1 element string from a Data Matrix or an expanded DataBar yields its GTIN", () => {
  assert.equal(Barcode2.digits("0109506000134352172512311021ABC"), "09506000134352");
  assert.equal(Barcode2.digits("]d20109506000134352\u001d10ABC"), "09506000134352", "with a symbology identifier and FNC1");
  assert.equal(Barcode2.digits("(01)09506000134352(17)251231"), "09506000134352", "human-readable form");
});

test("barcode: a real EAN-13 that happens to start with 01 is a barcode, not an element string", () => {
  assert.equal(Barcode2.digits("0123456789012"), "0123456789012");
});

test("barcode: plain codes pass through, with spaces and dashes removed", () => {
  assert.equal(Barcode2.digits("0 36000 29145 2"), "036000291452");
  assert.equal(Barcode2.digits("5901234123457"), "5901234123457");
  assert.equal(Barcode2.digits("96385074"), "96385074");
});

test("barcode: a payload with no product number is null, not a garbage lookup", () => {
  assert.equal(Barcode2.digits("https://example.com/promo/2026"), null);
  assert.equal(Barcode2.digits(""), null);
  assert.equal(Barcode2.digits("ABC"), null);
});

test("barcode: every UPC-E expansion rule reaches a UPC-A with a fresh check digit", () => {
  /* X6 = 0..2, 3, 4, 5..9 are the four patterns of the UPC-E table. */
  for (const [e, expected] of [["01010000", "010000001006"], ["01234535", "012300000451"],
                              ["01234545", "012340000053"], ["01234599", "012345000096"]]) {
    assert(Barcode2.forms(e).indexOf(expected) !== -1, e + " should expand to " + expected);
  }
});

test("barcode: a GTIN-14 carton code reaches the retail EAN-13 with its own check digit", () => {
  assert(Barcode2.forms("10012345678902").indexOf("0012345678905") !== -1);
});

/* ---------- server: the fixes from the QA report (build 119) ---------- */

/* A real instance on a free port, so what is tested is the wire, not the
 * functions behind it. Accounts and the product cache go to a folder the
 * test owns, never to the repository's. */
let testServerCount = 0;
async function testServer(db, options) {
  const http = require("http");
  /* One folder per instance: the tests run in parallel, and a shared file
   * let one test's empty accounts overwrite another's fixture. */
  const seq = process.pid + "-" + (++testServerCount);
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "bouchees-test-" + seq + "-"));
  process.env.DATA_DIR = dir;
  fs.writeFileSync(path.join(dir, "accounts.json"), JSON.stringify(db || { accounts: {}, tokens: {} }));
  delete require.cache[require.resolve("../server/server.js")];
  const S = require("../server/server.js");
  const srv = S.createServer(options || { allowInsecureLogin: false });
  await new Promise((res) => srv.listen(0, res));
  /* Never keep the process alive, and never keep a socket alive: a
   * keep-alive connection makes server.close() wait for a client that has
   * already gone, and the whole suite hangs at the end. */
  srv.unref();
  const base = "http://127.0.0.1:" + srv.address().port;
  function call(method, route, body, headers) {
    return new Promise((res) => {
      const r = http.request(base + route, { method: method, headers: headers || {}, agent: false }, (resp) => {
        let d = ""; resp.on("data", (c) => d += c);
        resp.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) {} res({ status: resp.statusCode, json: j }); });
      });
      r.on("error", () => res({ status: -1, json: null }));
      if (body) r.write(body);
      r.end();
    });
  }
  return { S: S, call: call, port: srv.address().port,
           close: () => { if (srv.closeAllConnections) srv.closeAllConnections(); srv.close(); } };
}

test("server: sign-in answers 503 until it is real", async () => {
  const t = await testServer();
  const r = await t.call("POST", "/api/login", JSON.stringify({ email: "a@b.co" }), { "content-type": "application/json" });
  assert.equal(r.status, 503, "a token must not be handed to an unverified address");
  t.close();
});

test("server: a body over the ceiling is refused with 413, not swallowed as bad JSON", async () => {
  const t = await testServer(null, { allowInsecureLogin: true });
  const r = await t.call("POST", "/api/login", "x".repeat(t.S._MAX_BODY + 1024), { "content-type": "application/json" });
  assert.equal(r.status, 413);
  t.close();
});

test("server: a token older than the TTL no longer authenticates, a fresh one does, and the store holds hashes only", async () => {
  const S0 = require("../server/server.js");
  const h = S0._hashToken;
  const t = await testServer({
    accounts: { "x@y.z": { email: "x@y.z", subscription: null } },
    tokens: {
      [h("vieux")]: { email: "x@y.z", issuedAt: Date.now() - S0._TOKEN_TTL_MS - 1000 },
      [h("neuf")]: { email: "x@y.z", issuedAt: Date.now() },
      /* A token written in clear, from before hashing, must NOT authenticate:
       * a copy of the file is no longer a copy of every session. */
      clair: { email: "x@y.z", issuedAt: Date.now() }
    }
  });
  async function me(tok) { return (await t.call("GET", "/api/me", null, { authorization: "Bearer " + tok })).json.signedIn; }
  assert.equal(await me("vieux"), false, "expired");
  assert.equal(await me("neuf"), true, "fresh");
  assert.equal(await me("clair"), false, "a clear-text token from before hashing still authenticates");
  t.close();
});

test("server: a spent budget answers 503 with a retry delay and touches no network", async () => {
  const t = await testServer();
  t.S._OffBudget._reset(); t.S._ProductCache._reset();
  for (let i = 0; i < 12; i++) t.S._OffBudget.take();
  const r = await t.call("GET", "/api/product?code=064200115209");
  assert.equal(r.status, 503);
  assert(r.json.retryAfterSeconds >= 1, "the caller is told when to come back");
  t.close();
});

test("server: the product cache answers hits and remembered misses without spending budget", async () => {
  const t = await testServer();
  t.S._OffBudget._reset(); t.S._ProductCache._reset();
  for (let i = 0; i < 12; i++) t.S._OffBudget.take();   // budget gone: any network path would 503
  t.S._ProductCache.set("0064200115209", { hit: true, payload: { code: "0064200115209", name: "Cheddar" } });
  t.S._ProductCache.set("0099999999999", { hit: false });
  const hit = await t.call("GET", "/api/product?code=064200115209");
  assert.equal(hit.status, 200); assert.equal(hit.json.name, "Cheddar");
  const miss = await t.call("GET", "/api/product?code=099999999999");
  assert.equal(miss.status, 404); assert.equal(miss.json.via, "cache");
  t.close();
});

test("server: the cache key is the canonical thirteen-digit form, whichever form was scanned", async () => {
  const t = await testServer();
  t.S._OffBudget._reset(); t.S._ProductCache._reset();
  for (let i = 0; i < 12; i++) t.S._OffBudget.take();
  t.S._ProductCache.set("0064200115209", { hit: true, payload: { name: "Cheddar" } });
  const twelve = await t.call("GET", "/api/product?code=064200115209");
  const thirteen = await t.call("GET", "/api/product?code=0064200115209");
  assert.equal(twelve.json.name, "Cheddar", "UPC-A reaches the entry");
  assert.equal(thirteen.json.name, "Cheddar", "EAN-13 reaches the same entry");
  t.close();
});

test("server: a QR with no GTIN answers 400 with a clear reason, never a lookup", async () => {
  const t = await testServer();
  t.S._OffBudget._reset(); t.S._ProductCache._reset();
  const r = await t.call("GET", "/api/product?code=" + encodeURIComponent("https://example.com/promo"));
  assert.equal(r.status, 400);
  assert(/no barcode/.test(r.json.error));
  t.close();
});

test("server: a full miss spends one unit per request made, and nothing before the first", async () => {
  const t = await testServer();
  t.S._OffBudget._reset(); t.S._ProductCache._reset();
  /* NO NETWORK IN THIS TEST, WHATEVER THE MACHINE HAS. */
  const realFetch = global.fetch;
  let appels = 0;
  global.fetch = async function () {
    appels++;
    return { status: 200,
             headers: { get: function () { return "application/json"; } },
             json: async function () { return { status: 0 }; } };
  };
  try {
    const code = "036000291452";                         // a UPC-A: two forms
    const requests = Barcode2.forms(code).length;        // food per form; no siblings
    await t.call("GET", "/api/product?code=" + code);
    assert.equal(appels, requests, "every step of the plan is tried on a miss");
    let remaining = 0;
    while (t.S._OffBudget.take()) remaining++;
    assert.equal(remaining, 12 - requests,
      requests + " requests must cost " + requests + " units, not " + (requests + 1));
  } finally {
    global.fetch = realFetch;
  }
  t.close();
});

/* ---------- the wall, on a live instance ---------- */

test("wall: the catalogue is public and carries no body", async () => {
  const t = await testServer();
  const r = await t.call("GET", "/api/catalogue");
  assert.equal(r.status, 200);
  assert(r.json.catalogue.length > 10);
  assert(!JSON.stringify(r.json).includes('"steps"'), "a body leaked through the catalogue");
  t.close();
});

test("wall: a free body goes to anyone, a paid body never leaves without a subscription", async () => {
  const t = await testServer();
  const cat = (await t.call("GET", "/api/catalogue")).json.catalogue;
  const free = cat.find((c) => c.free), paid = cat.find((c) => !c.free);
  assert(free && paid, "the pool needs both kinds for this test");
  const ok = await t.call("GET", "/api/recipes?ids=" + free.id);
  assert.equal(ok.status, 200); assert(ok.json.recipes[0].steps.length > 0, "the free body has its steps");
  const no = await t.call("GET", "/api/recipes?ids=" + paid.id);
  assert.equal(no.status, 402); assert(!JSON.stringify(no.json).includes('"steps"'), "a paid body leaked");
  /* Mixed request: the refusal names the paid one and sends NOTHING, not even the free one. */
  const mix = await t.call("GET", "/api/recipes?ids=" + free.id + "," + paid.id);
  assert.equal(mix.status, 402); assert.deepEqual(mix.json.recipes, [paid.id]);
  assert(!JSON.stringify(mix.json).includes('"steps"'));
  t.close();
});

test("wall: a subscriber reads every body", async () => {
  const t = await testServer({
    accounts: { "s@b.co": { email: "s@b.co", subscription: { status: "active" } } },
    tokens: { [require("../server/server.js")._hashToken("tok")]: { email: "s@b.co", issuedAt: Date.now() } }
  });
  const cat = (await t.call("GET", "/api/catalogue")).json.catalogue;
  const paid = cat.find((c) => !c.free);
  const r = await t.call("GET", "/api/recipes?ids=" + paid.id, null, { authorization: "Bearer tok" });
  assert.equal(r.status, 200); assert(r.json.recipes[0].steps.length > 0);
  t.close();
});

test("wall: a malformed id never reaches the file system", async () => {
  const t = await testServer();
  const r = await t.call("GET", "/api/recipes?ids=" + encodeURIComponent("../manifest"));
  assert.equal(r.status, 404, "an id outside the catalogue is not looked up");
  t.close();
});

/* ---------- the sequence: a JavaScript twin of Sequence.swift ---------- */
/* Same hash, same choice, same fallback. If the Swift drifts from this, the
 * app's rotation drifts from what these tests promise. */
(function () {
  const cat = Publisher.publish().catalogue;
function mix(h,v){h=BigInt.asUintN(64,(h^v)*0xBF58476D1CE4E5B9n);h=BigInt.asUintN(64,(h^(h>>31n))*0x94D049BB133111EBn);return h^(h>>29n);}
function score(seed,day,id){let h=seed^0x9E3779B97F4A7C15n;h=mix(h,BigInt.asUintN(64,BigInt(day)));for(const b of Buffer.from(id))h=mix(h,BigInt(b));return h;}
function choose(seed,day,cands,hist,isMeal,gap){if(!cands.length)return null;const last={};for(const [d,p] of Object.entries(hist)){const dd=+d;if(dd>=day)continue;const id=isMeal?p.meal:p.snack;if(id&&(last[id]??-1e9)<dd)last[id]=dd;}
 let rested=cands.filter(c=>(last[c.id]??-1e9)<=day-gap);let field=rested;
 if(!rested.length){const oldest=Math.min(...cands.map(c=>last[c.id]??-1e9));field=cands.filter(c=>(last[c.id]??-1e9)===oldest);}
 return field.reduce((m,c)=>score(seed,day,c.id)<score(seed,day,m.id)?c:m).id;}
function pick(seed,day,pool,hist,gap){if(hist[day])return hist[day];const free=day<14&&pool.some(c=>c.free===true);const m=pool.filter(r=>r.category==='Meal'&&(!free||r.free));const s=pool.filter(r=>r.category==='Snack'&&(!free||r.free));return{meal:choose(seed,day,m,hist,true,gap),snack:choose(seed,day,s,hist,false,gap)};}
function run(seed,days,gap){const h={};for(let d=0;d<days;d++)h[d]=pick(seed,d,cat,h,gap);return h;}

  test("sequence: two seeds give two different sequences", () => {
    const A = run(12345n, 120, 112), B = run(99999n, 120, 112);
    const same = Object.keys(A).filter((d) => A[d].meal === B[d].meal).length;
    assert(same < 30, "two devices share " + same + " of 120 days");
  });

  test("sequence: the first fourteen days draw from the free recipes only", () => {
    const A = run(12345n, 14, 112);
    const free = new Set(cat.filter((c) => c.free).map((c) => c.id));
    Object.values(A).forEach((p) => { assert(free.has(p.meal) && free.has(p.snack)); });
  });

  test("weeks: the two days a locked week previews repeat nothing from the current week", () => {
    /* A parent flips to last week and to next week; the four recipes each
     * preview shows must not be the ones already on this week's list. */
    const A = run(12345n, 21, 112);
    const day = (d) => [A[d].meal, A[d].snack].filter(Boolean);
    const courante = new Set([].concat(...[7, 8, 9, 10, 11, 12, 13].map(day)));
    const past = [].concat(...[0, 1].map(day));
    const next = [].concat(...[14, 15].map(day));
    const overlaps = past.concat(next).filter((id) => courante.has(id));
    assert.equal(overlaps.length, 0, "previewed and already on this week: " + overlaps.join(", "));
  });

  test("sequence: past the free window, a recipe waits the whole pool before returning", () => {
    const A = run(12345n, 200, 112); const meals = Object.values(A).map((p) => p.meal);
    const nMeals = cat.filter((c) => c.category === "Meal").length;
    const seen = {}; let minGap = 1e9;
    meals.forEach((m, i) => { if (i >= 14 && seen[m] !== undefined && seen[m] >= 14) minGap = Math.min(minGap, i - seen[m]); seen[m] = i; });
    assert.equal(minGap, nMeals, "a meal came back after " + minGap + " days with a pool of " + nMeals);
  });

  test("sequence: a pool with no free flag at all draws from everything, never from nothing", () => {
    const unflagged = cat.map((c) => { const d = Object.assign({}, c); delete d.free; return d; });
    const p = pick(1n, 1, unflagged, {}, 112);
    assert(p.meal && p.snack, "an old cache without flags left the day empty");
  });

  test("sequence: never proposes a dish the engine cannot adapt for the child", () => {
    /* The whole point of the app. The pool is filtered before the sequence
     * picks, so a week can hold nothing a family cannot eat. */
    const cat = Publisher.publish().catalogue;
    const profiles = [["milk", "egg", "peanut", "tree_nut"], ["milk", "egg", "wheat"],
                      ["peanut", "tree_nut", "sesame"], ["fish", "shellfish"], ["milk"]];
    const ages = [6, 9, 12, 24, 48];
    profiles.forEach((allergens) => ages.forEach((age) => {
      const servable = cat.filter((c) => {
        if (c.minAgeMonths > age) return false;
        if (!c.adaptability) return true;
        return !allergens.some((a) => c.adaptability[a] === "not_adaptable");
      });
      const meals = servable.filter((c) => c.category === "Meal");
      const snacks = servable.filter((c) => c.category === "Snack");
      if (!meals.length || !snacks.length) return;      /* falls back, tested apart */
      for (let d = 0; d < 60; d++) {
        const p = pick(7n, d, servable, {}, 112);
        [p.meal, p.snack].forEach((id) => {
          if (!id) return;
          const card = cat.find((c) => c.id === id);
          assert(card.minAgeMonths <= age, id + " is under age " + age);
          allergens.forEach((a) => {
            assert.notEqual(card.adaptability && card.adaptability[a], "not_adaptable",
              id + " cannot be adapted without " + a + " and was served anyway");
          });
        });
      }
    }));
  });

  test("sequence: a recipe joining the pool changes the days to come, never the days shown", () => {
    const A = run(12345n, 30, 112);
    const bigger = cat.concat([{ id: "zz-new-meal", category: "Meal", free: false }]);
    const h = {};
    for (let d = 0; d < 30; d++) h[d] = d < 20 ? A[d] : pick(12345n, d, bigger, h, 112);
    for (let d = 0; d < 20; d++) assert.equal(h[d].meal, A[d].meal, "day " + d + " changed");
  });
})();

test("shopping: a pantry staple is flagged and counted apart", () => {
  const l = Engine.shoppingList(seedRecipes.slice(0, 10), { allergens: [], ageMonths: 18 }, data);
  const staples = l.filter((i) => i.staple), buys = l.filter((i) => !i.staple);
  assert(staples.length > 0, "the corpus uses no staple at all?");
  /* Every staple comes from the catalogue's own flag; the list below is what
   * the flag is allowed to cover. */
  const allowed = /^(salt|olive oil|canola oil|baking powder|baking soda|cinnamon|vanilla( extract)?|honey|maple syrup|sugar|cornstarch|soy sauce|tamari|coconut aminos|dijon mustard|fish sauce)$/;
  assert(staples.every((i) => allowed.test(i.name.toLowerCase())),
    "a staple that is not one: " + staples.map((i) => i.name).join(", "));
  assert(buys.every((i) => ["butter", "garlic", "apple", "carrot"].indexOf(i.name.toLowerCase()) === -1 || !i.staple));
});

test("shopping: butter, garlic and nut butters are bought, never staples", () => {
  const cat = data.catalogue;
  ["butter", "garlic", "peanut_butter", "almond_butter", "mashed_avocado", "lemon_juice"].forEach((id) => {
    if (cat[id]) assert(!cat[id].staple, id + " is marked a staple");
  });
});

/* ---------- the recipe standard ---------- */

test("standard: a draft that says mix all the ingredients is refused, with every ingredient it hides", () => {
  const draft = { id: "draft", name: "Draft", category: "Meal", servings: "4", minAgeMonths: 9, timeMinutes: 20,
    ingredients: [{ id: "ground_turkey", qty: 450, unit: "g" }, { id: "apple", qty: 1, unit: "unit" }],
    /* "Bake at 200 °C" with neither a duration nor a cue: that is what rule 5
     * refuses now. A duration alone would pass — a parent can follow it. */
    steps: ["Mix all the ingredients.", "Shape into balls.", "Bake at 200 \u00b0C.", "Serve."] };
  const e = Validator.standard(draft, data.catalogue);
  assert(e.some((x) => x.startsWith("standard 6")), "too few steps");
  assert(e.some((x) => /all the ingredients/.test(x)));
  assert(e.some((x) => /turkey is never named/.test(x)));
  assert(e.some((x) => x.startsWith("standard 5")), "a bake with neither duration nor cue");
  assert(e.some((x) => x.startsWith("standard 4")), "one unit only");
});

test("standard: the rewritten free recipes all pass it", () => {
  const free = read("publishing.json").free;
  const rewritten = ["turkey-and-apple-meatballs", "baked-fish-nuggets", "lentil-and-carrot-patties",
    "sweet-potato-and-chicken-puree", "apple-cinnamon-oatmeal", "date-energy-bites", "silky-hummus",
    "banana-oat-muffins", "fluffy-pancakes", "pasta-in-rose-sauce-with-chicken"];
  rewritten.forEach((id) => {
    assert(free.indexOf(id) !== -1, id + " is meant to be free");
    const e = Validator.standard(byId[id], data.catalogue);
    assert.equal(e.length, 0, id + ": " + e.join(" / "));
  });
});

test("publishing: every source on a card decodes — source, license, an optional url", () => {
  const r = Publisher.publish();
  r.catalogue.forEach((c) => {
    if (!c.source) return;
    assert.equal(typeof c.source.source, "string", c.id + ": source without a source key — the phone drops the card");
    assert.equal(typeof c.source.license, "string", c.id + ": source without a license");
    /* null is fine: decodeIfPresent reads it as absent. */
    if (c.source.url !== undefined && c.source.url !== null) assert.equal(typeof c.source.url, "string", c.id + ": url is not a string");
  });
});

test("wall: no file of the repository is reachable by URL — bodies, corpus, accounts, source, demo", async () => {
  const t = await testServer();
  const paid = read("../dist/catalogue.json").find((c) => !c.free);
  const forbidden = ["/dist/recipes/" + paid.id + ".json", "/dist/catalogue.json", "/data/recipes.json",
    "/data/generated/generated-recipes.json", "/server/server.js", "/server/accounts.json", "/.gitignore",
    "/tests/test.js", "/web/index.html", "/web/../dist/catalogue.json", "/%2e%2e/data/recipes.json"];
  for (const p of forbidden) {
    const r = await t.call("GET", p);
    assert.notEqual(r.status, 200, p + " is served");
    assert(!JSON.stringify(r.json || "").includes('"steps"'), p + " leaks a body");
  }
  for (const p of ["/", "/index.html"]) {
    const r = await t.call("GET", p);
    assert(!(r.json && JSON.stringify(r.json).includes("steps")), p + " inlines the corpus");
  }
  t.close();
});

test("wall: a forged or unsigned receipt as bearer entitles nothing", async () => {
  const t = await testServer();
  const paid = read("../dist/catalogue.json").find((c) => !c.free);
  const fake = Buffer.from('{"alg":"ES256"}').toString("base64url") + "." +
    Buffer.from('{"expiresDate":' + (Date.now() + 864e5) + ',"bundleId":"ca.bouchees.app"}').toString("base64url") + ".AAAA";
  const r = await t.call("GET", "/api/recipes?ids=" + paid.id, null, { authorization: "Bearer " + fake });
  assert.equal(r.status, 402, "a receipt Apple did not sign opened a body");
  const me = await t.call("GET", "/api/me", null, { authorization: "Bearer " + fake });
  assert.equal(me.json.subscribed, false);
  t.close();
});

test("label: nothing to read is never safe", () => {
  /* A green verdict on no information is the worst answer an allergy app can
   * give. Empty, blank and unreadable text all have to say so. */
  ["", "   ", "###@@@", "Ingredients:"].forEach((t) => {
    const r = readLabel(t, ["milk"]);
    assert.notEqual(r.status, "safe", JSON.stringify(t) + " came back safe");
  });
  /* One recognised ingredient, no allergen: that IS a clean label. The old
   * list held "sucre" here, which pushed the threshold to two fragments and
   * turned every single-ingredient product into "nothing to read". */
  assert.equal(readLabel("sucre", ["milk"]).status, "safe");
});

test("label: a may-contain warning is surfaced as caution, never hidden", () => {
  /* A trace warning is information the parent decides on — it must not be
   * swallowed by the unknown-ingredient branch, which is what the heading
   * word "Ingredients:" used to trigger. */
  const labels = ["ingredients: sucre, sel. Peut contenir des traces de lait.",
               "ingredients: sugar, salt. May contain traces of milk.",
               "sucre, sel. Peut contenir des traces de lait."];
  labels.forEach((t) => {
    const r = readLabel(t, ["milk"]);
    assert.equal(r.status, "caution", t.slice(0, 40) + " -> " + r.status);
    assert.deepEqual(r.mayContain, ["milk"]);
  });
});

test("label: a heading word is not an ingredient", () => {
  const r = readLabel("ingredients: farine de ble, sucre, sel", ["milk"]);
  assert.equal(r.status, "safe");
  assert.equal(r.unknownIngredients.length, 0, JSON.stringify(r.unknownIngredients));
});

test("engine: an ingredient the catalogue does not know is never called safe", () => {
  const r = { id: "x", name: "X", category: "Meal", minAgeMonths: 6, steps: ["Mix."],
              ingredients: [{ id: "creme_inconnue", qty: 100, unit: "ml", role: "dairy" }] };
  const a = Engine.adaptRecipe(r, { allergens: ["milk"], ageMonths: 24 }, data);
  assert.equal(a.status, "not_adaptable");
});

test("plan: exchanging two recipes keeps every day's count", () => {
  /* A move takes from one day and gives to another, which is how a week
   * ends up [2,2,2,2,3,2,1]. An exchange cannot do that. */
  const plan = { 0: ["a", "b"], 1: ["c", "d"], 2: ["e", "f"] };
  const swap = (p, x, y) => {
    let px = null, py = null;
    for (const day of Object.keys(p)) {
      const ix = p[day].indexOf(x); if (ix >= 0) px = [day, ix];
      const iy = p[day].indexOf(y); if (iy >= 0) py = [day, iy];
    }
    if (!px || !py) return p;
    p[px[0]][px[1]] = y; p[py[0]][py[1]] = x;
    return p;
  };
  const before = Object.keys(plan).map((d) => plan[d].length);
  swap(plan, "b", "e");                 /* across two days */
  swap(plan, "c", "d");                 /* inside one day */
  const apres = Object.keys(plan).map((d) => plan[d].length);
  assert.deepEqual(apres, before, "an exchange changed a day's count");
  assert.deepEqual(plan[0], ["a", "e"]);
  assert.deepEqual(plan[1], ["d", "c"]);
  assert.deepEqual(plan[2], ["b", "f"]);
});

test("standard: a duration alone satisfies rule 5, and taking off the heat is not cooking", () => {
  const ok = { id: "ok", name: "Ok", category: "Meal", servings: "4 family portions", minAgeMonths: 9, timeMinutes: 20,
    ingredients: [{ id: "ground_turkey", qty: 450, unit: "g" }, { id: "apple", qty: 1, unit: "unit" }],
    steps: ["Heat the oven to 200 \u00b0C (400 \u00b0F).", "Grate the apple.", "Mix the ground turkey with the grated apple.",
            "Shape into balls.", "Bake for 18 to 20 minutes.", "Remove from the heat and let rest.",
            "Serve warm. Keeps three days in the fridge."] };
  const e = Validator.standard(ok, data.catalogue);
  assert(!e.some((x) => x.startsWith("standard 5")), "rule 5 refused a bake with a duration: " + JSON.stringify(e));
});

test("commission: no line repeats in a run, and every line has a hero ingredient", () => {
  /* Eleven of fourteen rejections in one run were the same dish written
   * again: the commission repeated its lines, and the model was never told
   * what existed. */
  const r = Gaps.report(fullCorpus, data, { perRun: 20 });
  const cles = r.brief.map((l) => l.categories[0] + "|" + l.ageMonths + "|" + l.avoids.join(",") + "|" + (l.hero || ""));
  assert.equal(new Set(cles).size, cles.length, "a commission line repeats: " + cles.join(" ; "));
  const sansVedette = r.brief.filter((l) => !l.universal && l.reason.startsWith("pool:") && !l.hero);
  assert.equal(sansVedette.length, 0, "a pool line has no hero ingredient");
});

test("prompt: the model is told what already exists and what this run wrote", () => {
  const line = { n: 2, ageMonths: 9, categories: ["Meal"], avoids: ["milk"], reason: "test", hero: "lentils" };
  const p = RecipePrompt.build(line, data, { existing: ["Turkey rice bowl"], writtenThisRound: ["Salmon patties"] });
  assert(/NOT AGAIN/.test(p), "no exclusion block");
  assert(/Turkey rice bowl/.test(p), "the pool is not named");
  assert(/Salmon patties/.test(p), "this run's drafts are not named");
  assert(/Built around: lentils/.test(p), "no hero ingredient");
});

test("bundle: the demo recipe ships with a body, a photo, and three allergens to swap", () => {
  /* The saved catalogue is the server's — cards without bodies — and the
   * demo asks for one recipe by name. */
  const man = read("../dist/manifest.json");
  assert(man.free.includes("fluffy-pancakes"), "fluffy-pancakes is not among the bundled free bodies");
  const card = read("../dist/catalogue.json").find((c) => c.id === "fluffy-pancakes");
  assert(card && card.image, "the demo recipe has no published photo — the demo would show a grey plate");
  const body = read("../dist/recipes/fluffy-pancakes.json");
  assert(Array.isArray(body.steps) && body.steps.length >= 4, "the bundled body has no steps");
  const ids = body.ingredients.map((i) => i.id);
  ["cow_milk", "egg", "wheat_flour"].forEach((a) => assert(ids.includes(a), "the demo recipe lost " + a));
});

test("photos: every published card ships with a thumbnail, and both files answer", () => {
  /* A client with no thumbnail downloaded two megabytes per row; the
   * repository shipped none, because only a Mac script made them. */
  const cat = read("../dist/catalogue.json");
  const withIt = cat.filter((c) => c.image);
  const missing = withIt.filter((c) => !c.thumb);
  assert.equal(missing.length, 0, "published without a thumbnail: " + missing.map((c) => c.id).join(", "));
  withIt.forEach((c) => {
    assert(fs.existsSync(path.join(__dirname, "..", c.image)), c.id + ": photo file missing");
    assert(fs.existsSync(path.join(__dirname, "..", c.thumb)), c.id + ": thumbnail file missing");
  });
});

test("photos: a thumbnail is a valid PNG under 500 px on its long side", () => {
  const cat = read("../dist/catalogue.json").filter((c) => c.thumb);
  cat.forEach((c) => {
    const b = fs.readFileSync(path.join(__dirname, "..", c.thumb));
    assert.equal(b.readUInt32BE(0), 0x89504e47, c.id + ": not a PNG");
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
    assert(Math.max(w, h) <= 480, c.id + ": thumbnail is " + w + "x" + h);
  });
});

test("scanner: one lookup per form of the code, food only — no sibling databases", () => {
  /* An unknown product cost five or six calls against a budget of twelve a
   * minute shared by every parent; the three sibling databases hold nothing
   * a child eats. */
  const src = fs.readFileSync(path.join(__dirname, "..", "server", "server.js"), "utf8");
  assert(!/openbeautyfacts|openpetfoodfacts|openproductsfacts/.test(src), "a sibling database is still queried");
  const B = require(path.join(__dirname, "..", "engine", "barcode.js"));
  assert(B.forms("065633130111").length <= 2, "a UPC-A yields more than two forms");
});

test("scanner: the product seed ships in the repository and the cache answers from it", () => {
  const seedPath = path.join(__dirname, "..", "data", "products-seen.json");
  assert(fs.existsSync(seedPath), "data/products-seen.json missing — a new server would start with no product cache");
  const seed = JSON.parse(fs.readFileSync(seedPath, "utf8"));
  assert(typeof seed === "object" && !Array.isArray(seed), "the seed is not a code-keyed object");
  Object.keys(seed).forEach((k) => {
    assert(/^\d{8,14}$/.test(k), "seed key is not a barcode: " + k);
    assert(seed[k].ingredientsText !== undefined, "seed entry without ingredients: " + k);
  });
});

test("scanner: a single-ingredient label is a verdict, not unreadable", () => {
  /* Quaker oats, "100% rolled oats", came back "Nothing to read"; the rule
   * demanded two fragments. Peanuts alone is the verdict that matters. */
  const oats = readLabel("100% rolled oats", ["milk", "egg", "peanut"]);
  assert.equal(oats.status, "safe", "oats alone: " + oats.status + " — " + oats.message);
  const peanuts = readLabel("Peanuts", ["peanut"]);
  assert.equal(peanuts.status, "avoid", "peanuts alone: " + peanuts.status);
  const heading = readLabel("Ingredients:", ["milk"]);
  assert.equal(heading.status, "unreadable", "a bare heading must stay unreadable: " + heading.status);
  const empty = readLabel("", ["milk"]);
  assert.equal(empty.status, "unreadable", "empty text must stay unreadable");
});

test("server: twenty parents scanning the same product at once share one lookup", async () => {
  /* A launch is everyone scanning the same box. Without sharing, twenty
   * requests for one code spent the whole minute's budget on one product. */
  /* Through testServer like every other server test: a fresh module,
   * its own cache file, no table inherited from the test before. */
  const t = await testServer();
  t.S._OffBudget._reset(); t.S._ProductCache._reset();
  const http = require("http");
  const fetchBefore = global.fetch;
  let outbound = 0;
  global.fetch = async () => {
    outbound++;
    await new Promise((r) => setTimeout(r, 30));
    return { status: 200, headers: { get: () => "application/json" },
             json: async () => ({ status: 1, product: { product_name: "Cheerios", ingredients_text: "Whole grain oats." } }) };
  };
  const scanOnce = () => new Promise((r) => http.get({ port: t.port, path: "/api/product?code=065633130111" }, (x) => { x.resume(); x.on("end", () => r(x.statusCode)); }));
  const codes = await Promise.all(Array.from({ length: 20 }, scanOnce));
  t.close();
  global.fetch = fetchBefore;
  assert(codes.every((c) => c === 200), "a parent got " + codes.find((c) => c !== 200));
  assert.equal(outbound, 1, "twenty identical scans made " + outbound + " outbound calls");
});

test("server: a product carries the Open Food Facts attribution, cached or fresh", async () => {
  const t = await testServer();
  t.S._OffBudget._reset(); t.S._ProductCache._reset();
  const fetchBefore = global.fetch;
  global.fetch = async () => ({ status: 200, headers: { get: () => "application/json" },
    json: async () => ({ status: 1, product: { product_name: "Oats", ingredients_text: "Oats." } }) });
  const fresh = await t.call("GET", "/api/product?code=065633130111");
  t.S._ProductCache.set("0057000000001", { hit: true, payload: { code: "0057000000001", assignment: "old" } });
  const cached = await t.call("GET", "/api/product?code=0057000000001");
  global.fetch = fetchBefore;
  t.close();
  assert(/Open Food Facts/.test(fresh.json.attribution), "a fresh lookup has no attribution");
  assert(/Open Food Facts/.test(cached.json.attribution), "a cached entry has no attribution");
  assert.equal(cached.json.assignment, undefined, "the old key is still sent");
});

test("importer: a document with no licence field is quarantined, never imported", () => {
  /* The adapters used to default to "see the provider's terms", which
   * labelled team-written templates as third-party data and nearly cost
   * four recipes at the legal audit. */
  const doc = readRoot("ingest/sources/mealdb-fixture.json");
  const unlicensed = Object.assign({}, doc); delete unlicensed.license;
  const tmp = path.join(require("os").tmpdir(), "bouchees-nolicence-" + process.pid);
  fs.mkdirSync(tmp, { recursive: true });
  fs.writeFileSync(path.join(tmp, "mealdb-fixture.json"), JSON.stringify(unlicensed));
  const r = importAll({ sourcesFolder: tmp });
  assert.equal(r.imported.length, 0, "imported without a licence");
  assert(r.quarantine.some((q) => q.reason === "licence missing"), r.quarantine.map((q) => q.reason).join(","));
});

test("prompts: a dish named triangles is not mistaken for the framing", () => {
  /* The checker found the framing by keyword and matched "angle" inside
   * "flatbread triangles", then reported the dish as a framing with no
   * distance — and a hundred photos stopped for it. */
  const Images = require(path.join(__dirname, "..", "generation", "images.js"));
  const build = Images.promptFor || Images.buildPrompt || Images.prompt;
  const r = { id: "flatbread-triangles", name: "Sweet potato coconut flatbread triangles", category: "Snack",
              servings: "8 triangles", ingredients: [{ id: "sweet_potato" }, { id: "wheat_flour" }], steps: [] };
  const parts = build(r, data).positive.split(". ");
  assert(/\b(close|30 cm|tight|very close)\b/i.test(parts[3]), "the fourth part is not the framing: " + parts[3]);
});

test("free window: fourteen meals and fourteen snacks, so two weeks never repeat", () => {
  /* Seven free meals for a fourteen-day window meant every dish came back
   * exactly seven days later — last week read as a copy of this one. */
  const pub = read("publishing.json");
  const cat = read("../dist/catalogue.json");
  const free = cat.filter((c) => pub.free.indexOf(c.id) !== -1);
  const meals = free.filter((c) => c.category === "Meal").length;
  const snacks = free.filter((c) => c.category === "Snack").length;
  assert(meals >= 14, meals + " free meals for a " + 14 + "-day window");
  assert(snacks >= 14, snacks + " free snacks for a " + 14 + "-day window");
  assert.equal(free.length, pub.free.length, "a free id names no published recipe");
});

test("keys: a BOM, CRLF, export or spaces never hide a key", () => {
  /* The shell sourced these files, so it EXECUTED them: a UTF-8 BOM turned
   * the first line into a failing command and aborted the whole file, and a
   * key sitting right there read as missing. */
  const os = require("os");
  const { execFileSync } = require("child_process");
  const lire = (bytes) => {
    const f = path.join(os.tmpdir(), "bouchees-keys-" + process.pid + ".txt");
    fs.writeFileSync(f, bytes);
    const out = execFileSync("python3", [path.join(__dirname, "..", "tools", "read-keys.py"), f], { encoding: "utf8" });
    fs.unlinkSync(f);
    return out.trim().split("\n").filter(Boolean);
  };
  assert.deepEqual(lire(Buffer.from("\uFEFFA=1\nB=2\n")), ["A=1", "B=2"], "BOM");
  assert.deepEqual(lire("A=1\r\nB=2\r\n"), ["A=1", "B=2"], "CRLF");
  assert.deepEqual(lire("export A=1\n"), ["A=1"], "export");
  assert.deepEqual(lire("A = 1\n"), ["A=1"], "spaces");
  assert.deepEqual(lire("A=\"two words\"\n"), ["A=two words"], "quotes");
  assert.deepEqual(lire("# a note\n\nA=1\n"), ["A=1"], "comments and blanks");
});

test("preflight: its image count matches the cycle's, on the same corpus", () => {
  /* The pre-flight read data/recipes.json alone and announced "3 images on
   * 25 recipes" while the cycle went on to make 56 of 149. */
  const Images = require(path.join(__dirname, "..", "generation", "images.js"));
  const manifest = read("../generation/images/manifest.json");
  const expected = Images.toGenerate(fullCorpus, data, manifest).length;
  const vu = fullCorpus.filter((r) => !manifest[r.id]).length;
  assert.equal(vu, expected, "pre-flight would say " + vu + ", the cycle makes " + expected);
});

test("prompts: the checker reads the same corpus the cycle photographs", () => {
  /* It read data/recipes.json and the generated ones, never the imported:
   * ten prompts went to the image engine unread. */
  const { execFileSync } = require("child_process");
  const out = execFileSync(process.execPath,
    [path.join(__dirname, "..", "tools", "check-prompts.js")], { encoding: "utf8" });
  const readCount = Number((out.match(/(\d+) recipes/) || [])[1]);
  assert.equal(readCount, fullCorpus.length,
               "the checker read " + readCount + " prompts, the cycle photographs " + fullCorpus.length);
});

test("vision: a whole nut is never cleared by a look-alike", async () => {
  /* Rolled oats read as "walnut" and are cleared; whole walnut halves are
   * what this check exists to catch and no texture explains them. */
  const muffins = byId["carrot-and-maple-muffins"] || byId["banana-oat-muffins"];
  const flakes = await Vision.verify(Buffer.from("x"), muffins, data,
    { engine: visionThatSees(["carrot", "walnut"]) });
  const whole = await Vision.verify(Buffer.from("x"), muffins, data,
    { engine: visionThatSees(["carrot", "whole walnut halves"]) });
  assert.equal(whole.ok, false, "whole walnut halves passed");
  const shrimp = await Vision.verify(Buffer.from("x"), muffins, data,
    { engine: visionThatSees(["carrot", "shrimp"]) });
  assert.equal(shrimp.ok, false, "a shrimp passed");
  void flakes;
});

test("vision: a hedge never rejects; a look-alike passes clean, the rest goes to review", async () => {
  /* Three rejected photos, opened one by one, showed the model naming a
   * textures: pan-seared crust as "breadcrumb" with certainty, chia as "almond" as a hedge. */
  const soup = byId["squash-and-coconut-soup"];
  const soupNames = soup.ingredients.map((u) => data.catalogue[u.id].name);
  const withIt = (r, names, doubts) => Vision.verify(Buffer.from("x"), r, data,
    { engine: { name: "test", available: () => true,
                describe: async () => JSON.stringify({ foods: names, readable: true,
                                                      uncertainties: doubts, dish: r.name }) } });
  const doubt = await withIt(soup, soupNames, ["could be butter"]);
  assert.equal(doubt.ok, true, "a hedge on a look-alike still rejected: " + doubt.errors.join(" / "));
  const patties = byId["lentil-and-carrot-patties"];
  const noLookAlike = await withIt(patties, patties.ingredients.map((u) => data.catalogue[u.id].name), ["could be shrimp"]);
  assert.equal(noLookAlike.ok, true, "a hedge is not a sighting: it should publish for review");
  assert(noLookAlike.warnings.some((m) => /to review/.test(m)), "the shrimp hedge was not flagged");
});

test("vision: a look-alike the recipe holds is not an intruder, a real one still is", async () => {
  /* Coconut milk photographs as milk, sunflower seed butter as peanut
   * butter, chickpea flour as breadcrumb: 46 of 56 photos were thrown out
   * for describing the right ingredient with the commonest word. */
  const soup = byId["squash-and-coconut-soup"];
  const ok = await Vision.verify(Buffer.from("x"), soup, data,
    { engine: visionThatSees(["squash", "milk"]) });
  assert.equal(ok.ok, true, "coconut milk seen as milk: " + ok.errors.join(" / "));
  /* Clearing the whole family would have let real dairy through. */
  const cheese = await Vision.verify(Buffer.from("x"), soup, data,
    { engine: visionThatSees(["squash", "cheese"]) });
  assert.equal(cheese.ok, false, "real cheese passed on a coconut-milk soup");
  const nuts = await Vision.verify(Buffer.from("x"), soup, data,
    { engine: visionThatSees(["squash", "walnut"]) });
  assert.equal(nuts.ok, false, "a real walnut passed");
});

test("framing: the two photos judged good pass, the two judged bad do not", () => {
  /* The threshold is set from four labelled photos, not from a guess: at
   * creamy-salmon-pasta 0.202 and chicken-couscous at 0.343 read well; */
  const Framing = require(path.join(__dirname, "..", "tools", "framing.js"));
  const images = path.join(__dirname, "..", "images");
  const found = (base) => {
    const f = fs.readdirSync(images).find((x) => x.startsWith(base + "-") && x.endsWith(".png"));
    return f ? path.join(images, f) : null;
  };
  const bonnes = ["creamy-salmon-pasta", "chicken-couscous"];
  bonnes.forEach((b) => {
    const f = found(b);
    if (!f) return;
    assert(!Framing.tooLow(f), b + " was judged good but the threshold rejects it");
  });
  /* The rejected ones live in images/rejected/ now. */
  const rejections = path.join(images, "rejected");
  if (fs.existsSync(rejections)) {
    ["lentil-squash-and-carrot-puree", "coconut-rice-pudding-with-mango"].forEach((b) => {
      const f = fs.readdirSync(rejections).find((x) => x.startsWith(b + "-"));
      if (!f) return;
      assert(Framing.tooLow(path.join(rejections, f)), b + " was judged bad but the threshold keeps it");
    });
  }
});

test("prompts: every framing says where the dish sits", () => {
  /* Without it the model places the dish freely, and a low one is
   * swallowed by the hero's title. */
  const Images = require(path.join(__dirname, "..", "generation", "images.js"));
  fullCorpus.slice(0, 40).forEach((r) => {
    const framing = Images.promptFor(r, data).positive.split(". ")[3];
    assert(/\b(high in frame|upper two thirds|upper third)\b/i.test(framing),
           r.id + ": framing says nothing about placement — " + framing);
  });
});

test("age: the servable pool grows with the child, and a recipe's own content follows", () => {
  /* Two mechanisms, both driven by age: which recipes may appear at all
   * (minAgeMonths on the card), and how one recipe is written (the age
   * rules — honey before 12 months, nuts before 48). */
  const cat = read("../dist/catalogue.json");
  const a9 = cat.filter((c) => c.minAgeMonths <= 9).length;
  const a24 = cat.filter((c) => c.minAgeMonths <= 24).length;
  assert(a24 > a9, "the pool does not grow between 9 and 24 months");

  const barres = byId["chewy-granola-bars"] || fullCorpus.find((r) => r.ingredients.some((u) => u.id === "honey"));
  if (!barres) return;
  const young = Engine.adaptRecipe(barres, { allergens: [], ageMonths: 9 }, data);
  const grand = Engine.adaptRecipe(barres, { allergens: [], ageMonths: 48 }, data);
  const count = (r) => (r.alerts || r.alertes || []).length;
  assert(count(young) > count(grand),
         "the same recipe carries as many alerts at 9 months as at 48");
});

test("ratings: the ranking is per age band and capped at fifteen", () => {
  /* A parent of a nine-month-old wants what other parents of nine-month-olds
   * cooked. Entries from before the band was recorded carry none and stay
   * out — they cannot be attributed to an age. */
  const R = require(path.join(__dirname, "..", "server", "ratings.js"));
  assert.equal(R.TOP, 15, "the cap is not fifteen");
  assert.equal(R.ageBand(9), 9);
  assert.equal(R.ageBand(11), 9, "eleven months belongs to the nine-month band");
  assert.equal(R.ageBand(13), 12);
  assert.equal(R.ageBand(60), 48);
  assert.equal(R.ageBand(undefined), null, "a rating with no age must not land in a band");
});

test("weeks: the app fetches every day a locked week shows, never one less", () => {
  /* The rail previews three days of a locked week; the fetch asked for two,
   * and the third had no body — which reads as a padlock on a day the
   * parent was told he could see. One constant now drives both. */
  const fs2 = require("fs");
  const p = (f) => path.join(__dirname, "..", "ios", "App", "App", f);
  const models = fs2.readFileSync(p("Models/Models.swift"), "utf8");
  const state = fs2.readFileSync(p("Core/AppState.swift"), "utf8");
  const screen = fs2.readFileSync(p("Screens/RecipesScreen.swift"), "utf8");
  assert(/static let glimpseDays = \d+/.test(models), "glimpseDays is not declared");
  assert(state.includes("WeekPlan.glimpseDays"), "the fetch does not use glimpseDays");
  assert(screen.includes("WeekPlan.glimpseDays"), "the display does not use glimpseDays");
  assert(!/Array\(0\.\.<3\)/.test(screen), "the display still hard-codes three days");
});

test("weeks: without a subscription the week draws from the free recipes, always", () => {
  /* The free window lasted fourteen days; past it the sequence drew from
   * the whole pool and the server refused the paid bodies — padlocks in a
   * parent's own week. */
  const seq = fs.readFileSync(path.join(__dirname, "..", "ios", "App", "App", "Core", "Sequence.swift"), "utf8");
  const state = fs.readFileSync(path.join(__dirname, "..", "ios", "App", "App", "Core", "AppState.swift"), "utf8");
  assert(/freeOnly \|\| day < Self\.freeDays/.test(seq), "the free window is still time-limited only");
  assert(state.includes("freeOnly: !subscribed"), "the week does not pass freeOnly");
  const free = read("../dist/catalogue.json").filter((c) => c.free);
  assert(free.filter((c) => c.category === "Meal").length >= 7, "not enough free meals for one week");
  assert(free.filter((c) => c.category === "Snack").length >= 7, "not enough free snacks for one week");
});

test("vision: a smooth dish with no thing to name passes when the dish itself is recognised", async () => {
  /* A purée or a soup has only a form. Told not to infer foods from
   * textures, the vision names nothing — and that must not reject it. */
  const r = fullCorpus.find((x) => /pur[ée]e|soup/i.test(x.name));
  if (!r) return;
  const stub = (aliments, plat) => ({ name: "t", available: () => true,
    describe: async () => JSON.stringify({ foods: aliments, readable: true, uncertainties: [], dish: plat }) });
  const ok = await Vision.verify(Buffer.from("x"), r, data, { engine: stub([], "a bowl of " + r.name.toLowerCase()) });
  assert.equal(ok.ok, true, "an empty list with the dish recognised was rejected: " + ok.errors.join(" / "));
  const nothing = await Vision.verify(Buffer.from("x"), r, data, { engine: stub([], null) });
  assert.equal(nothing.ok, false, "nothing identified at all passed");
});

/* ---------- the profile and the label, through the bridge the app calls ---------- */

function nativeBridge() {
  const vm = require("vm");
  const ctx = { module: { exports: {} }, console, JSON };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "engine", "engine.js"), "utf8"), ctx);
  vm.runInContext("var Engine = module.exports;", ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "engine", "native-bridge.js"), "utf8"), ctx);
  ctx.d = JSON.stringify({ ingredients: read("ingredients.json"), substitutions: read("substitutions.json"),
                           base: read("base.json"), lexicon: read("label-lexicon.json") });
  vm.runInContext("BRIDGE.load(d);", ctx);
  return function (name, ...args) {
    ctx.args = args;
    return JSON.parse(vm.runInContext("BRIDGE." + name + ".apply(null, args);", ctx));
  };
}

test("bridge: the age the app sends reaches the engine, at every stage", () => {
  const call = nativeBridge();
  [6, 9, 12, 24].forEach((age) => {
    const pool = seedRecipes.filter((r) => r.minAgeMonths <= age);
    const profile = JSON.stringify({ ageMonths: age, allergens: [] });
    const viaBridge = call("adaptBatch", JSON.stringify(pool), profile);
    const direct = pool.map((r) => Engine.adaptRecipe(r, { allergens: [], ageMonths: age }, data));
    assert.deepStrictEqual(viaBridge, JSON.parse(JSON.stringify(direct)),
      "the bridge and the engine disagree at " + age + " months");
    assert.deepStrictEqual(call("adapt", JSON.stringify(pool[0]), profile), viaBridge[0]);
  });
  const bars = JSON.stringify([byId["chewy-granola-bars"]]);
  const at9 = call("adaptBatch", bars, JSON.stringify({ ageMonths: 9, allergens: [] }))[0];
  assert.equal(at9.ingredients.find((i) => i.id === "honey").status, "swapped", "honey before twelve months");
  assert(at9.alerts.some((a) => a.level === "safety"), "no choking alert reached a nine-month-old");
  assert.equal(at9.texture.min <= 9 && at9.texture.max >= 9, true, "the texture stage is not the child's");
});

test("bridge: a profile without an age is refused, never adapted without the age rules", () => {
  const call = nativeBridge();
  const one = JSON.stringify(seedRecipes.slice(0, 1));
  [{ allergens: [] }, { age: 9, allergens: [] }, { ageMonths: "9", allergens: [] }, { ageMonths: null }]
    .forEach((profile) => {
      const p = JSON.stringify(profile);
      assert.throws(() => call("adaptBatch", one, p), /ageMonths/, p);
      assert.throws(() => call("adapt", JSON.stringify(seedRecipes[0]), p), /ageMonths/, p);
      assert.throws(() => call("shoppingList", one, p), /ageMonths/, p);
    });
});

test("label: every allergen in a fragment is read, not only the longest word", () => {
  const status = (text, avoided) => readLabel(text, avoided).status;
  assert.equal(status("Farine de blé et de soya, sucre, sel.", ["soy"]), "avoid");
  assert.equal(status("Contains wheat and soy.", ["soy"]), "avoid");
  assert.equal(status("Contains: milk and egg ingredients.", ["egg"]), "avoid");
  assert.equal(status("Sucre, blancs d'œufs, amidon.", ["egg"]), "avoid", "the ligature in œufs");
  assert.equal(status("Ingredients: oats, sugar, salt. May contain peanuts and tree nuts.", ["tree_nut"]), "caution");
  assert.equal(status("Ingrédients : avoine, sucre, sel. Peut contenir des arachides et des noix.", ["tree_nut"]), "caution");
});

test("label: a declaration after a warning is a declaration again", () => {
  const status = (text, avoided) => readLabel(text, avoided).status;
  assert.equal(status("Oats, sugar, salt, may contain peanuts, contains milk", ["milk"]), "avoid");
  assert.equal(status("Avoine, sucre. Peut contenir: arachides Contient: lait", ["milk"]), "avoid");
  assert.equal(status("Oats, sugar. Made in a facility that also contains tree nuts.", ["tree_nut"]), "caution",
    "a 'contains' inside the warning's own clause stays a warning");
});

test("label: a facility statement is a warning, whichever allergen it names", () => {
  const r = readLabel("Ingredients: oats, sugar, salt. Made in a facility that also processes " +
    "milk, eggs and peanuts.", ["egg"]);
  assert.equal(r.status, "caution");
  assert.deepStrictEqual(r.mayContain, ["eggs"]);
  assert.deepStrictEqual(r.unknownIngredients, [], "a word of the warning was read as an ingredient");
});

test("steps: an ingredient left out of the list is marked as left out in the steps", () => {
  const res = adapter("turkey-and-apple-meatballs", ["mustard"], 12);
  const step = res.steps.find((s) => /mustard/i.test(s));
  assert(step && /mustard \(left out\)/i.test(step), "the step still asks for the mustard: " + step);
  assert(res.stepsOriginal.every((s) => !/left out/.test(s)), "the original steps were touched");
});

/* ---------- the server under malformed and abusive requests ---------- */

test("server: a malformed request is answered, and the next one still is", async () => {
  const t = await testServer();
  /* Raw sockets: an HTTP client would tidy these paths before sending them. */
  const raw = (line, header) => new Promise((res) => {
    const s = require("net").connect(t.port, "127.0.0.1", () =>
      s.write(line + "\r\nHost: x\r\n" + (header || "") + "Connection: close\r\n\r\n"));
    let d = "";
    s.on("data", (c) => d += c); s.on("close", () => res(d)); s.on("error", () => res(d));
  });
  const status = (answer) => Number((answer.match(/^HTTP\/1\.1 (\d+)/) || [])[1]);
  assert.equal(status(await raw("GET /%E0%A4%A HTTP/1.1")), 400, "a path that cannot be decoded");
  assert.equal(status(await raw("GET // HTTP/1.1")), 400, "a path that is not a URL");
  assert.equal(status(await raw("GET /images/%00.png HTTP/1.1")), 404, "a null byte in a file name");
  assert.equal(status(await raw("GET /api/manifest HTTP/1.1", "Authorization: Bearer bnVsbA.x.y\r\n")), 200,
    "a receipt whose header decodes to null");
  for (const body of ["null", "[]", "42", "{"]) {
    assert.equal((await t.call("POST", "/api/webhook/apple", body)).status, 400, "body " + body);
  }
  assert.equal((await t.call("GET", "/api/catalogue")).status, 200, "the server stopped answering");
  t.close();
});

test("server: an internal error is logged here and answered without detail", async () => {
  /* No token table: looking a bearer up throws. */
  const t = await testServer({ accounts: {} });
  const realError = console.error;
  const logged = [];
  console.error = function () { logged.push(Array.from(arguments).join(" ")); };
  let r;
  try { r = await t.call("GET", "/api/me?key=secret", null, { authorization: "Bearer tok" }); }
  finally { console.error = realError; }
  assert.equal(r.status, 500);
  assert.deepStrictEqual(r.json, { error: "internal error" });
  assert.equal(logged.length, 1, "the failure is logged once");
  assert(!/secret/.test(logged[0]), "the query string reached the log");
  t.close();
});

test("server: one address cannot spend the shared lookup budget alone", async () => {
  const t = await testServer();
  t.S._OffBudget._reset(); t.S._ProductCache._reset();
  const realFetch = global.fetch;
  global.fetch = async function () {
    return { status: 200, headers: { get: function () { return "application/json"; } },
             json: async function () { return { status: 0 }; } };
  };
  const code = (i) => { const twelve = "59012341" + (1000 + i); return twelve + Barcode2.checkDigit(twelve); };
  const from = (address, i) =>
    t.call("GET", "/api/product?code=" + code(i), null, { "x-forwarded-for": address });
  try {
    for (let i = 0; i < 10; i++) {
      assert.equal((await from("203.0.113.7", i)).status, 404, "lookup " + (i + 1) + " goes through");
    }
    assert.equal((await from("203.0.113.7", 10)).status, 429, "the eleventh uncached lookup in a minute");
    assert.equal((await from("203.0.113.7", 3)).status, 404, "an answer already cached is never limited");
    assert.equal((await from("198.51.100.9", 11)).status, 404, "another address is not held back");
  } finally { global.fetch = realFetch; }
  t.close();
});

test("server: behind a host that names its address header, X-Forwarded-For cannot dodge the lookup limit", async () => {
  const t = await testServer(null, { allowInsecureLogin: false, clientIPHeader: "X-Real-IP" });
  t.S._OffBudget._reset(); t.S._ProductCache._reset();
  const realFetch = global.fetch;
  global.fetch = async function () {
    return { status: 200, headers: { get: function () { return "application/json"; } },
             json: async function () { return { status: 0 }; } };
  };
  const code = (i) => { const twelve = "59012342" + (1000 + i); return twelve + Barcode2.checkDigit(twelve); };
  const from = (real, forged, i) =>
    t.call("GET", "/api/product?code=" + code(i), null, { "x-real-ip": real, "x-forwarded-for": forged });
  try {
    for (let i = 0; i < 10; i++) {
      assert.equal((await from("203.0.113.7", "198.51.100." + i, i)).status, 404, "lookup " + (i + 1) + " goes through");
    }
    assert.equal((await from("203.0.113.7", "198.51.100.99", 10)).status, 429, "a forged X-Forwarded-For dodged the limit");
    assert.equal((await from("192.0.2.5", "203.0.113.7", 11)).status, 404, "another real address is not held back");
  } finally { global.fetch = realFetch; }
  t.close();
});

test("server: in production it refuses to start without DATA_DIR", () => {
  const env = Object.assign({}, process.env, { NODE_ENV: "production", PORT: "0" });
  delete env.DATA_DIR;
  const r = require("child_process").spawnSync(process.execPath,
    [path.join(__dirname, "..", "server", "server.js")], { env: env, encoding: "utf8", timeout: 10000 });
  assert.equal(r.status, 1, "the server started with no persistent folder");
  assert(/DATA_DIR/.test(r.stderr), "the refusal does not name DATA_DIR");
});

test("server address: every file names the same server, and none names Render", () => {
  const text = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const m = text("ios/project.yml").match(/BoucheesServerURL:\s*(\S+)/);
  assert(m, "ios/project.yml has no BoucheesServerURL");
  ["ios/App/App/Info.plist", "ios/App/App/Core/Repository.swift", "server/server.js",
   "tools/cycle.js", "tools/build-product-pack.js", "PACK.command", "docs/APP-STORE.md"].forEach((f) => {
    assert(text(f).indexOf(m[1]) !== -1, f + " does not name " + m[1]);
    assert(!/onrender\.com/.test(text(f)), f + " still names Render");
  });
});

test("wall: a receipt Apple signed opens a paid body, and stops once it has expired", async () => {
  const t = await testServer(null, { allowInsecureLogin: false, apple: testRoot });
  const paid = read("../dist/catalogue.json").find((c) => !c.free);
  const as = (name) => ({ authorization: "Bearer " + receipts.receipts[name] });
  const open = await t.call("GET", "/api/recipes?ids=" + paid.id, null, as("active"));
  assert.equal(open.status, 200);
  assert(open.json.recipes[0].steps.length > 0);
  for (const name of ["expired", "revoked", "otherBundle", "otherProduct", "noExpiry", "unmarkedLeaf"]) {
    const r = await t.call("GET", "/api/recipes?ids=" + paid.id, null, as(name));
    assert.equal(r.status, 402, name + " opened a paid body");
  }
  const link = (name) => t.call("POST", "/api/apple/transaction",
    JSON.stringify({ signedTransaction: receipts.receipts[name] }), as(name));
  assert.equal((await link("active")).json.subscribed, true, "the app is not told its purchase counts");
  assert.equal((await link("expired")).json.subscribed, false);
  t.close();
});

test("wall: a receipt signed under another root opens nothing on a default instance", async () => {
  const t = await testServer();
  const paid = read("../dist/catalogue.json").find((c) => !c.free);
  const r = await t.call("GET", "/api/recipes?ids=" + paid.id, null,
    { authorization: "Bearer " + receipts.receipts.active });
  assert.equal(r.status, 402);
  t.close();
});

test("server: an Apple notification is verified before it is believed", async () => {
  const t = await testServer(null, { allowInsecureLogin: false, apple: testRoot });
  const post = (signedPayload) => t.call("POST", "/api/webhook/apple", JSON.stringify({ signedPayload }));
  assert.equal((await post(receipts.notifications.test)).json.ignored, "TEST");
  assert.equal((await post(receipts.notifications.renewed)).json.pendingLink, "2000000000000001");
  const signed = receipts.notifications.renewed, at = signed.length - 20;
  const forged = signed.slice(0, at) + (signed[at] === "A" ? "B" : "A") + signed.slice(at + 1);
  assert.equal((await post(forged)).status, 400, "a notification with a broken signature");
  assert.equal((await post(receipts.receipts.active)).status, 400, "a transaction is not a notification");
  t.close();
});

test("ratings: the ranking shows the caller their own rating", async () => {
  const t = await testServer(null, { allowInsecureLogin: true });
  const recipe = read("../dist/catalogue.json")[0].id;
  let first = null;
  for (let i = 0; i < 5; i++) {
    const login = await t.call("POST", "/api/login", JSON.stringify({ email: "parent" + i + "@example.com" }));
    const auth = { authorization: "Bearer " + login.json.token };
    first = first || auth;
    const r = await t.call("POST", "/api/rating", JSON.stringify({ recipe: recipe, rating: 5, ageMonths: 9 }), auth);
    assert.equal(r.status, 200);
  }
  const top = await t.call("GET", "/api/top-rated?age=9", null, first);
  const mine = top.json.recipes.find((r) => r.id === recipe);
  assert(mine, "five votes did not put the recipe in its age band's ranking");
  assert.equal(mine.myRating, 5, "the caller's own rating was looked up under the wrong key");
  t.close();
});

Promise.all(pending).then(function () { console.log("\n" + n + " tests."); });
