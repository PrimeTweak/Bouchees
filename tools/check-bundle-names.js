/* Bundled resource names: does the Swift ask for what tools/bundle-resources.sh copies?
 * node tools/check-bundle-names.js */
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");

/* What the script copies into the bundle. */
const script = fs.readFileSync(path.join(root, "tools/bundle-resources.sh"), "utf8");
const copied = new Set();
for (const m of script.matchAll(/cp\s+((?:\S+\s+)+)"\$R\/"/g)) {
  for (const f of m[1].trim().split(/\s+/)) copied.add(path.basename(f));
}

/* What the Swift asks for. */
const swiftDir = path.join(root, "ios/App/App");
const asked = new Set();
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".swift")) {
      const src = fs.readFileSync(p, "utf8");
      for (const m of src.matchAll(/Resources\.(?:url|data)\("([^"]+)",\s*"([^"]+)"\)/g))
        asked.add(m[1] + "." + m[2]);
      /* The catalogue is asked for by name through the bundle directly. */
      for (const m of src.matchAll(/forResource:\s*"([^"]+)",\s*withExtension:\s*"([^"]+)"/g))
        asked.add(m[1] + "." + m[2]);
            /* "Any for-in over string literals is a script list" was too broad: the
       * scanner iterates over label phrases — "nutrition facts", "valeur
       * nutritive" — and each became a demand for a file named after it. */
      for (const m of src.matchAll(/for\s+\w+\s+in\s+\[((?:"[^"]+",?\s*)+)\]/g))
        for (const n of m[1].match(/"([^"]+)"/g) || []) {
          const name = n.replace(/"/g, "");
          if (!/^[A-Za-z0-9_-]+$/.test(name)) continue;
          asked.add(name + ".js");
        }
    }
  }
}
walk(swiftDir);

const missing = [...asked].filter((f) => !copied.has(f));
if (!missing.length) {
  console.log("Bundled names match — the Swift asks for " + asked.size +
              " file(s), the bundle script copies all of them.");
  process.exit(0);
}
console.error("\nTHE APP ASKS FOR FILES THE BUILD DOES NOT BUNDLE");
missing.forEach((f) => console.error("  x " + f));
console.error("\nThe bundle script copies: " + [...copied].sort().join(", "));
console.error("This fails at first launch, not at build time.\n");
process.exit(1);
