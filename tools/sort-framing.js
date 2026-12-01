"use strict";
/* Withholds the photos whose dish starts too low in the square. */

const fs = require("fs");
const path = require("path");
const Framing = require("./framing.js");

const root = path.join(__dirname, "..");
const MANIFEST_FILE = path.join(root, "generation/images/manifest.json");
const dry = process.argv.indexOf("--dry") !== -1;

const manifest = JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf8"));
const rejectedFolder = path.join(root, "images", "rejected");

const measured = [];
Object.keys(manifest).forEach(function (id) {
  const e = manifest[id];
  if (!e || !e.file) return;
  const file = path.join(root, e.file);
  if (!fs.existsSync(file)) return;
  try {
    measured.push({ id: id, file: e.file, path: file, start: Framing.measure(file).subjectTop });
  } catch (err) { /* unreadable: left alone */ }
});

measured.sort(function (a, b) { return b.start - a.start; });
const toWithhold = measured.filter(function (m) { return m.start >= Framing.START_MAX; });

console.log(measured.length + " photos measured, threshold " + Framing.START_MAX);
console.log(toWithhold.length + " start too low:");
toWithhold.forEach(function (m) { console.log("  " + m.start.toFixed(3) + "  " + m.id); });

if (dry) {
  console.log("\n--dry: nothing moved.");
} else if (toWithhold.length) {
  fs.mkdirSync(rejectedFolder, { recursive: true });
  toWithhold.forEach(function (m) {
    fs.renameSync(m.path, path.join(rejectedFolder, path.basename(m.path)));
    const thumb = path.join(root, m.file.replace("images/", "images/thumbs/"));
    if (fs.existsSync(thumb)) fs.unlinkSync(thumb);
    delete manifest[m.id];
  });
  fs.writeFileSync(MANIFEST_FILE, JSON.stringify(manifest, null, 2) + "\n");
  console.log("\nMoved to images/rejected/. Run publish, then PHOTOS.command to make new ones.");
}
