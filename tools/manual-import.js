/* Manual import of generated recipes:
 * node tools/manual-import.js <file.json> [--dry] */
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const write = (p, o) => fs.writeFileSync(path.join(root, p), JSON.stringify(o, null, 2) + "\n");

const Validator = require("../generation/recipe-validator.js");
const Coherence = require("../generation/coherence.js");
const Publisher = require("./publish.js");

const args = process.argv.slice(2);
const inputFile = args.find((a) => !a.startsWith("--"));
const dry = args.includes("--dry");



function existingCorpus() {
  let c = read("data/recipes.json");
  for (const p of ["data/imported/imported-recipes.json",
                   "data/generated/generated-recipes.json"]) {
    try { c = c.concat(read(p)); } catch (e) {}
  }
  return c;
}

function run() {
  if (!inputFile) {
    console.error("Usage: node tools/manual-import.js <file.json> [--dry]");
    console.error("Example: node tools/manual-import.js ingest/sources/recipes-of-the-month.json");
    process.exit(1);
  }

  const filePath = path.isAbsolute(inputFile) ? inputFile : path.join(root, inputFile);
  if (!fs.existsSync(filePath)) {
    console.error("File not found: " + filePath);
    process.exit(1);
  }

  let raw;
  try { raw = JSON.parse(fs.readFileSync(filePath, "utf8")); }
  catch (e) {
    console.error("This file is not valid JSON: " + e.message);
    console.error("Common trap: TextEdit saves rich text by default.");
    console.error("Format -> Make Plain Text, then save again.");
    process.exit(1);
  }

  const recipes = Array.isArray(raw) ? raw : (raw.recipes || []);
  if (!recipes.length) {
    console.error("No recipe in this file.");
    process.exit(1);
  }

  const data = {
    catalogue: read("data/ingredients.json"),
    substitutions: read("data/substitutions.json"),
    base: read("data/base.json")
  };
  const existing = existingCorpus();
  const ids = existing.map((r) => r.id);

  console.log("\n" + recipes.length + " recipe(s) read from " + path.basename(filePath) + "\n");

  /* --- 1. Validation against the catalogue --- */
  console.log("Validation — catalogue, allergens, ages");
  console.log("─".repeat(42));
  const survivors = [];
  const rejected = [];
  const toReview = [];

  recipes.forEach(function (r) {
    /* The brief is not known here: validation runs with no avoided allergen
     * and the engine judges the rest. */
    const v = Validator.validate(r, null, data, ids.concat(survivors.map((s) => s.id)));
    if (!v.ok) {
      rejected.push({ id: r.id || "(no id)", errors: v.errors });
      console.log("  x  " + (r.id || "(no id)") + " — " + v.errors[0]);
      return;
    }
    if (v.warnings.length) toReview.push({ id: r.id, warnings: v.warnings });
    survivors.push(r);
    console.log("  ok " + r.id);
  });

  /* --- 2. Culinary coherence --- */
  console.log("\nCulinary coherence");
  console.log("─".repeat(42));
  const kept = [];
  survivors.forEach(function (r) {
    const c = Coherence.verify(r, data);
    if (!c.ok) {
      rejected.push({ id: r.id, errors: c.errors });
      console.log("  x  " + r.id + " — " + c.errors[0]);
      return;
    }
    if (c.warnings.length) toReview.push({ id: r.id, warnings: c.warnings });
    kept.push(r);
    console.log("  ok " + r.id + (c.warnings.length ? "  (" + c.warnings.length + " reservation[s])" : ""));
  });

  if (toReview.length) {
    console.log("\nReservations — accepted, but worth a look");
    console.log("─".repeat(42));
    toReview.forEach(function (a) {
      a.warnings.forEach(function (m) { console.log("  ~ " + a.id + ": " + m); });
    });
  }

  if (!kept.length) {
    console.log("\nNothing to publish.");
    return;
  }

  /* --- 3. Into the pool --- */
  console.log("\nInto the pool");
  console.log("\u2500".repeat(42));

  if (dry) {
    kept.forEach(function (r) { console.log("  [dry run] " + r.name); });
    console.log("\n" + kept.length + " recipe(s) would join the pool. Nothing written.");
    return;
  }

  let generated = [];
  try { generated = read("data/generated/generated-recipes.json"); } catch (e) {}
  const taken = new Set(generated.map((r) => r.id));
  kept.forEach(function (r) {
    if (taken.has(r.id)) return;
    const copy = JSON.parse(JSON.stringify(r));
    copy.source = {
      source: "assisted generation, manual import",
      on: new Date().toISOString().slice(0, 10),
      license: "original content, written for Bouchees",
      cookedByAHuman: false
    };
    generated.push(copy);
    console.log("  + " + r.name);
  });
  fs.mkdirSync(path.join(root, "data", "generated"), { recursive: true });
  write("data/generated/generated-recipes.json", generated);

  const r = Publisher.publish();
  const dist = path.join(root, "dist");
  fs.rmSync(path.join(dist, "batches"), { recursive: true, force: true });
  fs.mkdirSync(path.join(dist, "recipes"), { recursive: true });
  fs.writeFileSync(path.join(dist, "manifest.json"), JSON.stringify(r.manifest, null, 2) + "\n");
  fs.writeFileSync(path.join(dist, "safety.json"), JSON.stringify(r.safety) + "\n");
  fs.writeFileSync(path.join(dist, "catalogue.json"), JSON.stringify(r.catalogue) + "\n");
  Object.keys(r.bodies).forEach(function (id) {
    fs.writeFileSync(path.join(dist, "recipes", id + ".json"), JSON.stringify(r.bodies[id]) + "\n");
  });

  console.log("\nSummary");
  console.log("\u2500".repeat(42));
  console.log("  published: " + kept.length + " \u00b7 rejected: " + rejected.length);
  console.log("  pool: " + r.manifest.counts.Meal + " meals, " + r.manifest.counts.Snack + " snacks");
  console.log("\n  What is NOT checked: taste, rise, real texture.");
  console.log("  A recipe that was never cooked can be bad — never unsafe.\n");
}

if (require.main === module) run();
module.exports = { run: run };
