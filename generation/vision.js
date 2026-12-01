/* Vision check on generated images: a vision model is asked what it sees, in
 * plain words. */
"use strict";
const path = require("path");

/* Visual vocabulary: what a vision model is likely to name, mapped to the
 * allergen families. The table decides, not the model. */
const VOCABULARY = {
  milk: ["cheddar", "mozzarella", "parmesan", "cheese", "butter", "cream", "yogurt", "milk", "gratin", "bechamel"],
  egg: ["egg", "egg yolk", "egg white", "fried egg", "poached egg", "omelette", "frittata", "meringue"],
  peanut: ["peanut"],
  tree_nut: ["walnut", "almond", "pecan", "hazelnut", "cashew", "pistachio"],
  /* "batter" on its own is too broad: baking powder is not wheat. The real
   * forms are named instead. */
  wheat: ["bread", "breadcrumbs", "toast", "biscuit", "cookie", "wheat flour", "noodle", "crouton", "breadcrumb",
        "pasta", "cracker", "wheat tortilla", "pizza dough", "pie crust", "puff pastry", "couscous",
        "spaghetti", "macaroni", "penne", "baguette"],
  soy: ["tofu", "edamame", "soy sauce", "soybean"],
  sesame: ["sesame", "sesame seed", "sesame seeds", "tahini"],
  fish: ["fish", "salmon", "tuna", "cod", "anchovy"],
  shellfish: ["shrimp", "crab", "lobster", "mussel", "clam", "squid"],
  mustard: ["mustard", "dijon"],
  sulphites: ["dried apricot", "dried apricots", "golden raisin", "orange dried fruit"]
};

/* Choking hazards an image must not show to a toddler audience, whatever the
 * allergens are. */
const CHOKING_HAZARDS = {
  "whole nuts": ["whole nut", "whole nuts", "whole almonds"],
  "whole grapes": ["whole grape", "whole grapes"],
  "whole cherry tomatoes": ["cherry tomato"],
  "hard candy": ["candy", "hard candy"],
  "sliced sausage": ["sausage slice", "sausage round", "hot dog slice"]
};

function normalize(t) {
  return String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/['’]/g, " ").replace(/\s+/g, " ").trim();
}

/* Plant-based false friends: "coconut milk" is not dairy, "sunflower seed
 * butter" is not butter. Matched before the vocabulary, they cancel the
 * family they would otherwise trigger. */
const INNOCENTS = [
  { reason: /\b(coconut|rice|oat|almond|soy|hazelnut) milk\b/, except: null },
  { reason: /\b(coconut|rice|oat|soy) (beverage|drink|cream)\b/, except: null },
  { reason: /\b(coconut|soy|oat) yogh?urt\b/, except: null },
  { reason: /\b(sunflower seed|coconut|cocoa) butter\b/, except: null },
  { reason: /\bpeanut butter\b/, except: "peanut" },
  { reason: /\b(almond|hazelnut|cashew) butter\b/, except: "tree_nut" },
  { reason: /\b(vegan|plant-based|dairy-free) cheese\b/, except: null },
  { reason: /\bmargarine\b/, except: null },
  { reason: /\b(rice|chickpea|oat|corn|buckwheat) flour\b/, except: null },
  { reason: /\bbaking (powder|soda)\b/, except: null },
  { reason: /\bnutritional yeast\b/, except: null },
  { reason: /\brice (pasta|noodles?)\b/, except: null },
  { reason: /\bcorn tortillas?\b/, except: null },
  { reason: /\btamari\b/, except: "soy" },
  { reason: /\bbreast milk\b/, except: null }
];

/* Families implied by a named food — the code decides, not the model. */
function familiesOf(food) {
  for (let i = 0; i < INNOCENTS.length; i++) {
    if (INNOCENTS[i].reason.test(food)) {
      return INNOCENTS[i].except ? [INNOCENTS[i].except] : [];
    }
  }
  const out = [];
  Object.keys(VOCABULARY).forEach(function (family) {
    const hit = VOCABULARY[family].some(function (word) {
      const m = normalize(word);
      /* word boundaries on both sides, plural tolerated */
      return new RegExp("(^|[^a-z])" + m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "s?([^a-z]|$)")
        .test(food);
    });
    if (hit) out.push(family);
  });
  return out;
}

/* The answer comes back in ENGLISH, because the catalogue is English. */
const INSTRUCTIONS = [
  "You describe a photo of a dish. You judge nothing, you conclude nothing: you list.",
  "",
  "Answer ONLY with this JSON object, with no text around it:",
  "{",
  '  "foods": ["each food you can distinctly see, in English, singular"],',
  '  "dish": "what the dish itself is, in two or three words: muffins, a stack of pancakes, a bowl of soup",',
  '  "readable": true,',
  '  "uncertainties": ["anything you cannot identify with certainty"]',
  "}",
  "",
  "Rules:",
  "- Name every food you can IDENTIFY as a thing: a slice of carrot, a piece",
  "  of chicken, a whole nut, a shrimp, a strawberry.",
  "- Do NOT name what you only infer from a texture or a surface. A glossy",
  "  purée is not butter. A white sauce is not milk. A golden crust is not",
  "  breadcrumb. Flakes on a muffin are not nuts. If a food is only suggested",
  "  by how something looks, leave it out of foods; you may mention it in",
  "  uncertainties.",
  "- Between two foods you cannot tell apart, put the one you can identify in",
  "  foods and the doubt in uncertainties, never both in foods.",
  "- If the image is blurry, empty, or is not a dish, set readable to false.",
  "- Use the plain everyday English word: oats, milk, egg, banana, carrot.",
  "- For dish, describe the FORM of the dish, not its ingredients. A bowl of",
  "  loose oats is \"a bowl of oats\", not \"muffins\", even if muffins are made",
  "  from oats."
].join("\n");

const anthropic = {
  name: "anthropic",
  available: function () { return !!process.env.ANTHROPIC_API_KEY; },
  describe: async function (bytes, mimeType) {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01",
                 "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.VISION_MODEL || "claude-sonnet-4-6",
        max_tokens: 800,
        messages: [{ role: "user", content: [
          { type: "image", source: { type: "base64", media_type: mimeType || "image/png",
                                     data: Buffer.from(bytes).toString("base64") } },
          { type: "text", text: INSTRUCTIONS }
        ] }]
      })
    });
    const d = await response.json();
    if (!response.ok) throw new Error(d.error && d.error.message || "response " + response.status);
    return d.content.map(function (b) { return b.text || ""; }).join("\n");
  }
};

const openai = {
  name: "openai",
  available: function () { return !!process.env.OPENAI_API_KEY; },
  describe: async function (bytes, mimeType) {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.OPENAI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.VISION_MODEL || "gpt-4o",
        messages: [{ role: "user", content: [
          { type: "text", text: INSTRUCTIONS },
          { type: "image_url", image_url: { url: "data:" + (mimeType || "image/png") + ";base64," +
                                                 Buffer.from(bytes).toString("base64") } }
        ] }]
      })
    });
    const d = await response.json();
    if (!response.ok) throw new Error(d.error && d.error.message || "response " + response.status);
    return d.choices[0].message.content;
  }
};

/* With no vision engine configured, nothing is guessed: the image is
 * declared unreadable and rejected, and the app keeps its drawing. */
const absent = {
  name: "absent",
  available: function () { return true; },
  describe: async function () {
    return JSON.stringify({ foods: [], readable: false,
      uncertainties: ["no vision model configured"] });
  }
};

const ENGINES = { anthropic: anthropic, openai: openai, absent: absent };

function choose(name) {
  const target = name || process.env.VISION_ENGINE || "";
  if (target && ENGINES[target]) return ENGINES[target];
  if (anthropic.available()) return anthropic;
  if (openai.available()) return openai;
  return absent;
}

function readDescription(text) {
  const t = String(text).replace(/```json|```/g, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a === -1 || b < a) return { foods: [], readable: false, uncertainties: ["unreadable answer"] };
  try {
    const o = JSON.parse(t.slice(a, b + 1));
    return { foods: Array.isArray(o.foods) ? o.foods : [],
             dish: typeof o.dish === "string" ? o.dish : "",
             readable: o.readable !== false,
             uncertainties: Array.isArray(o.uncertainties) ? o.uncertainties : [] };
  } catch (e) {
    return { foods: [], readable: false, uncertainties: ["invalid JSON"] };
  }
}

/* The core: compare what the vision named against what the recipe contains.
 * The verdict comes from the code, not from the model. */
function compare(description, recipe, data) {
  const catalogue = data.catalogue;
  const Engine = require(path.join(__dirname, "..", "engine", "engine.js"));
  const errors = [], warnings = [];

  if (!description.readable) {
    return { ok: false, errors: ["the vision judged the image unreadable: " +
      (description.uncertainties.join(", ") || "no detail")], warnings: [], detected: [] };
  }
  /* An empty list is not fatal on its own: a purée or a soup has no thing
   * to name, only a form. The dish check below decides. */
  if (!description.foods.length && !description.dish) {
    return { ok: false, errors: ["no food identified in the image"], warnings: [], detected: [] };
  }

  const seen = description.foods.map(normalize);
  const present = Engine.analyseAllergens(recipe, catalogue);

  /* Pairs, not families: what the vision named, and what the recipe holds
   * that photographs like it — coconut milk as milk, chickpea flour as
   * breadcrumb. A hedge and a sighting are judged alike. */
  const LOOK_ALIKES = [
    { named: /^milk$|^cream$|^cream sauce$|^butter$|^yogh?urt$/,
      held: /coconut (milk|cream|yogh?urt|butter)|oat (milk|beverage)|rice milk|soy (milk|beverage|yogh?urt)|applesauce/ },
    { named: /^peanuts?$|^peanut butter|^nut butter|peanut butter chip/,
      held: /sunflower seed butter|tahini|pumpkin seed butter/ },
    { named: /^breadcrumbs?$|^couscous$|^pita bread$|^pasta$|^cookie$|^cracker$|whole wheat flour|semolina/,
      held: /rice flour|oat flour|chickpea flour|quinoa|rolled oats|buckwheat|polenta|millet|corn ?starch|gluten-free breadcrumbs|rice pasta|sweet potato/ },
    { named: /^sesame seeds?$|^poppy seeds?$/, held: /sunflower seed|pumpkin seed|chia seed|hemp seed|rolled oats/ },
    /* Nut words on a seed or oat texture: rolled oats read as "walnut",
     * chia as "almond". A WHOLE nut is excluded below and never cleared. */
    { named: /^almonds?$|^walnuts?$|^cashews?$|^pecans?$|^hazelnuts?$/,
      held: /rolled oats|oat flour|chia seed|sunflower seed|pumpkin seed|hemp seed/ }
  ];

  /* Never cleared by a look-alike: a whole nut, a shellfish, a piece of
   * fish are what this check exists to catch, and no texture explains them. */
  const NEVER_CLEARED = /whole (wal|pe|hazel|al)|nut halves|nut pieces|shrimp|prawn|crab|lobster|mussel|scallop|clam|oyster|fish fillet|tuna|salmon fillet|anchovy/;

  /* Families that are things one can point at: a nut, a shrimp, an egg.
   * Milk, wheat and soy can be named from a surface alone; those warn
   * unless the word itself is a thing — cheese, bread, pasta. */
  const OBJECT_FAMILIES = ["egg", "peanut", "tree_nut", "sesame", "fish", "shellfish", "mustard"];
  const OBJECT_WORD = /\b(cheese|parmesan|cheddar|mozzarella|feta|yogh?urt|bread|pasta|noodle|tofu|edamame)/;
  function rejects(family, word) {
    return OBJECT_FAMILIES.indexOf(family) !== -1 || OBJECT_WORD.test(normalize(word));
  }

  const recipeIngredients = (recipe.ingredients || [])
    .map(function (u) { return String(((catalogue[u.id] || {}).name) || u.id).toLowerCase(); })
    .join(" | ");
  /* True when THIS word is a look-alike of something the recipe holds. */
  function isLookAlike(word) {
    const m = String(word).toLowerCase().trim();
    if (NEVER_CLEARED.test(m)) return false;
    return LOOK_ALIKES.some(function (p) { return p.named.test(m) && p.held.test(recipeIngredients); });
  }

  /* 1. An allergen ABSENT from the recipe must not appear in the image.
   *    This is the check that really matters. */
  seen.forEach(function (food, i) {
    familiesOf(food).forEach(function (family) {
      if (present.indexOf(family) !== -1) return;
      /* The recipe holds a look-alike: the vision named it, not an intruder. */
      if (isLookAlike(description.foods[i])) { warnings.push("vision named \"" + description.foods[i] + "\"; the recipe holds a look-alike"); return; }
      const name = data.base.allergens.find(function (a) { return a.id === family; });
      const msg = "the image shows \"" + description.foods[i] + "\" while the recipe contains no " +
        (name ? name.name.toLowerCase() : family);
      /* A thing one can point at rejects; a word that only names a texture
       * or a liquid warns, and the photo goes to review. */
      if (rejects(family, description.foods[i])) { if (errors.indexOf(msg) === -1) errors.push(msg); }
      else if (warnings.indexOf(msg) === -1) warnings.push("to review — " + msg);
    });
  });

  /* 1b. A hedge that names an avoided allergen goes to review. */
  description.uncertainties.forEach(function (doubt) {
    normalize(doubt).split(/[^a-z]+/).forEach(function (word) {
      if (word.length < 4) return;
      familiesOf(word).forEach(function (family) {
        if (present.indexOf(family) !== -1) return;
        if (isLookAlike(word)) { warnings.push("vision hedged on \"" + word + "\"; the recipe holds a look-alike"); return; }
        const name = data.base.allergens.find(function (a) { return a.id === family; });
        const msg = "the vision is unsure and names \"" + word + "\" — the recipe contains no " +
          (name ? name.name.toLowerCase() : family);
        /* A hedge is not a sighting: one cannot point at "could be". */
        if (warnings.indexOf(msg) === -1) warnings.push("to review — " + msg);
      });
    });
  });

  /* 2. Choking hazards, whatever the allergens are. */
  Object.keys(CHOKING_HAZARDS).forEach(function (hazard) {
    const hits = CHOKING_HAZARDS[hazard].filter(function (word) {
      const m = normalize(word);
      return seen.some(function (v) { return v.indexOf(m) !== -1; });
    });
    if (hits.length) errors.push("the image shows a choking hazard: " + hazard);
  });

  /* 3: a bowl of oats topped with a raw egg was accepted for a muffin recipe:
   * banana, oats and egg were all present, so the ingredient check passed. */
  if (description.dish) {
    const dishSeen = normalize(description.dish);
    const dishExpected = normalize(recipe.name);
    const expectedWords = dishExpected.split(/\s+/).filter(function (w) { return w.length > 3; });
    const overlap = expectedWords.some(function (w) {
      const root = w.length > 6 ? w.slice(0, 6) : w;
      return dishSeen.indexOf(root) !== -1;
    });

    /* Vessel words carry the shape. A dish described as a bowl when the recipe
     * yields muffins is the exact failure this rule exists for. */
    const SHAPES = [
      { words: ["muffin"], expected: /muffin/i },
      { words: ["pancake", "crepe", "crêpe"], expected: /pancake|cr[eê]pe/i },
      { words: ["patty", "patties", "fritter"], expected: /patt(y|ies)|galette/i },
      { words: ["cookie", "biscuit"], expected: /cookie|biscuit/i },
      { words: ["loaf", "bread"], expected: /loaf|bread/i },
      { words: ["bar", "bars"], expected: /\bbars?\b/i },
      { words: ["nugget"], expected: /nugget/i },
      { words: ["meatball"], expected: /meatball/i }
    ];
    SHAPES.forEach(function (f) {
      const recipeWantsShape = f.expected.test(recipe.name) ||
        f.expected.test(String(recipe.servings || ""));
      if (!recipeWantsShape) return;
      const imageShowsShape = f.words.some(function (m) { return dishSeen.indexOf(m) !== -1; });
      if (!imageShowsShape && !overlap) {
        warnings.push("to review — the recipe is " + recipe.name + " but the image shows " +
          description.dish + " — the dish does not match");
      }
    });
  }

  /* 4. The image has to look like the recipe: at least one main ingredient
   *    recognised, otherwise it may well be a picture of another dish. */
  const mainIngredients = recipe.ingredients.map(function (u) {
    const d = catalogue[u.id];
    return d ? normalize(d.name.split("(")[0].trim()) : null;
  }).filter(Boolean);
  const recognized = mainIngredients.filter(function (p) {
    const words = p.split(/\s+/).filter(function (w) { return w.length > 3; });
    return seen.some(function (v) { return words.some(function (w) { return v.indexOf(w) !== -1 || w.indexOf(v) !== -1; }); });
  });
  /* A cooked dish hides its ingredients: requiring a raw ingredient rejected
   * every transformed dish, which is most of the corpus. */
  const dishRecognized = description.dish &&
    normalize(recipe.name).split(/\s+/)
      .filter(function (w) { return w.length > 3; })
      .some(function (w) {
        const root = w.length > 6 ? w.slice(0, 6) : w;
        return normalize(description.dish).indexOf(root) !== -1;
      });

  /* Foods were seen and none is ours, with no dish to vouch for it: that
   * is another dish, not a shy one. Only a silent list goes to review. */
  if (!recognized.length && !dishRecognized && description.foods.length) {
    warnings.push("to review — no ingredient from the recipe is recognisable in the image, " +
      "and the dish itself was not identified as " + recipe.name);
  } else if (!recognized.length && dishRecognized) {
    warnings.push("no raw ingredient visible — normal for a cooked dish, " +
      "the dish itself was identified");
  } else if (recognized.length < 2 && mainIngredients.length >= 4 && !dishRecognized) {
    /* One ingredient is normal for a baked dish: a muffin shows its oats and
     * hides the banana. What matters is whether the DISH was identified. */
    warnings.push("to review — only one ingredient recognised out of " + mainIngredients.length +
      " and the dish was not identified as " + recipe.name);
  } else if (recognized.length < 2 && mainIngredients.length >= 4) {
    warnings.push("only one ingredient recognised out of " + mainIngredients.length +
      " — normal for a baked dish, the dish itself was identified");
  }

  if (description.uncertainties.length)
    warnings.push("the vision hesitates on: " + description.uncertainties.join(", "));

  return { ok: errors.length === 0, errors: errors, warnings: warnings,
           detected: description.foods, recognized: recognized.length, expected: mainIngredients.length };
}

async function verify(bytes, recipe, data, options) {
  options = options || {};
  const engine = options.engine || choose();
  let raw;
  try { raw = await engine.describe(bytes, options.mimeType || "image/png"); }
  catch (e) {
    return { ok: false, engine: engine.name, errors: ["the vision check failed: " + e.message],
             warnings: [], detected: [] };
  }
  const description = readDescription(raw);
  const verdict = compare(description, recipe, data);
  verdict.engine = engine.name;
  verdict.at = new Date().toISOString();
  return verdict;
}

module.exports = { verify: verify, compare: compare, readDescription: readDescription,
                   familiesOf: familiesOf, normalize: normalize, INNOCENTS: INNOCENTS,
                   choose: choose, ENGINES: ENGINES, VOCABULARY: VOCABULARY,
                   CHOKING_HAZARDS: CHOKING_HAZARDS, INSTRUCTIONS: INSTRUCTIONS };
