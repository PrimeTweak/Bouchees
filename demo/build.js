/* Builds the test bench: node demo/build.js. The engine and the data are
 * injected into the template as they are, producing a standalone
 * demo/index.html. */
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const readText = (p) => fs.readFileSync(path.join(root, p), "utf8");

const pageData = {
  ingredients: JSON.parse(readText("data/ingredients.json")),
  substitutions: JSON.parse(readText("data/substitutions.json")),
  base: JSON.parse(readText("data/base.json")),
  recettes: JSON.parse(readText("data/recipes.json"))
};

let html = readText("demo/template.html");
html = html.replace("/*__MOTEUR__*/", readText("engine/engine.js"));
html = html.replace("/*__DONNEES__*/", "var DONNEES = " + JSON.stringify(pageData) + ";");

const output = path.join(root, "demo", "index.html");
fs.writeFileSync(output, html);
console.log("Written: " + output + " (" + Math.round(html.length / 1024) + " KB)");
