/* Finds recipes that cannot work as written: an impossible liquid to flour
 * ratio, an ingredient listed but never used, oven baking with no
 * temperature, a cooking time the steps contradict. */
"use strict";

/* Reference volumes in ml, so everything lands on a comparable scale. */
function toMl(u, catalogue) {
  const q = Number(u.qty);
  if (!Number.isFinite(q) || q <= 0) return 0;
  if (u.unit === "ml") return q;
  if (u.unit === "g") return q;                       /* deliberate approximation */
  const unit = String(u.unit || "").toLowerCase();
  if (/gousse/.test(unit)) return q * 5;
  if (/tranche/.test(unit)) return q * 30;
  if (/bo[îi]te|conserve/.test(unit)) return q * 400;
  if (/gros|grosse/.test(unit)) return q * 400;
  if (/filet/.test(unit)) return q * 150;
  /* An unknown unit with a small quantity ("1 large") is a countable food,
   * not a volume; returning the raw number would read as 1 ml. */
  if (q <= 10) return q * 100;
  return q;
}

function rolesOf(u, catalogue) {
  const d = catalogue[u.id];
  return u.role ? [u.role] : (d ? d.roles : []);
}
function totalForRoles(recipe, catalogue, roles) {
  return recipe.ingredients.reduce(function (s, u) {
    const r = rolesOf(u, catalogue);
    return r.some(function (x) { return roles.indexOf(x) !== -1; }) ? s + toMl(u, catalogue) : s;
  }, 0);
}

/* Word boundaries are mandatory: “fourchette” contains “four”. A checker
 * that cries wolf gets ignored, so it has to be exact. */
/* Recipe steps are English now, but partner feeds and older content may still
 * be French. Both vocabularies are kept: a checker that only understands one
 * language would silently stop catching anything in the other. */
const OVEN_WORDS = ["oven", "bake~", "baking sheet", "roast~", "broil~",
                    "four", "fours", "enfourn~", "gratin~", "plaque", "plaques", "moule", "moules"];
const SIMMER_WORDS = ["simmer~", "boil~", "reduce~", "poach~",
                      "mijot~", "frémi~", "fremi~", "bouill~", "réduir~", "reduir~", "ébullition"];
const REST_WORDS = ["refrigerat~", "chill~", "rest~", "set~", "overnight", "in the fridge",
                    "réfrigér~", "refriger~", "repos~", "fig~", "au froid", "toute la nuit", "au frais"];
const COOK_WORDS = ["cook~", "sear~", "brown~", "sauté~", "saute~", "fry~", "steam~", "grill~", "stir-fry",
                    "cuire", "cuis~", "saisir", "dorer", "rissol~", "sauter", "poêl~", "poel~", "vapeur"];

function contains(txt, words) {
  return words.some(function (m) {
    const raw = m.replace(/~$/, "");
    const reason = m.endsWith("~")
      ? "(^|[^a-zà-ÿ])" + raw
      : "(^|[^a-zà-ÿ])" + raw + "([^a-zà-ÿ]|$)";
    return new RegExp(reason, "i").test(txt);
  });
}

function stepsText(r) {
  return (r.steps || []).join(" ").toLowerCase();
}
function normalise(t) {
  return String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/['\u2019]/g, " ").replace(/\s+/g, " ").trim();
}

function verify(recipe, data) {
  const catalogue = data.catalogue;
  const errors = [], warnings = [];
  const txt = stepsText(recipe);
  const txtNorm = normalise(txt);

  /* 1. Every ingredient has to appear somewhere in the steps. An ingredient
   *    listed but never used is the number one flaw in generated recipes —
   *    and it only shows up while cooking, never before. */
  /* "the dry ingredients", "the rest": a legitimate catch-all. When it is
   * present, each ingredient no longer has to be named individually. */
  const collective = /(les |tous les |le reste des )?(ingr[ée]dients|secs|humides)\b|le reste\b|tout le reste/.test(txt);
  const neverNamed = [];
  if (!collective) {
    recipe.ingredients.forEach(function (u) {
      const d = catalogue[u.id];
      if (!d) return;
      const name = normalise(d.name.replace(/\(.*?\)/g, " "));
      const words = name.split(/[\s,]+/).filter(function (w) { return w.length > 3; });
      /* Short names (egg, garlic, salt, rice) have no long word: match the
       * whole name with boundaries, plural tolerated. */
      /* A cook writes "add the vegetables", not "add the zucchini, the
       * spinach and the cheddar". A family term covers its role. */
      /* The family terms cover both languages: a French partner feed must
       * still be understood. */
      const families = {
        vegetable: ["vegetable", "veggie", "legume"],
        fruit: ["fruit"],
        dairy: ["cheese", "dairy", "fromage", "laitier"],
        protein: ["meat", "protein", "viande"],
        flour: ["dry", "flour", "sec", "farine"],
        fat: ["oil", "fat", "huile", "gras"],
        seasoning: ["season", "spice", "assaisonn", "epice"],
        liquid: ["liquid", "liquide"],
        binder: ["binder", "liant"],
        sweetener: ["sweeten", "sucr"],
        topping: ["topping", "garnitur"],
        leavening: ["leaven", "levant"]
      };
      const roles = rolesOf(u, catalogue);
      const coveredByFamily = roles.some(function (r) {
        return (families[r] || []).some(function (f) {
          return new RegExp("(^|[^a-z])" + f + "[a-z]{0,3}([^a-z]|$)").test(txtNorm);
        });
      });
      if (coveredByFamily) return;
      const targets = words.length ? words : [name];
      const named = targets.some(function (w) {
        /* Stem plus tolerated suffix. The suffix was calibrated on French
         * (chapelure = chapel + ure); English compounds are longer
         * (breadcrumbs = breadc + rumbs) and were slipping past. */
        const stem = w.length > 6 ? w.slice(0, 6) : w;
        return new RegExp("(^|[^a-z])" + stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[a-z]{0,8}([^a-z]|$)")
          .test(txtNorm);
      });
      if (!named) neverNamed.push(d.name);
    });
  }
  if (neverNamed.length > 2)
    errors.push("ingredients listed but never used in the steps: " + neverNamed.join(", "));
  else if (neverNamed.length)
    warnings.push("ingredient unclear in the steps: " + neverNamed.join(", "));

  /* 2. Liquid to absorbent ratio. A batter with three times more liquid than
   *    flour does not hold — you can see that without turning on the oven. */
  const liquid = totalForRoles(recipe, catalogue, ["liquid", "dairy"]);
  const absorbent = totalForRoles(recipe, catalogue, ["flour", "binder"]);
  const baked = contains(txt, OVEN_WORDS);
  if (liquid > 0 && absorbent > 0 && baked) {
    const ratio = liquid / absorbent;
    if (ratio > 2.5) errors.push("far too much liquid for the flour (" + ratio.toFixed(1) +
      "×) — the batter will not hold");
    else if (ratio > 1.8) warnings.push("very runny batter (" + ratio.toFixed(1) + "×) — to review");
  }
  if (baked && absorbent === 0 && liquid > 200)
    warnings.push("oven cooking with a lot of liquid and nothing to absorb it");

  /* 3. An oven with no temperature makes a recipe unusable. */
  if (baked && !/\d{2,3}\s*°|\d{3}\s*(f|degr)/i.test(txt))
    errors.push("oven cooking with no temperature given");

  /* 4. The stated time has to hold up against what the steps describe. */
  const minutes = [];
  /* Bilingual on purpose: "20 à 25 minutes" and "20-25 minutes" both parse.
   * The French words stay so a Quebec partner feed keeps being understood. */
  const re = /(\d{1,3})\s*(?:à|-)?\s*(\d{1,3})?\s*minutes?/g;
  let m;
  while ((m = re.exec(txt))) minutes.push(Number(m[2] || m[1]));
  const hours = /(\d{1,2})\s*heures?/.exec(txt);
  const stepMinutes = minutes.reduce(function (a, b) { return a + b; }, 0) + (hours ? Number(hours[1]) * 60 : 0);
  const rests = contains(txt, REST_WORDS);
  if (recipe.timeMinutes && stepMinutes > recipe.timeMinutes + 10 && !rests)
    errors.push("the steps add up to at least " + stepMinutes + " minutes but timeMinutes says " +
      recipe.timeMinutes);
  if (recipe.timeMinutes && recipe.timeMinutes > 20 && stepMinutes === 0 &&
      (baked || contains(txt, SIMMER_WORDS)))
    warnings.push("cooking described with no duration in the steps");

  /* 5. Total volume has to be plausible for the number of servings. */
  const total = recipe.ingredients.reduce(function (s, u) { return s + toMl(u, catalogue); }, 0);
  /* "500 ml" is not 500 servings: a number counts only when a serving
   * word follows it, never a volume unit. */
  /* Yield words, both languages. A partner feed may say "10 galettes" where
   * ours says "10 patties" — both have to be recognised as piece yields. */
  const mp = /(\d+)\s*(servings?|portions?|muffins?|patties?|galettes?|nuggets?|croquettes?|meatballs?|boulettes?|bars?|barres?|cookies?|biscuits?|cr[eê]pes?|glasses?|verres?|loaf|loaves|pains?|slices?|parts?|bites?|boules?|mini)/i
    .exec(recipe.servings || "");
  const nPortions = mp ? Number(mp[1]) : null;
  /* A meatball is not a serving: piece yields have their own scale, or the
   * check cries wolf on every recipe. */
  const inPieces = mp ? !/portions?|parts?/i.test(mp[2]) : false;
  if (nPortions && total > 0) {
    const perUnit = total / nPortions;
    const min = inPieces ? 15 : 90;
    const max = inPieces ? 300 : 800;
    const unitWord = inPieces ? "piece" : "portion";
    if (perUnit < min) errors.push("total volume very low for " + nPortions + " " + unitWord + "s (" +
      Math.round(perUnit) + " ml/" + unitWord + ")");
    else if (perUnit > max) warnings.push("high volume: " + Math.round(perUnit) + " ml/" + unitWord);
  }

  /* 6. A raw protein has to be cooked somewhere. */
  const rawProteins = recipe.ingredients.filter(function (u) {
    return rolesOf(u, catalogue).indexOf("protein") !== -1 &&
      ["chicken", "ground_turkey", "white_fish", "salmon", "shrimp"].indexOf(u.id) !== -1;
  });
  /* Bilingual on purpose: partner feeds still arrive in French. */
  const COOKING = /cook|bak|roast|broil|sear|brown|saut|fry|steam|grill|simmer|boil|poach|stir-fry|heat|warm|oven|cui[ts]?|cuire|cuisson|dor[ei]|saisi|mijot|enfourn|au four|po[êe]l|r[ôo]tir|vapeur|revenir|revenu|rissol|chauff|bouill|fr[ée]mi|[ée]bullition|braiser|sauter/;
  if (rawProteins.length && !COOKING.test(txtNorm))
    errors.push("raw protein with no cooking step");

  /* 7. A few steps, and not sentence fragments. */
  if ((recipe.steps || []).length < 3)
    warnings.push("fewer than 3 steps — usually too few to follow");
  (recipe.steps || []).forEach(function (e, i) {
    if (!/[.!?]$/.test(String(e).trim())) warnings.push("step " + (i + 1) + " has no final punctuation");
  });

  return { ok: errors.length === 0, errors: errors, warnings: warnings,
           measures: { liquid: liquid, absorbent: absorbent, totalMl: total, stepMinutes: stepMinutes } };
}

module.exports = { verify: verify, toMl: toMl, contains: contains,
                   OVEN_WORDS: OVEN_WORDS, REST_WORDS: REST_WORDS };
