/* Source adapters. Each turns a source schema into the common raw format:
 * { source, externalId, originalName, servings?, timeMinutes?, lines: [text],
 * steps: [text], url?, license } */
"use strict";

/* Accepts TWO shapes, because the monthly prompt asks the model for a bare
 * array and wrapping it by hand afterwards would be absurd: [ {...}, {...} ]
 * or { source, license, recipes: [...] }. */
function generic(doc) {
  var wrapper = Array.isArray(doc)
    ? { source: "in-house", license: "original content, written for Bouchées", recipes: doc }
    : doc;
  /* Partner feeds arrive in whatever language the partner works in. A Quebec
   * feed uses French keys; ours uses English. Accept both rather than forcing
   * every partner to rewrite their export. */
  var list = wrapper.recipes || wrapper.recettes || [];
  return list.map(function (r) {
    return {
      source: wrapper.source || "generic",
      externalId: r.id,
      originalName: r.name || r.nom,
      servings: r.servings || r.portions || null,
      timeMinutes: r.timeMinutes || r.tempsMin || null,
      lines: (r.ingredients || []).slice(),
      steps: (r.steps || r.etapes || []).slice(),
      url: r.url || null,
      license: wrapper.license || wrapper.licence || "to be confirmed"
    };
  });
}

/* The "spoonacular" schema — shape of /recipes/{id}/information responses
 * (extendedIngredients[].original, analyzedInstructions[].steps[].step). */
function spoonacular(doc) {
  return (doc.recipes || []).map(function (r) {
    const steps = [];
    (r.analyzedInstructions || []).forEach(function (bloc) {
      (bloc.steps || []).forEach(function (s) { steps.push(s.step); });
    });
    return {
      source: doc.source || "spoonacular",
      externalId: String(r.id),
      originalName: r.title,
      servings: r.servings ? String(r.servings) + " portions" : null,
      timeMinutes: r.readyInMinutes || null,
      lines: (r.extendedIngredients || []).map(function (i) { return i.original; }),
      steps: steps,
      url: r.sourceUrl || null,
      /* No default: a document without a licence field is refused by the
       * importer, never labelled as if it were third-party data. */
      license: doc.license || null
    };
  });
}

/* The "TheMealDB" schema — strIngredient1..20 / strMeasure1..20, strInstructions. */
function mealdb(doc) {
  return (doc.meals || []).map(function (m) {
    const lines = [];
    for (let i = 1; i <= 20; i++) {
      const ing = m["strIngredient" + i];
      if (ing && ing.trim()) {
        const mes = (m["strMeasure" + i] || "").trim();
        lines.push((mes + " " + ing).trim());
      }
    }
    return {
      source: doc.source || "themealdb",
      externalId: String(m.idMeal),
      originalName: m.strMeal,
      servings: null,
      timeMinutes: null,
      lines: lines,
      steps: String(m.strInstructions || "").split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean),
      url: m.strSource || null,
      license: doc.license || null
    };
  });
}

function detect(doc) {
  if (Array.isArray(doc)) return generic;
  if (doc.meals) return mealdb;
  if (doc.recipes && doc.recipes[0] && doc.recipes[0].extendedIngredients) return spoonacular;
  return generic;
}

module.exports = { generic: generic, spoonacular: spoonacular, mealdb: mealdb, detect: detect };
