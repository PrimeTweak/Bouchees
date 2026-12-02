/* Decides what the next batch is for: instead of "8 random recipes", it says
 * "6 recipes for the most painful gap". It takes a deterministic engine to
 * know what is missing. */
"use strict";
const fs = require("fs");
const path = require("path");
const Engine = require(path.join(__dirname, "..", "engine", "engine.js"));
const root = path.join(__dirname, "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));

const data = {
  catalogue: read("data/ingredients.json"),
  substitutions: read("data/substitutions.json"),
  base: read("data/base.json")
};

/* Avoidance profiles: each allergen on its own, plus the combinations that
 * actually turn up often in toddlers. */
/* The eleven single allergens, then the combinations families actually live
 * with. Ids are the catalogue's: a name it does not know excludes nothing,
 * which is how nine of these were silently empty. */
const PROFILES = data.base.allergens.map((a) => [a.id]).concat([
  ["milk", "egg"], ["milk", "soy"], ["milk", "wheat"], ["egg", "wheat"],
  ["peanut", "tree_nut"], ["peanut", "tree_nut", "sesame"],
  ["milk", "egg", "wheat"], ["milk", "egg", "peanut", "tree_nut"],
  ["fish", "shellfish"]
]);
const STAGES = [6, 9, 12, 24, 48];
const CATEGORIES = ["Meal", "Snack"];

/* Below this, a parent does not have enough for a week. */
const WEEK_THRESHOLD = 12;
/* A family does not only eat dinner: variety per category matters. */
const CATEGORY_THRESHOLD = 6;

function profileName(ids) {
  if (!ids.length) return "nothing avoided";
  return "no " + ids.map(function (id) {
    const a = data.base.allergens.find((x) => x.id === id);
    return a ? a.name.toLowerCase() : id;
  }).join(" + ");
}
function stageName(months) {
  return Engine.stageFor(months, data.base).name;
}

function analyse(corpus) {
  const cases = [];
  PROFILES.forEach(function (profile) {
    STAGES.forEach(function (ageMonths) {
      const c = { profile: profile, ageMonths: ageMonths, as_is: 0, adapted: 0, not_adaptable: 0,
                  outOfAge: 0, byCategory: {}, blockers: {} };
      CATEGORIES.forEach(function (cat) { c.byCategory[cat] = 0; });
      corpus.forEach(function (r) {
        /* A recipe written for 18 months is not "usable" at 6 months, even if
         * the engine can adapt it on the allergen side. */
        if (ageMonths < r.minAgeMonths) { c.outOfAge++; return; }
        const res = Engine.adaptRecipe(r, { allergens: profile, ageMonths: ageMonths }, data);
        c[res.status]++;
        if (res.status !== "not_adaptable") {
          if (c.byCategory[r.category] !== undefined) c.byCategory[r.category]++;
        } else {
          res.ingredients.filter((i) => i.status === "blocked").forEach(function (i) {
            c.blockers[i.id] = (c.blockers[i.id] || 0) + 1;
          });
        }
      });
      c.usable = c.as_is + c.adapted;
      c.missingCategories = {};
      CATEGORIES.forEach(function (cat) {
        const d = Math.max(0, CATEGORY_THRESHOLD - c.byCategory[cat]);
        if (d) c.missingCategories[cat] = d;
      });
      const categoryShortfall = Object.values(c.missingCategories).reduce((a, b) => a + b, 0);
      c.missing = Math.max(Math.max(0, WEEK_THRESHOLD - c.usable), categoryShortfall);
      cases.push(c);
    });
  });
  return cases;
}

/* Ranking: combinations under the threshold first, then those where a whole
 * category is empty (not a single breakfast, for instance). */
function classify(cases) {
  return cases.slice().sort(function (a, b) {
    if (b.missing !== a.missing) return b.missing - a.missing;
    const emptyA = CATEGORIES.filter((c) => a.byCategory[c] === 0).length;
    const emptyB = CATEGORIES.filter((c) => b.byCategory[c] === 0).length;
    if (emptyB !== emptyA) return emptyB - emptyA;
    return a.usable - b.usable;
  });
}

/* The ingredients that block most often: each entry is a missing substitution
 * rule — usually cheaper to write than a whole recipe. */
function topBlockers(cases) {
  const totals = {};
  cases.forEach(function (c) {
    Object.keys(c.blockers).forEach(function (id) { totals[id] = (totals[id] || 0) + c.blockers[id]; });
  });
  return Object.keys(totals).map(function (id) {
    return { id: id, name: data.catalogue[id] ? data.catalogue[id].name : id, n: totals[id] };
  }).sort((a, b) => b.n - a.n);
}

/* A recipe with no milk AND no egg AND no peanut serves all three profiles.
 * So gaps sharing an age and a category are merged: the month's batch becomes
 * a handful of strong instructions instead of twenty redundant lines. */
function buildBrief(ranking, target) {
  target = target || 8;
  const groups = {};
  for (const c of ranking) {
    if (c.missing === 0) continue;
    const cats = Object.keys(c.missingCategories);
    const keys = cats.length ? cats : ["Meal"];
    keys.forEach(function (cat) {
      const key = c.ageMonths + "|" + cat;
      if (!groups[key]) groups[key] = { ageMonths: c.ageMonths, category: cat, avoids: {}, missing: 0, outOfAge: c.outOfAge, usable: c.usable };
      c.profile.forEach(function (a) { groups[key].avoids[a] = 1; });
      groups[key].missing = Math.max(groups[key].missing, c.missingCategories[cat] || 1);
      groups[key].usable = Math.min(groups[key].usable, c.usable);
    });
  }
  /* Second fold: the same gap appearing at 6, 9, 12 and 24 months is ONE gap,
   * not four. The youngest age is kept — a recipe that works at 6 months also
   * works later. */
  const byGap = {};
  Object.values(groups).forEach(function (g) {
    const avoided = Object.keys(g.avoids).sort();
    const key = g.category + "|" + avoided.join(",");
    if (!byGap[key] || g.ageMonths < byGap[key].ageMonths) {
      byGap[key] = { ageMonths: g.ageMonths, category: g.category, avoids: avoided,
                       missing: g.missing, outOfAge: g.outOfAge, usable: g.usable };
    } else {
      byGap[key].missing = Math.max(byGap[key].missing, g.missing);
    }
  });
  const lines = Object.values(byGap)
    .sort((a, b) => (b.missing - a.missing) || (a.usable - b.usable));
  const out = [];
  let remaining = target;
  for (const g of lines) {
    if (remaining <= 0) break;
    const universal = g.avoids.length > 5;
    const n = Math.min(remaining, universal ? 2 : Math.max(2, g.missing));
    out.push({
      n: n, ageMonths: g.ageMonths, categories: [g.category], avoids: g.avoids,
      universal: universal,
      reason: g.usable + " usable recipes at " + stageName(g.ageMonths) +
        (g.outOfAge ? ", " + g.outOfAge + " in the corpus are for older children" : "") +
        " — " + g.missing + " " + g.category.toLowerCase() + " missing" +
        (universal ? ". This gap exists for EVERY profile: one recipe that works for all of them fills it." : "")
    });
    remaining -= n;
  }
  /* The pool has a target beyond coverage: when the gaps are filled and the
   * quota is not, ask for variety — meals and snacks in turn, one profile
   * and one age at a time, so no two runs ask for the same thing. */
  /* The youngest ages first: their pool is the thinnest. */
  if (remaining > 0 && buildBrief.pool) {
    const deficit = { Meal: buildBrief.pool.Meal.missing, Snack: buildBrief.pool.Snack.missing };
    const round = buildBrief.pool.seed || 0;
    const ages = [6, 6, 9, 9, 12, 24];
    const rotationProfiles = [["milk", "egg"], ["milk", "egg", "wheat"], ["peanut", "tree_nut"],
                     ["milk", "egg", "peanut", "tree_nut"], ["wheat"], ["milk"]];
    /* A hero ingredient per line, drawn from what the catalogue allows at that
     * age, rotating and never repeated in one run: it is the single strongest
     * lever against the model writing the same dish twice. */
    const heroes = { Meal: ["lentils", "salmon", "chicken", "white beans", "tofu", "ground beef", "cod", "chickpeas",
                              "turkey", "eggplant", "cauliflower", "peas", "quinoa", "zucchini", "black beans", "polenta"],
                       Snack: ["pear", "avocado", "peach", "mango", "carrot", "blueberries", "apple", "banana",
                               "raspberries", "sweet potato", "oats", "dates", "cucumber", "melon", "plum", "beet"] };
    const taken = new Set();
    let i = 0, attempts = 0;
    while (remaining > 0 && (deficit.Meal > 0 || deficit.Snack > 0) && attempts < 40) {
      attempts++;
      const cat = (i % 2 === 0 && deficit.Meal > 0) || deficit.Snack <= 0 ? "Meal" : "Snack";
      const profile = rotationProfiles[(round + i) % rotationProfiles.length];
      const age = ages[(round + i) % ages.length];
      const hero = heroes[cat][(round + i) % heroes[cat].length];
      const key = cat + "|" + age + "|" + profile.join(",") + "|" + hero;
      i++;
      if (taken.has(key)) continue;          /* never the same line twice in a run */
      taken.add(key);
      const n = Math.min(remaining, 2);
      out.push({ n: n, ageMonths: age, categories: [cat], avoids: profile, hero: hero, universal: false,
                 reason: "pool: " + deficit[cat] + " " + cat.toLowerCase() + "s still missing, youngest ages first" });
      deficit[cat] -= n; remaining -= n;
    }
  }
  return out;
}

function markdown(ranking, blockers, cmd, nCorpus) {
  const l = [];
  l.push("# Gap report — " + new Date().toISOString().slice(0, 10));
  l.push("");
  l.push("Corpus: **" + nCorpus + " recipes**. Thresholds: **" + WEEK_THRESHOLD +
    " usable recipes** per combination (enough for a week) and **" + CATEGORY_THRESHOLD +
    " per category** (a parent does not serve only dinners).");
  l.push("");
  l.push("\"Too old\" = recipes whose minimum age is above the age being tested. They do not count.");
  l.push("");
  l.push("## The 12 most starved combinations");
  l.push("");
  l.push("| Profile | Age | As is | Adapted | Blocked | Too old | Missing | Short categories |");
  l.push("|---|---|---|---|---|---|---|---|");
  ranking.slice(0, 12).forEach(function (c) {
    const cats = Object.keys(c.missingCategories);
    l.push("| " + profileName(c.profile) + " | " + stageName(c.ageMonths) + " | " + c.as_is +
      " | " + c.adapted + " | " + c.not_adaptable + " | " + c.outOfAge + " | " + (c.missing || "—") +
      " | " + (cats.length ? cats.map((k) => k + " (" + c.missingCategories[k] + ")").join(", ") : "—") + " |");
  });
  l.push("");
  l.push("## The ingredients that block most often");
  l.push("");
  l.push("Each line is a **missing substitution rule**. Writing one");
  l.push("often unlocks more recipes than writing a new one.");
  l.push("");
  if (!blockers.length) l.push("None — every blocked recipe is blocked by age, not by an allergen.");
  blockers.slice(0, 10).forEach(function (b) {
    l.push("- **" + b.name + "** (`" + b.id + "`) — blocks " + b.n + " times");
  });
  l.push("");
  l.push("## Suggested brief for the next batch");
  l.push("");
  if (!cmd.length) l.push("No gap below the threshold — the next batch can aim for variety rather than coverage.");
  cmd.forEach(function (c) {
    l.push("- **" + c.n + " " + c.categories[0].toLowerCase() + "** from " + c.ageMonths + " months — " +
      (c.universal ? "**works for everyone** (none of the 11 priority allergens)" : profileName(c.avoids)));
    l.push("    - " + c.reason);
  });
  l.push("");
  l.push("This file is regenerated by `node tools/gaps.js`. It feeds");
  l.push("`generation/recipe-prompt.js`, which turns the brief into a constrained prompt.");
  return l.join("\n");
}

/* The two pools against their targets: how many meals and snacks are still
 * missing before a recipe can wait the full rotation before returning. */
function poolStatus(corpus, pub) {
  const target = (pub && pub.target) || { Meal: 112, Snack: 112 };
  const have = { Meal: 0, Snack: 0 };
  corpus.forEach(function (r) { if (have[r.category] !== undefined) have[r.category]++; });
  const weeks = (pub && pub.rotationWeeks) || 16;
  return {
    Meal: { have: have.Meal, target: target.Meal, missing: Math.max(0, target.Meal - have.Meal),
            rotationDays: have.Meal },
    Snack: { have: have.Snack, target: target.Snack, missing: Math.max(0, target.Snack - have.Snack),
             rotationDays: have.Snack },
    rotationWeeks: weeks
  };
}

function report(corpus, pub) {
  const cases = analyse(corpus);
  const ranking = classify(cases);
  const blockers = topBlockers(cases);
  const pool = poolStatus(corpus, pub);
  pool.seed = corpus.length;                       /* moves with every run */
  buildBrief.pool = pool;
  const cmd = buildBrief(ranking, (pub && pub.perRun) || 20);
  return { cases: cases, ranking: ranking, blockers: blockers, brief: cmd, pool: pool };
}

if (require.main === module) {
  let corpus = read("data/recipes.json");
  try { corpus = corpus.concat(read("data/imported/imported-recipes.json")); } catch (e) {}
  try { corpus = corpus.concat(read("data/generated/generated-recipes.json")); } catch (e) {}
  let pub = null;
  try { pub = read("data/publishing.json"); } catch (e) {}
  const r = report(corpus, pub);
  console.log("Pool: " + r.pool.Meal.have + "/" + r.pool.Meal.target + " meals, " +
              r.pool.Snack.have + "/" + r.pool.Snack.target + " snacks — a meal returns after ~" +
              r.pool.Meal.rotationDays + " days, a snack after ~" + r.pool.Snack.rotationDays +
              " (target " + r.pool.rotationWeeks * 7 + ")");
  fs.writeFileSync(path.join(root, "tools", "gap-report.md"),
    markdown(r.ranking, r.blockers, r.brief, corpus.length) + "\n");
  fs.writeFileSync(path.join(root, "tools", "gap-report.json"),
    JSON.stringify({ ranking: r.ranking.slice(0, 25), blockers: r.blockers, brief: r.brief }, null, 2) + "\n");
  console.log("Gaps analysed: " + r.cases.length + " combinations (" + PROFILES.length + " profiles x " + STAGES.length + " ages)");
  r.ranking.slice(0, 5).forEach(function (c) {
    console.log("  " + profileName(c.profile) + " @ " + stageName(c.ageMonths) + " → " + c.usable + " usable" +
      (c.missing ? "  MISSING " + c.missing : ""));
  });
  console.log("Suggested brief: " + r.brief.reduce((s, c) => s + c.n, 0) + " recipes");
}

module.exports = { CATEGORY_THRESHOLD: CATEGORY_THRESHOLD, report: report, markdown: markdown, poolStatus: poolStatus, analyse: analyse, classify: classify, brief: buildBrief, profileName: profileName, PROFILES: PROFILES, STAGES: STAGES, WEEK_THRESHOLD: WEEK_THRESHOLD };
