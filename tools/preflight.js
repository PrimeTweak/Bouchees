#!/usr/bin/env node
/* Checks Draw Things before a photo run. The cycle sends a prompt and lets
 * Draw Things apply its own settings, which is correct: a distilled model
 * driven by an SDXL solver never finishes denoising. */
"use strict";

const BASE = process.env.DRAWTHINGS_URL || "http://127.0.0.1:7860";

async function ask(route) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const r = await fetch(BASE + route, { signal: controller.signal });
    clearTimeout(timer);
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    clearTimeout(timer);
    return null;
  }
}

(async function () {
  const problems = [];
  const notes = [];

  /* 1. Is anything listening? */
  const status = await ask("/");
  if (!status) {
    console.error("");
    console.error("  DRAW THINGS DOES NOT ANSWER");
    console.error("");
    console.error("  " + BASE + " is silent.");
    console.error("");
    console.error("  In Draw Things:");
    console.error("    1. the GEAR icon, in the LEFT bar");
    console.error("    2. the  Advanced  tab");
    console.error("    3. scroll down to  API Server");
    console.error("");
    console.error("  Four settings, and the second is the one that gets missed:");
    console.error("    Server Online   On  (the dot must be green)");
    console.error("    Protocol        HTTP     <-- NOT gRPC");
    console.error("    Port            the one the app offers");
    console.error("                    (often 7860, sometimes 7859)");
    console.error("    TLS             Off");
    console.error("");
    console.error("  Leave Draw Things open, then run again.");
    console.error("");
    process.exit(1);
  }

  /* 2. Which model is selected? */
  const model = String(status.model || status.sd_model_checkpoint ||
                        status.sd_model || status.checkpoint || "");
  if (!model) {
    notes.push("the model is not exposed by this version of Draw Things");
  } else {
    const lower = model.toLowerCase();
    if (lower.includes("raw")) {
      problems.push(
        "the selected model is \"" + model + "\".\n" +
        "      Raw is the TRAINING checkpoint: 52 steps per image.\n" +
        "      Krea recommends Turbo for generating — 8 steps, thirteen times\n" +
        "      faster. Ten images would go from twenty hours to two.");
    } else {
      notes.push("model: " + model);
    }
  }

  /* 3. How many images would run, and what does that cost? */
  const path = require("path");
  const fs = require("fs");
  const root = path.join(__dirname, "..");
  /* The whole corpus, as the cycle counts it: reading data/recipes.json
   * alone announced "3 images on 25 recipes" while the cycle went on to
   * make 56 of 149 — the generated ones were invisible here. */
  const recipes = ["data/recipes.json", "data/imported/imported-recipes.json",
                   "data/generated/generated-recipes.json"].reduce(function (out, f) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
      return out.concat(Array.isArray(d) ? d : (d.recipes || d.imported || d.generated || []));
    } catch (e) { return out; }
  }, []);
  let manifest = {};
  try {
    manifest = JSON.parse(fs.readFileSync(
      path.join(root, "generation/images/manifest.json"), "utf8"));
  } catch (e) { /* first run */ }

  const toMake = recipes.filter(function (r) { return !manifest[r.id]; });
  notes.push(toMake.length + " image(s) to make, of " + recipes.length + " recipes");

  console.log("");
  console.log("  BEFORE STARTING");
  console.log("  " + "-".repeat(46));
  notes.forEach(function (n) { console.log("  ok   " + n); });

  if (problems.length) {
    console.log("");
    problems.forEach(function (p) { console.log("  ⚠    " + p); });
    console.log("");
    console.log("  Fix it in Draw Things, then run again.");
    console.log("");
    process.exit(1);
  }

  console.log("");
  console.log("  Everything is ready.");
  console.log("");
})();
