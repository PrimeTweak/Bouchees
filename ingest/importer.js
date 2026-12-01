"use strict";
/* Imports partner and API recipes: every ingredient line must map to the
 * catalogue, or the whole recipe waits in quarantine for a person. */
const fs = require("fs");
const path = require("path");
const Adapters = require("./adapters.js");
const { normalizeLine, buildIndex } = require("./normalizer.js");

const root = path.join(__dirname, "..");
/* Natural units, English or French in the feed, in the catalogue's English. */
const UNIT_NAMES = { unite: "unit", unites: "unit", gousse: "clove", gousses: "clove", cloves: "clove",
                     boite: "can", boites: "can", conserve: "can", cans: "can", filet: "fillet",
                     filets: "fillet", fillets: "fillet", tranche: "slice", tranches: "slice", slices: "slice" };
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));

function importAll(options) {
  options = options || {};
  const catalogue = options.catalogue || read("data/ingredients.json");
  const lexicon = options.lexicon || read("ingest/lexicon.json");
  const curation = options.curation || read("ingest/curation.json");
  const sourcesFolder = options.sourcesFolder || path.join(root, "ingest", "sources");
  const reservedIds = new Set((options.reservedIds || read("data/recipes.json").map((r) => r.id)));
  const index = buildIndex(lexicon);

  const imported = [];
  const quarantine = [];

  fs.readdirSync(sourcesFolder).filter((f) => f.endsWith(".json")).sort().forEach(function (file) {
    const doc = JSON.parse(fs.readFileSync(path.join(sourcesFolder, file), "utf8"));
    const adapter = Adapters.detect(doc);
    adapter(doc).forEach(function (raw) {
      const key = raw.source + ":" + raw.externalId;
      const lines = raw.lines.map(function (l) { return normalizeLine(l, lexicon, catalogue, index); });
      const unknownLines = lines.filter(function (l) { return l.status === "unknown"; });

      if (unknownLines.length > 0) {
        quarantine.push({
          key: key, name: raw.originalName, reason: "lines not recognised",
          detail: unknownLines.map(function (l) { return l.originalText; })
        });
        return;
      }
      /* No licence, no import: a recipe whose right to be stored is not
       * stated is quarantined, exactly like one without curation. */
      if (!raw.license) {
        quarantine.push({ key: key, name: raw.originalName, reason: "licence missing",
                          detail: ["The source document states no licence for storing this recipe."] });
        return;
      }
      const cur = curation[key];
      if (!cur) {
        quarantine.push({
          key: key, name: raw.originalName, reason: "curation missing",
          detail: ["Every ingredient is recognised, but there is no curation entry (minimum age, roles, steps)."]
        });
        return;
      }
      if (reservedIds.has(cur.id)) {
        quarantine.push({ key: key, name: raw.originalName, reason: "id conflict", detail: [cur.id] });
        return;
      }
      reservedIds.add(cur.id);

      imported.push({
        id: cur.id,
        name: cur.name || raw.originalName,
        category: cur.category,
        servings: raw.servings || cur.servings || "",
        minAgeMonths: cur.minAgeMonths,
        timeMinutes: raw.timeMinutes || cur.timeMinutes || null,
        ingredients: lines.map(function (l) {
          const unit = UNIT_NAMES[l.unit] || l.unit;
          const usage = { id: l.id, qty: l.qty === null ? "" : l.qty, unit: l.qty === null ? "to taste" : unit };
          const role = (cur.roles && cur.roles[l.id]) || null;
          if (role) usage.role = role;
          return usage;
        }),
        steps: (cur.steps && cur.steps.length ? cur.steps : raw.steps),
        source: {
          source: raw.source, externalId: raw.externalId,
          url: raw.url || null, license: raw.license,
          confidence: lines.some(function (l) { return l.confidence === "partial"; }) ? "to review (partial matches)" : "exact"
        }
      });
    });
  });

  return { imported: imported, quarantine: quarantine };
}

function importReportMarkdown(result) {
  const l = [];
  l.push("# Import report — " + new Date().toISOString().slice(0, 10));
  l.push("");
  l.push("Imported: **" + result.imported.length + "** · Quarantined: **" + result.quarantine.length + "**");
  l.push("");
  l.push("## Imported");
  l.push("");
  l.push("| Recipe | Source | Min. age | Confidence |");
  l.push("|---|---|---|---|");
  result.imported.forEach(function (r) {
    l.push("| " + r.name + " | " + r.source.source + " | " + r.minAgeMonths + " months | " + r.source.confidence + " |");
  });
  l.push("");
  l.push("## Quarantine — for a human to handle");
  l.push("");
  result.quarantine.forEach(function (q) {
    l.push("- **" + q.name + "** (`" + q.key + "`) — " + q.reason);
    q.detail.forEach(function (d) { l.push("    - " + d); });
  });
  l.push("");
  l.push("Rule: one unknown line puts the whole recipe in quarantine. The AI may suggest");
  l.push("new lexicon aliases or a curation entry; a human validates them.");
  return l.join("\n");
}

if (require.main === module) {
  const result = importAll();
  const folder = path.join(root, "data", "imported");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "imported-recipes.json"), JSON.stringify(result.imported, null, 2) + "\n");
  fs.writeFileSync(path.join(folder, "import-report.json"), JSON.stringify(result.quarantine, null, 2) + "\n");
  fs.writeFileSync(path.join(root, "ingest", "import-report.md"), importReportMarkdown(result) + "\n");
  console.log("Imported: " + result.imported.length + " · Quarantined: " + result.quarantine.length);
  result.quarantine.forEach(function (q) { console.log("  quarantine — " + q.name + " (" + q.reason + ")"); });
}

module.exports = { importAll: importAll, importReportMarkdown: importReportMarkdown };
