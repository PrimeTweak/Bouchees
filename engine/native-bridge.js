/* The engine's surface for the native app: every function takes and returns
 * JSON text, so JavaScriptCore only ever passes strings. */
"use strict";

var BRIDGE = (function () {

  var data = null;   /* { catalogue, substitutions, base, lexicon } */

  function required() {
    if (!data) throw new Error("bridge: data not loaded");
    return data;
  }

  /* Lower case, no accents, ligatures spelled out: "Œufs" reads "oeufs". */
  function stripAccents(t) {
    return String(t || "").toLowerCase()
      .replace(/\u0153/g, "oe").replace(/\u00e6/g, "ae")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  function flatten(t) {
    return stripAccents(t).replace(/['\u2019\u2013-]/g, " ").replace(/\s+/g, " ").trim();
  }
  function allergenName(id) {
    var a = required().base.allergens.find(function (x) { return x.id === id; });
    return a ? a.name.toLowerCase() : id;
  }
  function joinEn(t) {
    if (t.length < 2) return t.join("");
    return t.slice(0, -1).join(", ") + " and " + t[t.length - 1];
  }

  /* The profile as Swift sends it: { ageMonths, allergens }. A missing age
   * stops the call, so an age rule is never skipped in silence. */
  function engineProfile(jsonProfile) {
    var p = JSON.parse(jsonProfile) || {};
    if (typeof p.ageMonths !== "number" || !isFinite(p.ageMonths)) {
      throw new Error("bridge: profile without ageMonths");
    }
    return { allergens: p.allergens || [], ageMonths: p.ageMonths };
  }

  /* Splits a label into what the product contains and what it only warns
   * about. A warning runs to the end of its sentence or to the next
   * "contains" statement, whichever comes first. */
  function segment(text) {
    var t = String(text || "");

    /* "May contain 2% or less of" introduces ingredients, not a warning. */
    var percentage = /\b(may|can)\s+contain\s+(less\s+than\s+)?\d+([.,]\d+)?\s*%|\bpeut\s+contenir\s+(moins\s+de\s+)?\d+([.,]\d+)?\s*%|\b(may|can)\s+contain\s+\d+\s*%\s*or\s+less/gi;
    var kept = [];
    t = t.replace(percentage, function (m) {
      kept.push(m);
      return "\u0000" + (kept.length - 1) + "\u0000";
    });

    var warning =
      /* English */
      "may\\s+contain|may\\s+also\\s+contain|can\\s+contain|" +
      "may\\s+contain\\s+traces|traces?\\s+of|" +
      "manufactured\\s+(?:in|on)|produced\\s+(?:in|on)|processed\\s+(?:in|on)|" +
      "packed\\s+(?:in|on)|made\\s+(?:in|on)\\s+(?:shared|the\\s+same)|" +
      "shared\\s+equipment|same\\s+equipment|shared\\s+facility|same\\s+facility|" +
      "(?:made\\s+)?in\\s+an?\\s+(?:facility|plant|factory|bakery|kitchen)|" +
      "on\\s+equipment|on\\s+(?:a\\s+)?(?:production\\s+)?lines?\\s+that|" +
      /* French */
      "peut\\s+contenir|peut\\s+renfermer|pourrait\\s+contenir|" +
      "traces?\\s+(?:possibles?|[e\u00e9]ventuelles?)|traces?\\s+d[eu']|" +
      "fabriqu[e\u00e9]\\s+dans|pr\u00e9par[e\u00e9]\\s+dans|emball[e\u00e9]\\s+dans|" +
      "[e\u00e9]quipement\\s+partag[e\u00e9]|m[e\u00ea]me\\s+[e\u00e9]quipement|" +
      "dans\\s+une?\\s+(?:usine|atelier|[e\u00e9]tablissement|installation|cuisine)|" +
      "sur\\s+(?:des|une|les)\\s+(?:[e\u00e9]quipements?|lignes?)";
    /* A declaration, unless it sits in a relative clause of the warning
     * itself: "a facility that also contains nuts" stays a warning. */
    var declared =
      "(?<!that\\s)(?<!which\\s)(?<!also\\s)\\bcontains\\b|" +
      "(?<!qui\\s)\\bcontient\\b|(?<!qui\\s)\\bcontiennent\\b|" +
      "\\bingr[e\u00e9]dients?\\s*:";
    var marker = new RegExp("(" + warning + ")|(" + declared + ")", "gi");

    var ingredients = [], traces = [];
    t.split(/(?<=[.;\u2022])\s+|\n+/).forEach(function (sentence) {
      var target = ingredients, from = 0, m;
      marker.lastIndex = 0;
      while ((m = marker.exec(sentence))) {
        target.push(sentence.slice(from, m.index));
        if (m[1]) { target = traces; from = m.index + m[0].length; }
        else { target = ingredients; from = m.index; }
      }
      target.push(sentence.slice(from));
    });

    function render(pieces) {
      return pieces.join(" ").replace(/\u0000(\d+)\u0000/g, function (x, i) {
        return kept[Number(i)];
      });
    }
    return { ingredients: render(ingredients), traces: render(traces) };
  }

  /* Cuts one segment into the fragments the matcher reads. */
  function fragments(text) {
    return String(text || "")
      .split(/[,;()\[\]\u2022\u00b7\n]+/)
      .map(function (t) {
        return t.replace(/\d+([.,]\d+)?\s*%/g, " ")
                /* A heading is not a food. */
                .replace(/^\s*(ingr[eé]dients?|ingr[eé]dient|composition|liste\s+des\s+ingr[eé]dients)\s*:?\s*/i, "")
                .replace(/^\s*(and|or|et|ou|dont|contains?|contient|including)\s*:?\s+/i, "")
                .replace(/^\s*:\s*/, "")
                .replace(/[.;:!?]+\s*$/, "").trim();
      })
      .filter(function (t) { return t.length > 1; });
  }

  /* Reads the ingredient list printed on a product. Rule of caution: anything
   * unrecognised is flagged, never ignored. */
  function evaluateLabel(text, jsonAvoided) {
    var d = required();
    var avoided = JSON.parse(jsonAvoided) || [];
    var segments = segment(text);

    /* The label lexicon holds industrial names ("sodium caseinate") that the
     * recipe catalogue has no use for. */
    var lex = d.lexicon || { allergens: {}, safe: [] };
    var safe = {};
    (lex.safe || []).forEach(function (t) { safe[flatten(t)] = true; });
    var safeTerms = Object.keys(safe);

    var index = {};
    Object.keys(d.catalogue).forEach(function (id) {
      var def = d.catalogue[id];
      if (def.name) index[flatten(def.name)] = id;
      if (def.nameFr) index[flatten(def.nameFr)] = id;
    });
    var keys = Object.keys(index);

    var vocabulary = Object.keys(lex.allergens || {})
      .map(function (k) { return { text: flatten(k), family: lex.allergens[k] }; })
      .filter(function (v) { return v.text.length > 0; })
      .sort(function (a, b) { return b.text.length - a.text.length; });

    /* Every allergen family named in a fragment. Longest term first, each
     * claiming its own span: "peanut butter" hides "butter", and a second
     * allergen in the same fragment is still found. */
    function familiesIn(n) {
      var taken = [], families = [];
      vocabulary.forEach(function (v) {
        var at = n.indexOf(v.text);
        while (at !== -1) {
          var end = at + v.text.length;
          var free = taken.every(function (s) { return end <= s[0] || at >= s[1]; });
          if (free) { taken.push([at, end]); families.push(v.family); }
          at = n.indexOf(v.text, at + 1);
        }
      });
      return families;
    }

    /* One pass over a segment: fills `collected` with the avoided families
     * it names and `flagged` with the fragments that named them, and returns
     * the fragments nothing recognised. */
    function sweep(part, collected, flagged) {
      var unknown = [];
      fragments(part).forEach(function (fragment) {
        var n = flatten(fragment);

        /* 1. Allergen terms, all of them. */
        var families = familiesIn(n);
        if (families.length) {
          families.forEach(function (f) {
            if (avoided.indexOf(f) !== -1) {
              collected[f] = true;
              if (flagged.indexOf(fragment) === -1) flagged.push(fragment);
            }
          });
          return;
        }

        /* 2. A term known to be safe: an additive, a vitamin, a spice. */
        if (safe[n]) return;
        if (safeTerms.some(function (t) { return t.length > 3 && n.indexOf(t) !== -1; })) return;

        /* 3. The recipe catalogue, for anything the lexicon missed. */
        var id = index[n];
        if (!id) {
          var key = keys.find(function (c) {
            return c.length > 3 && (n.indexOf(c) !== -1 || (n.length > 3 && c.indexOf(n) !== -1));
          });
          id = key ? index[key] : null;
        }
        if (!id) { if (n.length > 2) unknown.push(fragment); return; }
        d.catalogue[id].allergens.forEach(function (a) {
          if (avoided.indexOf(a) !== -1) {
            collected[a] = true;
            if (flagged.indexOf(fragment) === -1) flagged.push(fragment);
          }
        });
      });
      return unknown;
    }

    var found = {}, mayContain = {}, flagged = [];
    var unknown = sweep(segments.ingredients, found, flagged);
    /* A warning is prose, not a list: its unread words are not counted. */
    sweep(segments.traces, mayContain, []);

    var declared = Object.keys(found).map(allergenName);
    /* An allergen already in the product is not repeated as a warning. */
    var warned = Object.keys(mayContain)
      .filter(function (a) { return !found[a]; })
      .map(allergenName);

    /* Nothing to read is not a clean label. */
    if (fragments(segments.ingredients).length === 0 && !declared.length) {
      return JSON.stringify({
        status: "unreadable",
        allergensFound: [], flaggedIngredients: [], mayContain: [], unknownIngredients: [],
        message: "No ingredient list could be read. Read the label on the package."
      });
    }

    var status, message;
    if (declared.length) {
      status = "avoid";
      message = "Avoid \u2014 the label declares: " + joinEn(declared) + ".";
    } else if (unknown.length) {
      status = "uncertain";
      message = "Nothing avoided was recognised, but some ingredients were " +
                "not identified. Read the label.";
    } else if (warned.length) {
      status = "caution";
      message = "May contain " + joinEn(warned) +
                ". The ingredient list itself is clear.";
    } else {
      status = "safe";
      message = "No avoided allergen found in the ingredient list.";
    }
    if (warned.length && status !== "caution") {
      message += " The label also warns it may contain " + joinEn(warned) + ".";
    }
    return JSON.stringify({
      status: status,
      allergensFound: declared,
      flaggedIngredients: flagged.slice(0, 9),
      mayContain: warned,
      unknownIngredients: unknown.slice(0, 6),
      message: message
    });
  }

  return {
    /* Called once at startup. */
    load: function (jsonData) {
      var d = JSON.parse(jsonData);
      data = { catalogue: d.ingredients, substitutions: d.substitutions,
               base: d.base, lexicon: d.lexicon || null };
      return JSON.stringify({ ok: true,
        ingredients: Object.keys(d.ingredients).length,
        substitutions: d.substitutions.length,
        allergens: d.base.allergens.length });
    },

    /* Adapts one recipe to a profile. */
    adapt: function (jsonRecipe, jsonProfile) {
      var d = required();
      var res = Engine.adaptRecipe(JSON.parse(jsonRecipe), engineProfile(jsonProfile),
        { catalogue: d.catalogue, substitutions: d.substitutions, base: d.base });
      return JSON.stringify(res);
    },

    /* Adapts a whole list in one round trip. */
    adaptBatch: function (jsonRecipes, jsonProfile) {
      var d = required();
      var profile = engineProfile(jsonProfile);
      var tables = { catalogue: d.catalogue, substitutions: d.substitutions, base: d.base };
      var out = JSON.parse(jsonRecipes).map(function (r) {
        return Engine.adaptRecipe(r, profile, tables);
      });
      return JSON.stringify(out);
    },

    /* The week's shopping list, aggregated here so Swift only displays it. */
    shoppingList: function (jsonRecipes, jsonProfile) {
      return JSON.stringify(Engine.shoppingList(
        JSON.parse(jsonRecipes), engineProfile(jsonProfile), required()));
    },

    /* Texture stage for a given age. */
    stage: function (ageMonths) {
      return JSON.stringify(Engine.stageFor(ageMonths, required().base));
    },

    /* Declared as a function, not an alias: check-decoding.js reads this
     * file as text to compare the names with the Swift calls. */
    evaluateLabel: function (text, jsonAvoided) {
      return evaluateLabel(text, jsonAvoided);
    }
  };
})();
