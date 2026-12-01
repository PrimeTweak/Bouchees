/* The cycle: one run commissions, writes, validates and publishes. */
"use strict";
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const write = (p, o) => fs.writeFileSync(path.join(root, p), JSON.stringify(o, null, 2) + "\n");

const Gaps = require("./gaps.js");
const Publisher = require("./publish.js");
const RecipePrompt = require("../generation/recipe-prompt.js");
const Validator = require("../generation/recipe-validator.js");
const Coherence = require("../generation/coherence.js");
const Images = require("../generation/images.js");
const Vision = require("../generation/vision.js");
const Framing = require("./framing.js");
const TextEngines = require("../generation/text-engines.js");
const ImageEngines = require("../generation/image-engines.js");

const args = process.argv.slice(2);
const a = (n) => args.indexOf(n) !== -1;
const val = (n, d) => { const x = args.find((v) => v.startsWith(n + "=")); return x ? x.split("=")[1] : d; };


/* Batches are weekly since the rolling window: the cycle publishes into
 * the current week, not into a month. */
function title(t) { console.log("\n" + t + "\n" + "─".repeat(t.length)); }

/* Products the live server found since the last cycle, folded into the
 * seed the repository ships. Needs BOUCHEES_ADMIN_SECRET in cle-api.txt;
 * without it, or offline, the step is skipped and says so. */
async function pullProductsSeen() {
  const secret = process.env.BOUCHEES_ADMIN_SECRET;
  if (!secret) {
    /* Names the files actually read and what was found in them, so a BOM or
     * a stray space is visible instead of guessed at. */
    const found = ["cle-api.txt", ".env"].map(function (f) {
      const filePath = path.join(__dirname, "..", f);
      if (!fs.existsSync(filePath)) return f + ": absent";
      const names = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)
        .map(function (l) { return (l.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/) || [])[1]; })
        .filter(Boolean);
      return f + ": " + (names.length ? names.join(", ") : "no NAME=value line");
    });
    console.log("  products seen: BOUCHEES_ADMIN_SECRET not in the environment — skipped");
    found.forEach(function (v) { console.log("    " + v); });
    return;
  }
  const base = process.env.BOUCHEES_SERVER || "https://bouchees-production.up.railway.app";
  const seedFile = path.join(__dirname, "..", "data", "products-seen.json");
  let seed = {};
  try { seed = JSON.parse(fs.readFileSync(seedFile, "utf8")); } catch (e) { seed = {}; }
  try {
    const r = await fetch(base + "/api/products-seen?key=" + encodeURIComponent(secret));
    if (!r.ok) { console.log("  products seen: server answered " + r.status + " — skipped"); return; }
    const fresh = await r.json();
    const before = Object.keys(seed).length;
    Object.keys(fresh).forEach(function (k) { seed[k] = fresh[k]; });
    fs.writeFileSync(seedFile, JSON.stringify(seed, null, 1) + "\n");
    console.log("  products seen: " + (Object.keys(seed).length - before) + " new, " + Object.keys(seed).length + " in the repository");
  } catch (e) { console.log("  products seen: " + e.message + " — skipped"); }
}

/* Every rejected draft is kept with its reasons. A rejection that is only
 * printed cannot be audited, and the validator cannot be tuned without a
 * corpus of what it refused. Last two hundred, newest first. */
const REJECTED_FILE = path.join(__dirname, "..", "data", "generated", "rejected.json");
function keepRejected(rec, brief, errors) {
  let entries = [];
  try { entries = JSON.parse(fs.readFileSync(REJECTED_FILE, "utf8")); } catch (e) { entries = []; }
  entries.unshift({ date: new Date().toISOString().slice(0, 10), brief: brief,
                  errors: errors, recipe: rec });
  fs.writeFileSync(REJECTED_FILE, JSON.stringify(entries.slice(0, 200), null, 2) + "\n");
}

function loadData() {
  return {
    catalogue: read("data/ingredients.json"),
    substitutions: read("data/substitutions.json"),
    base: read("data/base.json")
  };
}
function loadCorpus() {
  let c = read("data/recipes.json");
  try { c = c.concat(read("data/imported/imported-recipes.json")); } catch (e) {}
  try { c = c.concat(read("data/generated/generated-recipes.json")); } catch (e) {}
  return c;
}

/* ---------- 1 to 5: the recipes ---------- */
async function recipeCycle(data, options) {
  const log = { requested: 0, drafted: 0, accepted: 0, rejected: [], toReview: [], added: [] };
  const corpus = loadCorpus();

  title("1 · Where recipes are missing");
  const r = Gaps.report(corpus);
  fs.writeFileSync(path.join(root, "tools", "gap-report.md"), "");
  const briefs = r.brief;
  if (!briefs.length) { console.log("  no gap under the thresholds — nothing to request"); return log; }
  briefs.forEach(function (c) {
    console.log("  " + c.n + " x " + c.categories[0].toLowerCase() + " from " + c.ageMonths + " months" +
                (c.hero ? ", around " + c.hero : "") +
      (c.universal ? " (works for everyone)" : " — no " + c.avoids.join(", ")));
  });
  log.requested = briefs.reduce((s, c) => s + c.n, 0);

  title("2 · Writing");
  const engine = options.textEngine || TextEngines.choose();
  console.log("  text engine: " + engine.name + (engine.name === "simulated" ? "  (no API key — placeholder recipes)" : ""));
  const existingIds = corpus.map((x) => x.id);
  let drafts = [];
  let outOfCredit = false;
  let k = 0;
  for (const lineBrief of briefs) {
    const prompt = RecipePrompt.build(lineBrief, data, {
      existing: corpus.map((x) => x.name || x.id),
      writtenThisRound: drafts.map((d) => d.rec.name || d.rec.id)
    });
    process.stdout.write("  " + (++k) + "/" + briefs.length + "  " + lineBrief.n + " " + lineBrief.categories[0].toLowerCase() +
                         " from " + lineBrief.ageMonths + " months" + (lineBrief.avoids.length ? ", no " + lineBrief.avoids.join("/") : "") +
                         (lineBrief.hero ? ", around " + lineBrief.hero : "") + " … ");
    try {
      if (outOfCredit) { console.log("skipped — no credit"); continue; }
      const output = await engine.draft(prompt);
      output.forEach(function (rec) {
        /* Ids are keys: ASCII, lowercase, hyphens. An accent the model
         * slipped in is normalised rather than refused. */
        if (rec && typeof rec.id === "string") {
          rec.id = rec.id.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
            .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
        }
        drafts.push({ rec: rec, brief: lineBrief });
      });
      console.log(output.length + " written");
    } catch (e) {
      console.log("failed: " + e.message);
      /* An empty balance refuses every call the same way: stop after the
       * first rather than hammer thirty more, and say what to do. */
      if (/credit balance|insufficient|billing/i.test(e.message)) {
        outOfCredit = true;
        console.log("");
        console.log("  NO CREDIT ON THE ANTHROPIC ACCOUNT");
        console.log("  Every line would fail the same way. Add credits at");
        console.log("  console.anthropic.com > Plans & Billing, then run again.");
        log.noCredit = true;
      }
    }
  }
  log.drafted = drafts.length;
  console.log("  " + drafts.length + " recipe(s) written");

  title("3 · Validation — catalogue, allergens, ages");
  const survivors = [];
  drafts.forEach(function (b) {
    const v = Validator.validate(b.rec, b.brief, data, existingIds.concat(survivors.map((s) => s.rec.id)));
    if (!v.ok) {
      log.rejected.push({ id: b.rec.id, errors: v.errors });
      keepRejected(b.rec, b.brief, v.errors);
      console.log("  x  " + b.rec.id + " — " + v.errors[0]); return;
    }
    if (v.warnings.length) log.toReview.push({ id: b.rec.id, warnings: v.warnings });
    survivors.push(b);
    console.log("  ok " + b.rec.id);
  });

  title("4 · Culinary coherence");
  const kept = [];
  survivors.forEach(function (b) {
    const c = Coherence.verify(b.rec, data);
    if (!c.ok) {
      log.rejected.push({ id: b.rec.id, errors: c.errors });
      keepRejected(b.rec, b.brief, c.errors);
      console.log("  x  " + b.rec.id + " — " + c.errors[0]); return;
    }
    if (c.warnings.length) log.toReview.push({ id: b.rec.id, warnings: c.warnings });
    kept.push(b.rec);
    console.log("  ok " + b.rec.id + (c.warnings.length ? "  (" + c.warnings.length + " reservation[s])" : ""));
  });
  log.accepted = kept.length;
  log.added = kept.map((g) => g.id);

  title("5 · Into the pool");
  if (!kept.length) { console.log("  nothing to publish"); return log; }
  if (options.dry) { console.log("  [dry run] " + kept.length + " recipe(s) would join the pool"); return log; }

  let generated = [];
  try { generated = read("data/generated/generated-recipes.json"); } catch (e) {}
  generated = generated.concat(kept.map(function (g) {
    const copy = JSON.parse(JSON.stringify(g));
    copy.source = { source: "assisted generation", engine: engine.name,
                     on: new Date().toISOString().slice(0, 10),
                     license: "original content, written for Bouchees",
                     cookedByAHuman: false };
    return copy;
  }));
  fs.mkdirSync(path.join(root, "data", "generated"), { recursive: true });
  write("data/generated/generated-recipes.json", generated);
  /* No batch to declare: a recipe in the corpus is in the pool. */
  console.log("  " + kept.length + " recipe(s) joined the pool");
  return log;
}

/* ---------- 6 to 8: the images ---------- */
async function cycleImages(data, options) {
  const log = { generated: 0, accepted: 0, rejected: [] };
  const corpus = loadCorpus();
  let manifest = {};
  try { manifest = read("generation/images/manifest.json"); } catch (e) {}

  title("6 · Images to produce");
  const steps = Images.toGenerate(corpus, data, manifest);
  if (!steps.length) { console.log("  every image is up to date"); return log; }
  console.log("  " + steps.length + " image(s) — " +
    steps.filter((p) => p.state === "missing").length + " missing, " +
    steps.filter((p) => p.state === "stale").length + " stale");

  const mImage = options.imageEngine || ImageEngines.choose();
  const mVision = options.visionEngine || Vision.choose();
  /* The convention, before any image is paid for: reading the prompts takes
   * milliseconds. */
  /* A prompt outside the convention sets its recipe aside, by name; the
   * rest are photographed. One drifted prompt used to stop a hundred. */
  let setAside = [];
  try {
    require("child_process").execFileSync(process.execPath,
      [path.join(__dirname, "check-prompts.js")], { stdio: "inherit" });
  } catch (e) {
    try { setAside = JSON.parse(fs.readFileSync(path.join(__dirname, "prompts-outside-convention.json"), "utf8")); }
    catch (e2) { setAside = []; }
    console.log("");
    console.log("  " + setAside.length + " recipe(s) set aside until their prompt is fixed: " + setAside.join(", "));
    console.log("  The others are photographed.");
    console.log("");
  }

  console.log("  image engine: " + mImage.name + (mImage.name === "simulated" ? "  (no engine — placeholder files)" : ""));

  /* A simulated run is not a run: the fallback exists so the cycle can be
   * tested offline, and it wrote 37 files of coloured rectangles on a real
   * run. */
  if (mImage.name === "simulated" && !process.env.ACCEPT_SIMULATED) {
    console.log("");
    console.log("  STOPPED — NO IMAGE ENGINE");
    console.log("");
    console.log("  Simulation mode writes coloured rectangles, not");
    console.log("  photos. It exists for offline tests.");
    console.log("");
    console.log("  Draw Things was not found. Check that the app");
    console.log("  is open and API Server is on, then run again.");
    console.log("");
    console.log("  (ACCEPT_SIMULATED=1 forces simulation mode on purpose)");
    console.log("");
    process.exit(1);
  }
  console.log("  vision check: " + mVision.name + (mVision.name === "absent" ? "  (no vision — everything will be rejected)" : ""));

  const limit = Number(val("--max", steps.length));
  /* Images live at the root, in images/: that is what the client's /images/
   * URL resolves to on the server. Written anywhere else, they gave a silent
   * 404 and the drawing for good. */
  const folder = path.join(root, "images");
  if (!options.dry) fs.mkdirSync(folder, { recursive: true });

  title("7 · Generation and verification");
  const toMake = steps.filter(function (p) { return setAside.indexOf(p.id) < 0; });
  /* Past ten attempts, a rejection rate above two thirds stops the run:
   * a prompt or a threshold has drifted, and a night of that is waste. */
  let attempts = 0, rejections = 0;
  for (const p of toMake.slice(0, limit)) {
    if (attempts >= 10 && rejections / attempts > 0.66) {
      console.log("");
      console.log("  STOPPED — " + rejections + " of " + attempts + " rejected. Something drifted.");
      console.log("  Read the reasons above, fix the cause, and run again.");
      break;
    }
    const recipe = corpus.find((r) => r.id === p.id);
    let img;
    /* SQUARE, and that is the whole point: FLUX schnell is trained square,
     * and forcing a 3:2 frame through the API degrades the render. */
    /* Draw Things renders one image at a time: a socket dropping between two
     * of nineteen requests says nothing about the prompt, so it gets a retry. */
    const imageSpec = {
      prompt: p.prompt, negative: p.negative,
      width: Number(process.env.DRAWTHINGS_WIDTH || 1408),
      height: Number(process.env.DRAWTHINGS_HEIGHT || 1408)
    };
    let networkError = null;
    for (let attempt = 1; attempt <= 2 && !img; attempt++) {
      try {
        img = await mImage.generate(imageSpec);
      } catch (e) {
        networkError = e;
        const isNetwork = /fetch failed|ECONNRESET|socket|timeout|aborted/i.test(e.message);
        if (!isNetwork || attempt === 2) break;
        console.log("     " + p.name + " — connection lost, second attempt");
        await new Promise(function (r) { setTimeout(r, 20000); });
      }
    }
    if (!img) {
      const m = networkError ? networkError.message : "unknown";
      log.rejected.push({ id: p.id, reason: "generation: " + m });
      console.log("  x  " + p.name + " — " + m);
      continue;
    }
    log.generated++;

    /* Draw Things has one renderer; firing the next call the instant the last
     * byte arrives gives it no room, and that is one of the three
     * explanations for a socket dropping mid-batch. */
    await new Promise(function (r) { setTimeout(r, 3000); });

    let verdict = await Vision.verify(img.bytes, recipe, data, { engine: mVision, mimeType: "image/png" });

    /* Framing: a dish that starts past START_MAX sits inside the hero's
     * title. Draw Things ignores the prompt on this, so a second draw is
     * the real fix — it lands elsewhere two times in three. */
    function startsTooLow(bytes) {
      const tmp = path.join(require("os").tmpdir(), "bouchees-framing-" + process.pid + ".png");
      fs.writeFileSync(tmp, bytes);
      let m = null;
      try { m = Framing.measure(tmp); } catch (e) { m = null; }
      try { fs.unlinkSync(tmp); } catch (e) { /* gone */ }
      return m && m.subjectTop >= Framing.START_MAX ? m.subjectTop : null;
    }
    let low = verdict.ok ? startsTooLow(img.bytes) : null;
    if (low !== null) {
      console.log("      the dish starts " + low.toFixed(2) + " of the way down — one more draw");
      try {
        const img2 = await mImage.generate({
          prompt: p.prompt, negative: p.negative,
          width: Number(process.env.DRAWTHINGS_WIDTH || 1408),
          height: Number(process.env.DRAWTHINGS_HEIGHT || 1408)
        });
        const v2 = await Vision.verify(img2.bytes, recipe, data, { engine: mVision, mimeType: "image/png" });
        const low2 = v2.ok ? startsTooLow(img2.bytes) : null;
        if (v2.ok && low2 === null) { img = img2; verdict = v2; low = null; }
        else if (v2.ok && low2 !== null && low2 < low) { img = img2; verdict = v2; low = low2; }
      } catch (e) { console.log("      second draw failed: " + e.message); }
    }
    /* Still low after two draws: published, and flagged for a look. */
    if (low !== null && verdict.ok) {
      verdict.warnings.push("to review — the dish starts " + low.toFixed(2) + " of the way down after two draws");
    }

    /* One retry when the render itself failed, not when the content is wrong. */
    const renderFailed = !verdict.ok && verdict.errors.some(function (e) {
      return /unreadable|embossed|relief|filtered/i.test(e);
    });
    if (renderFailed) {
      console.log("      the render came back broken — one retry");
      try {
        const img2 = await mImage.generate({
          prompt: p.prompt, negative: p.negative,
          width: Number(process.env.DRAWTHINGS_WIDTH || 1408),
          height: Number(process.env.DRAWTHINGS_HEIGHT || 1408)
        });
        const v2 = await Vision.verify(img2.bytes, recipe, data,
          { engine: mVision, mimeType: "image/png" });
        if (v2.ok) { img = img2; verdict = v2; }
      } catch (e) {
        console.log("      retry failed: " + e.message);
      }
    }

    if (!verdict.ok) {
      /* Otherwise a rejection is a sentence with nothing behind it: "no
       * ingredient recognisable" reads the same whether the model drew the
       * wrong dish or the API returned a broken render. */
      const rejectedFolder = path.join(root, "images", "rejected");
      fs.mkdirSync(rejectedFolder, { recursive: true });
      const filePath = path.join(rejectedFolder, p.id + ".png");
      fs.writeFileSync(filePath, img.bytes);

      attempts++; rejections++;
      log.rejected.push({ id: p.id, reason: verdict.errors.join(" ; "),
                              detected: verdict.detected, file: "images/rejected/" + p.id + ".png" });
      console.log("  x  " + p.name + " — " + verdict.errors[0]);
      console.log("      the app keeps its drawing · look at images/rejected/" + p.id + ".png");
      continue;
    }
    if (options.dry) { console.log("  ok [dry run] " + p.name); log.accepted++; continue; }

    const file = p.file.replace(/\.webp$/, ".png");
    fs.writeFileSync(path.join(root, file), img.bytes);
    manifest[p.id] = {
      file: file, fingerprint: p.fingerprint, width: img.width, height: img.height,
      engine: img.engine,
      reviewedBy: "automatic check (" + verdict.engine + ")",
      verification: { engine: verdict.engine, at: verdict.at, detected: verdict.detected,
                      recognized: verdict.recognized, expected: verdict.expected,
                      warnings: verdict.warnings }
    };
    log.accepted++;
    attempts++;
    if (verdict.warnings.some(function (m) { return /^to review|look-alike/.test(m); })) log.photosToReview = (log.photosToReview || 0) + 1;
    console.log("  ok " + p.name + (verdict.warnings.length ? "  (" + verdict.warnings[0] + ")" : ""));

    /* The manifest is written AFTER EACH image, not at the end: an image left
     * out of it is invisible to publishing, and the next run remakes it. */
    fs.mkdirSync(path.join(root, "generation", "images"), { recursive: true });
    write("generation/images/manifest.json", manifest);
  }

  /* Files on disk the manifest does not know about: leftovers from an
   * interrupted run. Said out loud rather than left to guesswork. */
  if (!options.dry) {
    const declared = new Set(Object.values(manifest).map(function (e) { return e.file; }));
    let orphans = [];
    try {
      orphans = fs.readdirSync(folder)
        .filter(function (f) { return /\.(png|webp|jpg|jpeg)$/i.test(f); })
        .filter(function (f) { return !declared.has("images/" + f); });
    } catch (e) {}
    if (orphans.length) {
      console.log("\n  " + orphans.length + " image(s) on disk with no vision verdict:");
      orphans.slice(0, 5).forEach(function (f) { console.log("      " + f); });
      console.log("  They will NOT be published — an image with no verdict is never shown.");
      console.log("  Run the cycle again to remake them, or delete them.");
      log.orphans = orphans;
    }
  }
  return log;
}

async function run() {
  const data = loadData();
  const options = { dry: a("--dry") };
  console.log("═".repeat(64));
  console.log("  Bouchees cycle — " + new Date().toISOString().slice(0, 10) + (options.dry ? "   [DRY RUN]" : ""));
  console.log("═".repeat(64));

  let recipeLog = null, imageLog = null;
  await pullProductsSeen();
  if (!a("--images-only")) recipeLog = await recipeCycle(data, options);
  /* A run without credit is a failed run: exit non-zero so GENERATE.command
   * stops after one round instead of three. */
  if (recipeLog && recipeLog.noCredit) process.exit(2);
  if (!a("--recipes-only")) imageLog = await cycleImages(data, options);

  if (!options.dry) {
    title("8 · Republishing");
    const r = Publisher.publish();
    const dist = path.join(root, "dist");
    fs.rmSync(path.join(dist, "batches"), { recursive: true, force: true });
    fs.mkdirSync(path.join(dist, "recipes"), { recursive: true });
    fs.writeFileSync(path.join(dist, "manifest.json"), JSON.stringify(r.manifest, null, 2) + "\n");
    fs.writeFileSync(path.join(dist, "safety.json"), JSON.stringify(r.safety) + "\n");
    fs.writeFileSync(path.join(dist, "catalogue.json"), JSON.stringify(r.catalogue) + "\n");
    Object.keys(r.bodies).forEach(function (id) {
      fs.writeFileSync(path.join(dist, "recipes", id + ".json"), JSON.stringify(r.bodies[id]) + "\n");
    });
    console.log("  pool  " + r.manifest.counts.Meal + " meals, " + r.manifest.counts.Snack + " snacks");
  }

  title("Summary");
  if (recipeLog) console.log("  recipes: " + recipeLog.accepted + " accepted, " + recipeLog.rejected.length + " rejected");
  if (imageLog) console.log("  images:  " + imageLog.accepted + " published, " + imageLog.rejected.length + " rejected");
  if (imageLog && imageLog.rejected && imageLog.rejected.length) {
    const reasons = {};
    imageLog.rejected.forEach(function (r) {
      const m = /of the way down/.test(r.reason || "") ? "framing"
              : /the image shows|the vision is unsure|vision named/.test(r.reason || "") ? "an ingredient the recipe lacks"
              : /dish does not match|not identified/.test(r.reason || "") ? "the dish does not match"
              : "other";
      reasons[m] = (reasons[m] || 0) + 1;
    });
    Object.keys(reasons).forEach(function (m) { console.log("     " + reasons[m] + " for " + m); });
  }
  if (imageLog && imageLog.photosToReview) {
    console.log("  " + imageLog.photosToReview + " published but flagged — five minutes of your eyes:");
    console.log("     node tools/photos-to-review.js");
  }
  const flagged = (recipeLog && recipeLog.toReview.length) || 0;
  if (flagged) console.log("  flagged: " + flagged + " recipe(s) carry a warning");

  if (!options.dry) {
    write("tools/cycle-log.json", { at: new Date().toISOString(), recipes: recipeLog, images: imageLog });
    console.log("  log:     tools/cycle-log.json");
  }

  /* The three numbers that decide whether a photo reaches the app: they must
   * agree. */
  (function photoTally() {
    const fsx = require("fs");
    const folder = path.join(__dirname, "..", "images");
    const onDisk = fsx.existsSync(folder)
      ? fsx.readdirSync(folder).filter(function (f) { return /\.(png|jpe?g|webp)$/i.test(f); }).length
      : 0;

    let entries = 0;
    /* Named, not just counted: a number that does not match tells you
     * nothing about which recipe to look at. */
    const orphans = [];      /* manifest says done, file is not there */
    const unpublished = [];    /* manifest says done, catalogue has no image */
    try {
      const man = JSON.parse(fsx.readFileSync(
        path.join(__dirname, "..", "generation", "images", "manifest.json"), "utf8"));
      Object.keys(man).forEach(function (k) {
        const e = man[k];
        if (!(e && e.file && e.reviewedBy)) return;
        entries++;
        if (!fsx.existsSync(path.join(folder, e.file))) orphans.push(k + " -> " + e.file);
      });
    } catch (e) { /* none yet */ }

    let published = 0;
    try {
      const cat = JSON.parse(fsx.readFileSync(path.join(__dirname, "..", "dist", "catalogue.json"), "utf8"));
      const withImage = {};
      cat.forEach(function (c) { if (c.image) { published++; withImage[c.id] = 1; } });
      try {
        const man = JSON.parse(fsx.readFileSync(
          path.join(__dirname, "..", "generation", "images", "manifest.json"), "utf8"));
        Object.keys(man).forEach(function (k) {
          if (man[k] && man[k].file && man[k].reviewedBy && !withImage[k]) unpublished.push(k);
        });
      } catch (e) { /* none */ }
    } catch (e) { /* not published yet */ }

    console.log("");
    console.log("Photos — the three numbers");
    console.log("──────────────────────────");
    console.log("  files in images/                 " + onDisk);
    console.log("  complete manifest entries        " + entries);
    console.log("  recipes published with a photo   " + published);

    if (onDisk === entries && entries === published && onDisk > 0) {
      console.log("");
      console.log("  The three agree. Push images/, generation/ and dist/.");
    } else if (onDisk === 0) {
      console.log("");
      console.log("  No photo. Nothing to push.");
    } else {
      console.log("");
      console.log("  THEY DO NOT AGREE.");
      console.log("");
      if (entries < onDisk) {
        console.log("  Files exist with no manifest entry: the cycle");
        console.log("  was interrupted, or the vision rejected them. PHOTOS.command takes them again.");
      }
      if (orphans.length) {
        console.log("  The manifest declares a photo whose FILE is missing:");
        orphans.forEach(function (o) { console.log("    " + o); });
        console.log("  The file was deleted or never pushed. PHOTOS.command remakes it.");
      }
      if (unpublished.length && !orphans.length) {
        console.log("  A photo is ready but its recipe is not in the published catalogue:");
        unpublished.forEach(function (o) { console.log("    " + o); });
        console.log("  The recipe left the pool, or is not in it yet. Nothing to do.");
      }
      console.log("");
      console.log("  The app shows the photos that exist; these will simply be missing.");
    }
  })();

  console.log("\n  What the cycle CANNOT check: taste, rise, real texture.");
  console.log("  A recipe that was never cooked can be bad — never unsafe: safety lives");
  console.log("  in the deterministic tables, not in the kitchen test.\n");
}

if (require.main === module) {
  run().catch(function (e) { console.error("Cycle interrupted: " + e.message); process.exit(1); });
}

module.exports = { recipeCycle: recipeCycle, cycleImages: cycleImages };
