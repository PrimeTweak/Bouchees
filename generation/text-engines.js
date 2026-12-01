/* Text engines write the recipes. The rest of the pipeline does not know
 * which one runs: it receives JSON and hands it to the validator, which
 * rejects anything outside the catalogue. */
"use strict";

/* A chatty model wraps its JSON in prose. The array is pulled back out. */
function extractJSON(text) {
  const t = String(text).replace(/```json|```/g, "").trim();
  const start = t.indexOf("[");
  const finish = t.lastIndexOf("]");
  if (start === -1 || finish === -1 || finish < start) {
    const o1 = t.indexOf("{"), o2 = t.lastIndexOf("}");
    if (o1 !== -1 && o2 > o1) {
      const single = JSON.parse(t.slice(o1, o2 + 1));
      return Array.isArray(single) ? single : [single];
    }
    throw new Error("no JSON found in the model answer");
  }
  return JSON.parse(t.slice(start, finish + 1));
}

const anthropic = {
  name: "anthropic",
  available: function () { return !!process.env.ANTHROPIC_API_KEY; },
  draft: async function (prompt) {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: process.env.TEXT_MODEL || "claude-sonnet-4-6",
        max_tokens: 4000,
        messages: [{ role: "user", content: prompt }]
      })
    });
    const d = await response.json();
    if (!response.ok) throw new Error(d.error && d.error.message || "response " + response.status);
    return extractJSON(d.content.map(function (b) { return b.text || ""; }).join("\n"));
  }
};

const openai = {
  name: "openai",
  available: function () { return !!process.env.OPENAI_API_KEY; },
  draft: async function (prompt) {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + process.env.OPENAI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.TEXT_MODEL || "gpt-4o",
        messages: [{ role: "user", content: prompt }]
      })
    });
    const d = await response.json();
    if (!response.ok) throw new Error(d.error && d.error.message || "response " + response.status);
    return extractJSON(d.choices[0].message.content);
  }
};

/* Simulated: composes a valid recipe from the allowed catalogue read out of
 * the prompt. Lets the whole cycle run with no network. */
const simulated = {
  name: "simulated",
  available: function () { return true; },
  draft: async function (prompt) {
    const ids = [];
    const re = /^\s{2}([a-z0-9_]+)\s+—\s+/gm;
    let m;
    while ((m = re.exec(prompt))) ids.push(m[1]);
    const mCat = prompt.match(/of category "([^"]+)"/);
    const mAge = prompt.match(/Minimum age: (\d+)/);
    const mN = prompt.match(/^\s+(\d+) recipe\(s\)/m);
    const category = mCat ? mCat[1].trim() : "Snack";
    const minAgeMonths = mAge ? parseInt(mAge[1], 10) : 12;
    const n = mN ? parseInt(mN[1], 10) : 1;

    const withRole = function (role) { return ids.filter(function (id) { return SIMULATED_ROLES[id] === role; }); };
    const out = [];
    for (let i = 0; i < n; i++) {
      const base = withRole("fruit")[i % Math.max(withRole("fruit").length, 1)] || ids[0];
      const binder = withRole("binder")[i % Math.max(withRole("binder").length, 1)] || ids[1];
      const seasoning = withRole("seasoning")[i % Math.max(withRole("seasoning").length, 1)] || ids[2];
      out.push({
        id: "simulated-" + category.toLowerCase() + "-" + (i + 1),
        name: "Simulated recipe " + (i + 1),
        category: category,
        servings: "4 portions",
        minAgeMonths: minAgeMonths,
        timeMinutes: 15,
        ingredients: [
          { id: base, qty: 250, unit: "ml" },
          { id: binder, qty: 125, unit: "ml", role: "binder" },
          { id: seasoning, qty: 2, unit: "ml" }
        ],
        steps: [
          "Mash the first ingredient with a fork.",
          "Stir in the other ingredients.",
          "Serve warm, at the texture that suits the age."
        ]
      });
    }
    return out;
  }
};

/* Minimal role table for the simulated mode — the real catalogue stays the
 * source of truth everywhere else. */
const SIMULATED_ROLES = {
  applesauce: "binder", mashed_banana: "binder", ground_flaxseed: "binder", chia_seeds: "binder",
  banana: "fruit", apple: "fruit", mango: "fruit", blueberries: "fruit",
  cinnamon: "seasoning", vanilla: "seasoning", lemon_juice: "seasoning"
};

const ENGINES = { anthropic: anthropic, openai: openai, simulated: simulated };

function choose(name) {
  const target = name || process.env.TEXT_ENGINE || "";
  if (target && ENGINES[target]) return ENGINES[target];
  if (anthropic.available()) return anthropic;
  if (openai.available()) return openai;
  return simulated;
}

module.exports = { choose: choose, ENGINES: ENGINES, extractJSON: extractJSON };
