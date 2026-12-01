/* Validator for generated recipes: validate(recipe, brief, data) gives
 * { ok, errors[], warnings[] }. It is the gate an invented ingredient or an
 * allergen the brief excludes does not pass. */
"use strict";
const path = require("path");
const Engine = require(path.join(__dirname, "..", "engine", "engine.js"));

const ROLES = ["flour", "binder", "fat", "liquid", "dairy", "protein", "sweetener",
               "fruit", "vegetable", "seasoning", "leavening", "topping", "other"];
const UNITS = ["ml", "g", "unit", "clove", "slice", "can", "fillet", "to taste"];

function validate(r, brief, data, existingIds) {
  const e = [], a = [];
  const catalogue = data.catalogue;
  existingIds = existingIds || [];

  /* --- structure --- */
  if (!r || typeof r !== "object") return { ok: false, errors: ["invalid object"], warnings: [] };
  ["id", "name", "category", "minAgeMonths", "ingredients", "steps"].forEach(function (k) {
    if (r[k] === undefined || r[k] === null) e.push("missing field: " + k);
  });
  if (e.length) return { ok: false, errors: e, warnings: a };

  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.id)) e.push("malformed id: " + r.id);
  if (existingIds.indexOf(r.id) !== -1) e.push("id already used: " + r.id);
  if (!Array.isArray(r.ingredients) || r.ingredients.length < 2) e.push("fewer than 2 ingredients");
  if (!Array.isArray(r.steps) || r.steps.length < 2) e.push("fewer than 2 steps");
  if (!Number.isInteger(r.minAgeMonths) || r.minAgeMonths < 6) e.push("invalid minAgeMonths: " + r.minAgeMonths);

  /* --- ingredients: the main gate --- */
  (r.ingredients || []).forEach(function (u, i) {
    if (!u || !u.id) { e.push("ingredient " + i + " has no id"); return; }
    if (!catalogue[u.id]) { e.push("ingredient outside the catalogue: \"" + u.id + "\" — invented by the model"); return; }
    if (u.role && ROLES.indexOf(u.role) === -1) e.push("unknown role on " + u.id + ": " + u.role);
    if (u.qty !== undefined && u.qty !== "" && !(typeof u.qty === "number" && u.qty > 0))
      e.push("invalid quantity on " + u.id + ": " + u.qty);
    if (u.unit && UNITS.indexOf(u.unit) === -1) a.push("unusual unit on " + u.id + ": " + u.unit);
    const structuralRoles = ["binder", "fat", "flour", "liquid", "dairy", "protein"];
    const catalogueRoles = catalogue[u.id].roles;
    if (!u.role && catalogueRoles.length > 1 && catalogueRoles.some(function (x) { return structuralRoles.indexOf(x) !== -1; }))
      a.push("no role given on \"" + u.id + "\", which has several (" + catalogueRoles.join("/") + ") — to decide");
  });
  if (e.length) return { ok: false, errors: e, warnings: a };

  /* --- honouring the brief: the excluded allergen must be absent --- */
  const avoided = (brief && brief.avoids) || [];
  const present = Engine.analyseAllergens(r, catalogue);
  const leak = present.filter(function (x) { return avoided.indexOf(x) !== -1; });
  if (leak.length) e.push("holds an allergen the brief excludes: " + leak.join(", "));

  if (r.category !== "Meal" && r.category !== "Snack")
    e.push("category must be Meal or Snack, not \"" + r.category + "\"");
  if (brief && brief.categories && brief.categories.indexOf(r.category) === -1)
    a.push("category \"" + r.category + "\" differs from the brief (" + brief.categories.join("/") + ")");
  if (brief && r.minAgeMonths > brief.ageMonths)
    a.push("minimum age " + r.minAgeMonths + " months while the brief targeted " + brief.ageMonths + " months");

  /* --- the recipe standard (docs/RECIPE-STANDARD.md), the checkable part --- */
  standard(r, catalogue).forEach(function (x) { e.push(x); });

  /* --- age guidance: it has to be workable at the target age --- */
  r.ingredients.forEach(function (u) {
    const ageRule = Engine.ageRuleFor(u.id, r.minAgeMonths, data.base);
    if (ageRule && ageRule.action.type === "block")
      e.push("\"" + u.id + "\" is not allowed before " + ageRule.beforeMonths + " months: " + ageRule.reason);
    else if (ageRule)
      a.push("\"" + u.id + "\" needs a particular preparation at " + r.minAgeMonths + " months: " + ageRule.reason);
  });

  /* The engine must process the recipe without crashing. */
  try {
    const res = Engine.adaptRecipe(r, { allergens: avoided, ageMonths: r.minAgeMonths }, data);
    if (res.status === "not_adaptable")
      e.push("the engine declares it not adaptable for the brief itself");
    const remaining = res.remainingAllergens.filter(function (x) { return avoided.indexOf(x) !== -1; });
    if (remaining.length) e.push("invariant broken after adaptation: " + remaining.join(", "));
  } catch (err) {
    e.push("the engine crashes on it: " + err.message);
  }

  /* --- writing --- */
  (r.steps || []).forEach(function (s, i) {
    if (typeof s !== "string" || s.trim().length < 8) e.push("step " + (i + 1) + " too short or empty");
    else if (s.length > 320) a.push("step " + (i + 1) + " very long");
  });
  if (/delicious|incredible|best|perfect|tasty|irresistible/i.test(r.name || ""))
    a.push("name with a marketing superlative — to rewrite");

  return { ok: e.length === 0, errors: e, warnings: a };
}

function validateBatch(recipes, brief, data, existingIds) {
  const seen = (existingIds || []).slice();
  const accepted = [], rejected = [], toReview = [];
  (recipes || []).forEach(function (r) {
    const v = validate(r, brief, data, seen);
    if (!v.ok) { rejected.push({ recipe: r, errors: v.errors }); return; }
    seen.push(r.id);
    if (v.warnings.length) toReview.push({ recipe: r, warnings: v.warnings });
    else accepted.push(r);
  });
  return { accepted: accepted, toReview: toReview, rejected: rejected };
}

/* The seven rules a program can check. A recipe that fails one is a draft,
 * not a recipe, whoever wrote it. */
const CUE = /\buntil\b|\bgolden\b|\btender\b|\bsoft\b|\bset\b|\bthick|\bbubbl|\bcooked through\b|\bfirm\b|\bsmooth\b|\bbrowned\b|\bcrisp|\bno pink\b|\bfork\b|\btoothpick\b|\bpulls away\b|\bfragrant\b|\bwilt|\btranslucent\b|\bopaque\b|\bflakes\b/i;
/* Verbs that cook. "heat", "melt" and "reduce" are out: "remove from the
 * heat", "melt the butter" and "reduce the heat" are preparation, and each
 * false positive here threw away a whole recipe. */
const COOKS = /\b(bake|roast|fry|saut[eé]|simmer|boil|cook|grill|steam|poach|broil|sear)\b/i;
const DURATION = /\d+\s*(?:to\s*\d+\s*)?(?:min|minute|hour|second|sec)s?\b/i;
const TEMP_BOTH = /\d{2,3}\s*°\s*C\s*\(\s*\d{3}\s*°\s*F\s*\)/;
const STOP = ["fresh", "ground", "large", "small", "dried", "whole", "plain", "unsweetened", "extract",
              "powder", "cooked", "natural", "mashed", "pitted", "rolled", "white", "cow", "heavy",
              "unsalted", "raw", "seeds", "juice", "paste", "flour", "milk", "oil", "sauce", "extra", "virgin"];

function standard(r, catalogue) {
  const out = [];
  const steps = Array.isArray(r.steps) ? r.steps : [];
  const text = steps.join(" ").toLowerCase();

  if (steps.length < 6 || steps.length > 10)
    out.push("standard 6: " + steps.length + " steps; a recipe has six to ten, one action each");
  steps.forEach(function (st, i) {
    /* Twenty is the target the prompt gives; twenty-six is the ceiling, the
     * room a temperature in both units or a doneness cue needs. */
    if (st.split(/\s+/).length > 26) out.push("standard 6: step " + (i + 1) + " runs past the ceiling of twenty-six words");
  });
  if (/all (?:the|of the) ingredients/.test(text))
    out.push("standard 1: \"all the ingredients\" names nothing; each ingredient is named with its preparation");

  /* Every ingredient named: at least one significant word of its catalogue
   * name appears in the steps. */
  (r.ingredients || []).forEach(function (u) {
    const def = catalogue[u.id];
    const name = ((def && def.name) || u.id).toLowerCase().replace(/\(.*?\)/g, "");
    const words = name.split(/[^a-z']+/).filter(function (w) { return w.length > 2 && STOP.indexOf(w) === -1; });
    const key = words.length ? words : name.split(/[^a-z']+/).filter(Boolean);
    const hit = key.some(function (w) { return text.indexOf(w.slice(0, Math.max(4, w.length - 1))) !== -1; });
    if (!hit) out.push("standard 1: " + name.trim() + " is never named in a step");
  });

  /* Every cooking step: a duration and a cue. */
  steps.forEach(function (st, i) {
    if (!COOKS.test(st)) return;
    /* A duration OR a cue. Demanding both threw out "bake for 18 to 20
     * minutes", which a parent with a baby on one arm can follow. */
    if (!DURATION.test(st) && !CUE.test(st))
      out.push("standard 5: step " + (i + 1) + " cooks without a duration or a doneness cue");
  });

  /* An oven recipe: both units, and the oven on before it is used. */
  if (/\b(oven|bake|roast)\b/i.test(text)) {
    if (!TEMP_BOTH.test(steps.join(" "))) out.push("standard 4: an oven temperature is written as 200 \u00b0C (400 \u00b0F)");
    const preheat = steps.findIndex(function (s) { return /preheat/i.test(s); });
    const bake = steps.findIndex(function (s) { return /\b(bake|roast)\b/i.test(s) && !/preheat/i.test(s); });
    if (preheat === -1 || (bake !== -1 && preheat > bake)) out.push("standard 2: the oven is preheated before anything bakes");
  }

  /* Yield in what a family eats. */
  if (r.servings && /\b(loaf|glass|ml)\b/i.test(r.servings) && !/portion|serving/i.test(r.servings))
    out.push("standard 7: yield \"" + r.servings + "\" says nothing about portions");

  return out;
}

module.exports = { validate: validate, standard: standard, validateBatch: validateBatch };
