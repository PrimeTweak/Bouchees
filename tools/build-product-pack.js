"use strict";
/* Build the offline product pack: two sources, two files, never merged. */

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const readline = require("readline");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "pack");

/* Open Food Facts asks every caller to identify itself. The same courtesy
 * applies to a bulk download. */
const UA = process.env.OFF_USER_AGENT ||
           "Bouchees/1.0 (https://bouchees-production.up.railway.app)";

/* ------------------------------------------------------------------ barcode */

/* One key per product, so a lookup never has to guess which form was printed.
 * A North American UPC-A is an EAN-13 with a leading zero; both are stored
 * pointing at the same record, and the scanner can hand over either. */
function normalise(code) {
  const digits = String(code || "").replace(/[^0-9]/g, "");
  if (digits.length < 8 || digits.length > 14) return null;
  /* Strip leading zeros down to 13, the form Open Food Facts indexes. */
  let n = digits;
  while (n.length > 13 && n[0] === "0") n = n.slice(1);
  if (n.length === 12) n = "0" + n;
  return n;
}

/* --------------------------------------------------------------- CSV reader */

/* USDA ships CSV with quoted fields that contain commas and doubled quotes.
 * A split on "," loses half the ingredient statements, which are exactly the
 * field this pack exists for. */
function parseCSVLine(line) {
  const out = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      out.push(field); field = "";
    } else field += c;
  }
  out.push(field);
  return out;
}

/* ------------------------------------------------------------------ sources */

/* The December 2025 file holds 1,994,523 rows for 439,936 barcodes — four and
 * a half labels each. */
async function newestVersions(file) {
  const reader = readline.createInterface({
    input: fs.createReadStream(file),
    crlfDelay: Infinity
  });

  let headers = null, col = null, keyUsed = null;
  const best = new Map();

  for await (const line of reader) {
    if (!line.trim()) continue;
    if (!headers) {
      headers = readHeaders(line);
      col = columns(headers);
      keyUsed = col.versionName;
      continue;
    }
    const fields = parseCSVLine(line);
    const code = normalise(fields[col.code]);
    if (!code) continue;

    const version = versionKey(fields, col);
    const seenVersion = best.get(code);
    if (seenVersion === undefined || version > seenVersion) best.set(code, version);
  }

  return { best: best, key: keyUsed };
}

/* The version key, in order of preference: `modified_date` is what USDA moves
 * when a label changes; `available_date` is when the row appeared; `fdc_id`
 * rises with every insertion and is the last resort. */
function versionKey(fields, col) {
  if (col.modified >= 0) {
    const d = (fields[col.modified] || "").trim();
    if (d) return d;
  }
  if (col.available >= 0) {
    const d = (fields[col.available] || "").trim();
    if (d) return d;
  }
  return String(fields[col.id] || "").padStart(12, "0");
}

function readHeaders(line) {
  return parseCSVLine(line).map(function (h) {
    return h.trim().toLowerCase().replace(/^\ufeff/, "");
  });
}

function columns(headers) {
  const col = {
    code: headers.indexOf("gtin_upc"),
    brand: headers.indexOf("brand_owner"),
    name: headers.indexOf("description"),
    ingredients: headers.indexOf("ingredients"),
    modified: headers.indexOf("modified_date"),
    available: headers.indexOf("available_date"),
    id: headers.indexOf("fdc_id")
  };
  if (col.code < 0 || col.ingredients < 0) {
    throw new Error("USDA CSV is missing gtin_upc or ingredients. " +
                    "Columns seen: " + headers.slice(0, 20).join(", "));
  }
  col.versionName = col.modified >= 0 ? "modified_date"
                 : col.available >= 0 ? "available_date"
                 : col.id >= 0 ? "fdc_id"
                 : null;
  if (col.versionName === null) {
    throw new Error("USDA CSV carries no modified_date, available_date or " +
                    "fdc_id, so the newest version of a product cannot be " +
                    "told from an old one. Columns seen: " +
                    headers.slice(0, 20).join(", "));
  }
  return col;
}

async function readUSDA(file, write) {
  console.log("    First pass — locating the most recent version...");
  const newest = await newestVersions(file);
  console.log("    version judged by          " + newest.key);
  console.log("    distinct barcodes          " + newest.best.size);

  console.log("    Second pass — writing...");
  const reader = readline.createInterface({
    input: fs.createReadStream(file),
    crlfDelay: Infinity
  });

  let headers = null, col = null;
  const written = new Set();
  let rowsRead = 0, kept = 0, withoutIngredients = 0, stale = 0;

  for await (const line of reader) {
    if (!line.trim()) continue;
    if (!headers) { headers = readHeaders(line); col = columns(headers); continue; }

    rowsRead++;
    const fields = parseCSVLine(line);
    const code = normalise(fields[col.code]);
    if (!code) continue;

    /* Not the newest label for this barcode. */
    if (versionKey(fields, col) !== newest.best.get(code)) { stale++; continue; }
    /* Two rows can share the newest key; the first one wins, and the second
     * is dropped rather than written as a duplicate. */
    if (written.has(code)) { stale++; continue; }

    const text = (fields[col.ingredients] || "").trim();
    if (!text) { withoutIngredients++; continue; }

    write({
      c: code,
      n: (fields[col.name] || "").trim() || null,
      b: col.brand >= 0 ? (fields[col.brand] || "").trim() || null : null,
      i: text,
      s: "us"
    });
    written.add(code);
    kept++;
  }

  return { rowsRead: rowsRead, kept: kept, withoutIngredients: withoutIngredients,
           stale: stale };
}

async function readOFF(file, write) {
  const rawStream = fs.createReadStream(file);
  const source = file.endsWith(".gz") ? rawStream.pipe(zlib.createGunzip()) : rawStream;
  const reader = readline.createInterface({ input: source, crlfDelay: Infinity });

  let rowsRead = 0, canadian = 0, kept = 0, withoutIngredients = 0;

  for await (const line of reader) {
    if (!line.trim()) continue;
    rowsRead++;
    /* A sign of life. Four and a half million lines through a gunzip is long
     * enough that a still cursor reads as a hang. */
    if (rowsRead % 250000 === 0) {
      process.stdout.write("    ... " + rowsRead + " lines read, " +
                           kept + " kept\r");
    }

    let p;
    try { p = JSON.parse(line); } catch (e) { continue; }

    /* The country tags carry the markets a product is sold in. */
    const countries = [].concat(p.countries_tags || []);
    if (countries.indexOf("en:canada") < 0) continue;
    canadian++;

    const code = normalise(p.code);
    if (!code) continue;

    const text = (p.ingredients_text_fr || p.ingredients_text || "").trim();
    if (!text) { withoutIngredients++; continue; }

    write({
      c: code,
      n: (p.product_name_fr || p.product_name || "").trim() || null,
      b: (p.brands || "").trim() || null,
      i: text,
      /* Kept as INDICATIVE only. Every verdict is re-derived from `i` by our
       * own catalogue; these tags are never the answer on their own. */
      a: p.allergens_tags || [],
      t: p.traces_tags || [],
      s: "ca"
    });
    kept++;
  }

  process.stdout.write("                                                        \r");
  return { rowsRead: rowsRead, canadian: canadian, kept: kept,
           withoutIngredients: withoutIngredients };
}

/* -------------------------------------------------------------------- write */

function output(name) {
  const gz = zlib.createGzip({ level: 9 });
  const file = fs.createWriteStream(path.join(outDir, name));
  gz.pipe(file);
  return {
    write: function (rec) { gz.write(JSON.stringify(rec) + "\n"); },
    close: function () {
      return new Promise(function (res) {
        file.on("close", res);
        gz.end();
      });
    }
  };
}

/* --------------------------------------------------------------------- main */

async function main() {
  const args = process.argv.slice(2);
  function opt(name) {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  }
  const fUSDA = opt("--usda");
  const fOFF = opt("--off");

  if (!fUSDA && !fOFF) {
    console.log("");
    console.log("  Nothing to read.");
    console.log("");
    console.log("  node tools/build-product-pack.js --usda <file.csv> --off <file.jsonl.gz>");
    console.log("");
    process.exit(1);
  }

  fs.mkdirSync(outDir, { recursive: true });

  const manifest = {
    built: new Date().toISOString().slice(0, 10),
    userAgent: UA,
    files: {},
    /* The notices travel WITH the data. A pack that gets copied somewhere
     * else still says where each half came from and under what terms. */
    notices: {
      us: "Data from USDA FoodData Central, Branded Foods. Public domain, " +
          "CC0 1.0. Suggested citation: U.S. Department of Agriculture, " +
          "Agricultural Research Service. FoodData Central, fdc.nal.usda.gov",
      ca: "Contains information from Open Food Facts, which is made available " +
          "here under the Open Database License (ODbL). " +
          "opendatacommons.org/licenses/odbl/1-0/"
    },
    rule: "One source per file. These files are never merged with each other " +
          "or with the Bouchees catalogue: kept apart they form a collective " +
          "database, and the ODbL share-alike reaches only the Canadian file."
  };

  if (fUSDA) {
    console.log("");
    console.log("  UNITED STATES — USDA FoodData Central");
    const out = output("products-us.jsonl.gz");
    const stats = await readUSDA(fUSDA, out.write);
    await out.close();
    manifest.files["products-us.jsonl.gz"] = {
      source: "USDA FoodData Central, Branded Foods",
      licence: "CC0-1.0",
      records: stats.kept
    };
    console.log("    lines read                 " + stats.rowsRead);
    console.log("    stale versions             " + stats.stale + "  (dropped)");
    console.log("    no ingredients             " + stats.withoutIngredients + "  (dropped)");
    console.log("    kept                       " + stats.kept);
  }

  if (fOFF) {
    console.log("");
    console.log("  CANADA — Open Food Facts");
    const out = output("products-ca.jsonl.gz");
    const stats = await readOFF(fOFF, out.write);
    await out.close();
    manifest.files["products-ca.jsonl.gz"] = {
      source: "Open Food Facts, filtered on Canada",
      licence: "ODbL-1.0",
      records: stats.kept
    };
    console.log("    lines read             " + stats.rowsRead);
    console.log("    tagged Canada          " + stats.canadian);
    console.log("    no ingredients         " + stats.withoutIngredients + "  (dropped)");
    console.log("    kept                   " + stats.kept);
  }

  for (const name of Object.keys(manifest.files)) {
    const p = path.join(outDir, name);
    manifest.files[name].bytes = fs.statSync(p).size;
  }

  fs.writeFileSync(path.join(outDir, "manifest.json"),
                   JSON.stringify(manifest, null, 2));

  console.log("");
  console.log("  PACK WRITTEN TO  pack/");
  let total = 0, bytes = 0;
  for (const name of Object.keys(manifest.files)) {
    const f = manifest.files[name];
    total += f.records;
    bytes += f.bytes;
    console.log("    " + name.padEnd(24) + String(f.records).padStart(9) +
                " products   " + (f.bytes / 1048576).toFixed(1) + " MB");
  }
  console.log("    " + "TOTAL".padEnd(24) + String(total).padStart(9) +
              " products   " + (bytes / 1048576).toFixed(1) + " MB");
  console.log("");
}

main().catch(function (e) {
  console.error("");
  console.error("  FAILED: " + e.message);
  console.error("");
  process.exit(1);
});
