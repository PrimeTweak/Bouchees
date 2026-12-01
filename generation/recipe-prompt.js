/* Builds the prompt that asks a model for new recipes. Allergens, ages and
 * substitutions are already deterministic: the model decides no safety
 * question. */
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));

function allowedIngredients(catalogue, avoided) {
  return Object.keys(catalogue).filter(function (id) {
    return catalogue[id].allergens.every(function (a) { return avoided.indexOf(a) === -1; });
  });
}

function ingredientTable(catalogue, ids) {
  return ids.map(function (id) {
    const d = catalogue[id];
    return "  " + id + "  —  " + d.name + "  [roles: " + d.roles.join(", ") + "]";
  }).join("\n");
}

function build(brief, data, context) {
  context = context || {};
  /* What already exists, and what this very run has just written: the model
   * was never told, so it reinvented the same sweet-potato bites three times
   * in one run and eleven times against the pool. */
  const taken = (context.existing || []).concat(context.writtenThisRound || []);
  const catalogue = data.catalogue;
  const base = data.base;
  const allowed = allowedIngredients(catalogue, brief.avoids);
  const notYetAllowed = base.ageRules
    .filter(function (r) { return brief.ageMonths < r.beforeMonths; })
    .map(function (r) {
      const d = catalogue[r.target];
      return "  " + r.target + " (" + (d ? d.name : r.target) + ") — " + r.reason;
    });

  const avoidedNames = brief.avoids.map(function (id) {
    const a = base.allergens.find(function (x) { return x.id === id; });
    return a ? a.name : id;
  });

  return [
"You write recipes for Bouchees, an app for parents of children with food",
"allergies. Safety is handled elsewhere, by deterministic tables: your job is",
"the cooking writing, not the safety decision. Write in ENGLISH only.",
"",
"BRIEF",
"  " + brief.n + " recipe(s) of category \"" + brief.categories[0] + "\"",
"  Minimum age: " + brief.ageMonths + " months",
"  Must be free of: " + (avoidedNames.length ? avoidedNames.join(", ") : "no allergen constraint"),
"  Why: " + brief.reason,
(brief.hero ? "  Built around: " + brief.hero + " — it is the main ingredient, in the name and in the dish." : ""),
"",
"NOT AGAIN — these already exist. Do not rewrite them under another name, do",
"not vary them; each new recipe is a DIFFERENT dish with a different main",
"ingredient and a different technique:",
"  " + (taken.length ? taken.slice(-80).join(", ") : "(the pool is empty)"),
"",
"ABSOLUTE RULE",
"  Use ONLY ingredient ids from the list below. No invented ingredient, no",
"  free-text name, no spelling variant. A recipe with an id outside the list",
"  is rejected automatically.",
"",
"INGREDIENTS ALLOWED  (id  —  name to use in the steps  [roles])",
ingredientTable(catalogue, allowed),
"",
"TO AVOID AT THIS AGE (usable later, not here)",
notYetAllowed.length ? notYetAllowed.join("\n") : "  none",
"",
"THE STEP STANDARD (docs/RECIPE-STANDARD.md) — a recipe is rejected otherwise",
"  1. Every ingredient is named in a step, using EXACTLY the name from the",
"     list above (write \"sweet potato\", not \"potato\" or \"yam\"), with its",
"     preparation: peeled and grated, minced, drained.",
"  2. Preparation before cooking: oven on, sheet lined, vegetables cut.",
"  3. Equipment and sizes: a 23 x 13 cm loaf pan, a large bowl, a 12-cup tin.",
"  4. Temperatures in both units: 200 \u00b0C (400 \u00b0F).",
"  5. Every step that cooks has a duration, and a doneness cue when one",
"     helps: \"18 to 20 minutes, until browned on top and no pink remains\".",
"  6. One action per step. Six to ten steps. Aim for 20 words a step, never",
"     more than 26.",
"     Imperative, present tense.",
"  7. Yield in family portions (\"20 meatballs \u00b7 4 family portions\"), and a",
"     keeping note in the last step. Never \"mix all the ingredients\".",
"",
"CATEGORY",
"  Meal: the evening dish, the one that gets cooked.",
"  Snack: the snack in the broad sense — bite, muffin, oatmeal, prepared",
"  fruit, simple dessert, anything eaten at 10 or at 3. No breakfast: what",
"  looks like a breakfast is a snack.",
"",
"OUTPUT FORMAT",
"  A JSON array, nothing else — no text before or after, no code fences.",
"  Each object:",
"  {",
'    "id": "lowercase-ascii-words-with-hyphens",',
'    "name": "English name, appetising, no superlative",',
'    "category": "' + brief.categories[0] + '",',
'    "servings": "4 family portions",',
'    "minAgeMonths": ' + brief.ageMonths + ",",
'    "timeMinutes": 30,',
'    "ingredients": [',
'      { "id": "catalogue_id", "qty": 250, "unit": "ml", "role": "flour" }',
"    ],",
'    "steps": ["Imperative sentence.", "..."]',
"  }",
"",
"WRITING",
"  - The role field is required whenever an ingredient plays a structural part",
"    (binder, fat, flour, liquid, dairy, protein): it drives substitutions.",
"  - Metric units: ml, g, or a natural unit (unit, clove, slice).",
"  - No added salt before 12 months, no added sugar before 24 months.",
"  - A recipe a busy parent can make on a Tuesday night.",
"",
"REMINDER",
"  Your output goes through an automatic validator, then to a person who",
"  cooks the recipe for real before publication. Write to be cooked, not to",
"  impress."
  ].join("\n");
}

function buildAll(briefs, data) {
  return briefs.map(function (l) { return build(l, data); });
}

if (require.main === module) {
  const data = {
    catalogue: read("data/ingredients.json"),
    substitutions: read("data/substitutions.json"),
    base: read("data/base.json")
  };
  let briefs;
  try {
    briefs = read("tools/gap-report.json").brief;
  } catch (e) {
    console.error("Run node tools/gaps.js first.");
    process.exit(1);
  }
  if (!briefs.length) {
    console.log("No gap below the thresholds — nothing to commission this month.");
    process.exit(0);
  }
  const prompts = buildAll(briefs, data);
  const output = prompts.map(function (p, i) {
    return "═".repeat(72) + "\nPROMPT " + (i + 1) + " / " + prompts.length + "\n" + "═".repeat(72) + "\n\n" + p;
  }).join("\n\n\n");
  fs.writeFileSync(path.join(root, "generation", "monthly-prompt.txt"), output + "\n");
  console.log("Written: generation/monthly-prompt.txt (" + prompts.length + " prompt(s), " +
    briefs.reduce((s, c) => s + c.n, 0) + " recipes requested)");
}

module.exports = { build: build, buildAll: buildAll, allowedIngredients: allowedIngredients };
