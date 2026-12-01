/* Substitution engine — the only place that decides anything: zero
 * dependencies, UMD, runs identically in Node, a browser and JavaScriptCore. */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ---------- helpers ---------- */

  function roleOf(usage, def) {
    return usage.role || (def && def.roles && def.roles[0]) || "other";
  }

  function intersection(a, b) {
    return a.filter(function (x) { return b.indexOf(x) !== -1; });
  }

  /* Allergen families present in a list of ingredient usages, derived from the
   * catalogue — never read off an external label. */
  function allergensOf(usages, catalogue) {
    var seen = {};
    usages.forEach(function (u) {
      if (u.status === "omitted" || u.status === "blocked") return;
      var id = u.to || u.id;
      var def = catalogue[id];
      if (!def) return;
      def.allergens.forEach(function (a) { seen[a] = true; });
    });
    return Object.keys(seen).sort();
  }

  function analyseAllergens(recipe, catalogue) {
    return allergensOf(recipe.ingredients, catalogue);
  }

  /* Brings the step text in line with the adapted ingredient list: a swapped
   * ingredient takes its replacement's name, an omitted one is marked as
   * left out. Longest name first, so "cow's milk" is matched before "milk". */
  function rewriteSteps(steps, ingredients) {
    if (!steps || !steps.length) return steps;

    var changed = ingredients
      .filter(function (i) { return (i.status === "swapped" && i.toName) || i.status === "omitted"; })
      .sort(function (a, b) { return b.name.length - a.name.length; });
    if (!changed.length) return steps;

    return steps.map(function (step) {
      var text = typeof step === "string" ? step : step.text;
      if (!text) return step;

      changed.forEach(function (i) {
        var mention = mentionOf(i.name, text);
        if (!mention) return;
        text = text.replace(mention, function (found) {
          if (i.status === "omitted") return found + " (left out)";
          /* A name that opens a sentence stays capitalised. */
          return found[0] === found[0].toUpperCase()
            ? i.toName.charAt(0).toUpperCase() + i.toName.slice(1)
            : i.toName.charAt(0).toLowerCase() + i.toName.slice(1);
        });
      });

      return typeof step === "string" ? text : Object.assign({}, step, { text: text });
    });
  }

  /* How a step names an ingredient: the full catalogue name when the text has
   * it, otherwise its head noun with any leading words of the name, so
   * "peanut butter" is matched whole. Plurals are allowed. */
  function mentionOf(name, text) {
    var full = new RegExp("\\b" + escapeRegExp(name) + "s?\\b", "gi");
    if (full.test(text)) { full.lastIndex = 0; return full; }
    var head = headNoun(name);
    if (!head) return null;
    return new RegExp("\\b(?:" + wordsBefore(name, head) + "\\s+)?" + escapeRegExp(head) + "s?\\b", "gi");
  }

  /* "Cow's milk" -> "milk". Skips words that are too generic to match safely. */
  function headNoun(name) {
    var words = String(name).toLowerCase().split(/[\s']+/).filter(Boolean);
    var last = words[words.length - 1];
    if (!last || last.length < 3) return null;
    if (["oil", "water", "salt", "sugar", "powder"].indexOf(last) !== -1) return null;
    return last;
  }

  /* The words that sit before the head noun, as an alternation: for
   * "Peanut butter" and head "butter", this yields "peanut". */
  function wordsBefore(name, head) {
    var words = String(name).toLowerCase().split(/[\s']+/).filter(Boolean);
    var before = words.slice(0, words.lastIndexOf(head)).filter(function (m) {
      return m.length > 2;
    });
    return before.length ? before.map(escapeRegExp).join("|") : "";
  }

  function escapeRegExp(t) {
    return String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /* Everything a parent buys for one batch, already adapted: no milk on the
   * list, fortified soy beverage instead, with the swap noted so they know
   * why when they are standing in front of the shelf. */
  function shoppingList(recipes, options, data) {
    var catalogue = data.catalogue;
    var lines = {};

    recipes.forEach(function (recipe) {
      var adapted = adaptRecipe(recipe, options, data);

      adapted.ingredients.forEach(function (ing) {
        if (ing.status === "omitted") return;

        var name = ing.toName || ing.name;
        var key = name.toLowerCase();

        if (!lines[key]) {
          var def = catalogue && catalogue[ing.to || ing.id];
          lines[key] = {
            name: name,
            aisle: aisleFor(ing, catalogue),
            /* A pantry staple: salt, oil, baking powder. Listed apart, and not
             * counted as something to buy. */
            staple: !!(def && def.staple),
            quantities: [],
            recipes: [],
            replaces: ing.status === "swapped" ? ing.name : null
          };
        }

        var line = lines[key];
        if (line.recipes.indexOf(recipe.name) === -1) {
          line.recipes.push(recipe.name);
        }

        /* qty arrives as a bare number from the published batches and as
         * { value } from the local corpus. Accept both rather than depending
         * on which path loaded the recipe. */
        var value = typeof ing.qty === "number" ? ing.qty
                   : (ing.qty && ing.qty.value) || 0;
        if (value) {
          var unit = ing.unit || "";
          var existing = null;
          for (var i = 0; i < line.quantities.length; i++) {
            if (line.quantities[i].unit === unit) { existing = line.quantities[i]; break; }
          }
          if (existing) existing.value += value;
          else line.quantities.push({ value: value, unit: unit });
        }
      });
    });

    var output = [];
    for (var k in lines) { if (lines.hasOwnProperty(k)) output.push(lines[k]); }

    return output.sort(function (a, b) {
      if (a.aisle !== b.aisle) {
        return AISLE_ORDER.indexOf(a.aisle) - AISLE_ORDER.indexOf(b.aisle);
      }
      return a.name.localeCompare(b.name);
    });
  }

  /* A parent walks a store by section, so a list ordered any other way costs
   * them laps. The aisle comes from the ingredient's own role in the
   * catalogue — no new data to maintain. */
  var AISLE_ORDER = ["produce", "protein", "refrigerated", "pantry", "frozen", "other"];

  var AISLE_BY_ROLE = {
    vegetable: "produce", fruit: "produce",
    protein: "protein",
    dairy: "refrigerated", liquid: "refrigerated",
    flour: "pantry", binder: "pantry", sweetener: "pantry",
    seasoning: "pantry", fat: "pantry", leavening: "pantry", topping: "pantry"
  };

  function aisleFor(ing, catalogue) {
    var id = ing.to || ing.id;
    var def = catalogue && catalogue[id];
    var roles = (def && def.roles) || [];
    for (var i = 0; i < roles.length; i++) {
      if (AISLE_BY_ROLE[roles[i]]) return AISLE_BY_ROLE[roles[i]];
    }
    return "other";
  }

  /* Texture stage that applies to a given age. */
  function stageFor(ageMonths, base) {
    for (var i = 0; i < base.stages.length; i++) {
      var s = base.stages[i];
      if (ageMonths >= s.min && ageMonths <= s.max) return s;
    }
    return base.stages[base.stages.length - 1];
  }

  /* First age rule that applies to an ingredient at a given age. Rules are
   * ordered youngest bracket first in base.ageRules; the first match wins. */
  function ageRuleFor(id, ageMonths, base) {
    for (var i = 0; i < base.ageRules.length; i++) {
      var r = base.ageRules[i];
      if (r.target === id && ageMonths < r.beforeMonths) return r;
    }
    return null;
  }

  /* Substitution rule for (ingredient, role). */
  function ruleFor(id, role, substitutions) {
    for (var i = 0; i < substitutions.length; i++) {
      var r = substitutions[i];
      if (r.target === id && r.role === role) return r;
    }
    return null;
  }

  /* Deterministic pick of a substitute: the first option in the table that
   * (1) introduces no avoided allergen, (2) meets its own minimum age, (3) is
   * not itself blocked at that age with no way out. */
  function chooseSubstitute(rule, avoidedAllergens, ageMonths, catalogue, base) {
    if (!rule) return null;
    for (var i = 0; i < rule.options.length; i++) {
      var o = rule.options[i];
      if (o.minAgeMonths > ageMonths) continue;
      if (o.id === "_omit") return o;
      var def = catalogue[o.id];
      if (!def) continue;
      if (intersection(def.allergens, avoidedAllergens).length > 0) continue;
      var ageRule = ageRuleFor(o.id, ageMonths, base);
      if (ageRule && ageRule.action.type === "block") continue;
      return o;
    }
    return null;
  }

  /* The substitute's own quantity, read from its ratio: a count becomes a
   * measure ("60 ml per egg"), a rate scales ("15 ml per 30 g"), a share
   * applies ("half the amount"). The first amount is the substitute's. */
  function measure(item) {
    var qty = typeof item.qty === "number" ? item.qty : (item.qty && item.qty.value);
    if (!(qty > 0)) return;
    var ratio = String(item.ratio || "");
    var perItem = /^(\d+(?:\.\d+)?) (ml|g)\b.*? per (?:(\d+) )?(?!(?:ml|g)\b)[a-z]+(?:,.*)?$/i.exec(ratio);
    if (item.unit === "unit" && perItem) {
      return setQuantity(item, qty * Number(perItem[1]) / Number(perItem[3] || 1), perItem[2]);
    }
    var rate = /^(\d+(?:\.\d+)?) (ml|g) per (\d+(?:\.\d+)?) (ml|g)\b/i.exec(ratio);
    if (rate && item.unit === rate[4]) {
      return setQuantity(item, qty * Number(rate[1]) / Number(rate[3]), rate[2]);
    }
    if (rate) {
      /* Grams against millilitres: no honest number, so the ratio carries
       * the recipe's own amount and the parent measures. */
      item.ratio = ratio + " \u2014 the recipe uses " + qty + " " + item.unit + " of " + item.name.toLowerCase();
      item.qty = "";
      item.unit = "";
      return;
    }
    var percent = /^(\d+)% of\b/i.exec(ratio);
    var share = percent ? Number(percent[1]) / 100
              : /^half\b/i.test(ratio) ? 1 / 2
              : /^one third\b/i.test(ratio) ? 1 / 3 : null;
    if (share) setQuantity(item, qty * share, item.unit);
  }

  function setQuantity(item, value, unit) {
    item.qty = Math.max(1, Math.round(value));
    item.unit = unit;
  }

  /* ---------- main function ---------- */

  /* adaptRecipe(recipe, { allergens: [...], ageMonths: n }, data), with
   * data = { catalogue, substitutions, base }: every ingredient with the
   * origin of its decision, graded alerts, the texture and the steps. */
  function adaptRecipe(recipe, options, data) {
    var avoided = (options.allergens || []).slice().sort();
    var ageMonths = options.ageMonths;
    var catalogue = data.catalogue;
    var base = data.base;

    var result = {
      id: recipe.id,
      name: recipe.name,
      status: "as_is",          /* as_is | adapted | not_adaptable */
      swapCount: 0,
      ingredients: [],
      alerts: [],
      texture: stageFor(ageMonths, base),
      steps: recipe.steps
    };

    if (ageMonths < recipe.minAgeMonths) {
      result.alerts.push({
        level: "caution",
        message: "This recipe is written for " + recipe.minAgeMonths + " months and up — texture and shape need rethinking below that age."
      });
    }

    /* An ingredient the catalogue does not know carries unknown allergens, so
     * the recipe cannot be called safe. The validator refuses these upstream;
     * this is the second line, for a corrupt file or a future import. */
    var unknown = (recipe.ingredients || []).filter(function (u) {
      return !catalogue[u.to || u.id];
    });
    if (unknown.length) {
      result.status = "not_adaptable";
      result.alerts.push({
        level: "blocking",
        message: "This recipe uses an ingredient the safety tables do not know: " +
                 unknown.map(function (u) { return u.to || u.id; }).join(", ") + "."
      });
      return result;
    }

    recipe.ingredients.forEach(function (usage) {
      var def = catalogue[usage.id];
      var role = roleOf(usage, def);
      var item = {
        id: usage.id,
        name: def ? def.name : usage.id,
        qty: usage.qty,
        unit: usage.unit,
        role: role,
        status: "kept"
      };
      if (def && def.note) item.ingredientNote = def.note;

      /* 1 — allergen conflict on the original ingredient */
      var conflict = def ? intersection(def.allergens, avoided) : [];
      if (conflict.length > 0) {
        var rule = ruleFor(usage.id, role, data.substitutions);
        var choice = chooseSubstitute(rule, avoided, ageMonths, catalogue, base);
        if (!choice) {
          item.status = "blocked";
          item.reason = "Contains: " + conflict.join(", ");
          result.status = "not_adaptable";
          result.alerts.push({
            level: "blocking",
            message: "No safe substitute for " + item.name + " (" + conflict.join(", ") + ") at this age."
          });
        } else if (choice.id === "_omit") {
          item.status = "omitted";
          item.reason = "Contains: " + conflict.join(", ");
          item.ratio = choice.ratio;
          result.swapCount++;
        } else {
          var defSub = catalogue[choice.id];
          item.status = "swapped";
          item.to = choice.id;
          item.toName = defSub.name;
          item.ratio = choice.ratio;
          item.reason = "Contains: " + conflict.join(", ");
          if (choice.note) item.substituteNote = choice.note;
          if (defSub.note) item.ingredientNote = defSub.note;
          result.swapCount++;
        }
      }

      /* 2 — age rules on the FINAL ingredient (original or substitute) */
      if (item.status !== "blocked") {
        var finalId = item.to || item.id;
        var ageRule = (item.status === "omitted") ? null : ageRuleFor(finalId, ageMonths, base);
        if (ageRule) {
          if (ageRule.action.type === "swap") {
            var defSwap = catalogue[ageRule.action.to];
            var swapConflict = intersection(defSwap.allergens, avoided);
            if (swapConflict.length > 0) {
              item.status = "blocked";
              result.status = "not_adaptable";
              result.alerts.push({
                level: "blocking",
                message: item.name + " should be avoided before " + ageRule.beforeMonths +
                  " months, and its replacement (" + defSwap.name + ") contains: " + swapConflict.join(", ") + "."
              });
            } else {
              item.status = "swapped";
              item.to = ageRule.action.to;
              item.toName = defSwap.name;
              item.ratio = ageRule.action.ratio;
              item.reason = ageRule.reason;
              result.swapCount++;
              result.alerts.push({ level: "info", message: item.name + " -> " + defSwap.name + ": " + ageRule.reason + "." });
            }
          } else if (ageRule.action.type === "prep") {
            item.prep = ageRule.action.note;
            result.alerts.push({
              level: "safety",
              message: item.name + " — " + ageRule.reason + ". " + ageRule.action.note + "."
            });
          } else {
            item.status = "blocked";
            result.status = "not_adaptable";
            result.alerts.push({
              level: "blocking",
              message: item.name + " should be avoided before " + ageRule.beforeMonths + " months: " + ageRule.reason + "."
            });
          }
        }
      }

      if (item.status === "swapped") measure(item);
      result.ingredients.push(item);
    });

    if (result.status !== "not_adaptable" && result.swapCount > 0) {
      result.status = "adapted";
    }

    /* Checkable invariant: the allergens derived from the result never
     * intersect the avoided list, except when status is not_adaptable. */
    result.remainingAllergens = allergensOf(result.ingredients, catalogue);
    /* The steps as written stay available beside the adapted ones. */
    result.stepsOriginal = recipe.steps;
    result.steps = rewriteSteps(recipe.steps, result.ingredients);

    return result;
  }

  return {
    analyseAllergens: analyseAllergens,
    adaptRecipe: adaptRecipe,
    shoppingList: shoppingList,
    stageFor: stageFor,
    ageRuleFor: ageRuleFor,
    chooseSubstitute: chooseSubstitute,
    allergensOf: allergensOf
  };
});
