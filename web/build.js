/* Builds the parents' web page: node web/build.js. Seed recipes plus the
 * importer's output; the engine and the data are injected as they are. The
 * names the page reads (DONNEES, recettes) belong to the page's template. */
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const readText = (p) => fs.readFileSync(path.join(root, p), "utf8");
const readJson = (p) => JSON.parse(readText(p));

const seedRecipes = readJson("data/recipes.json");
let imported = [];
try { imported = readJson("data/imported/imported-recipes.json"); }
catch (e) { console.warn("No imported recipe (run ingest/importer.js first)."); }

const pageData = {
  ingredients: readJson("data/ingredients.json"),
  substitutions: readJson("data/substitutions.json"),
  base: readJson("data/base.json"),
  recettes: seedRecipes.concat(imported)
};

let html = readText("web/template.html");
html = html.replace("/*__MOTEUR__*/", readText("engine/engine.js"));
html = html.replace("/*__ILLUSTRATION__*/", readText("web/illustration.js"));
html = html.replace("/*__PUBLICATION__*/", "var PUBLICATION = " + JSON.stringify(readJson("data/publishing.json")) + ";");
html = html.replace("/*__DONNEES__*/", "var DONNEES = " + JSON.stringify(pageData) + ";");

const output = path.join(root, "web", "index.html");
fs.writeFileSync(output, html);
console.log("Written: " + output + " (" + Math.round(html.length / 1024) + " KB, " + pageData.recettes.length + " recipes)");
