/* Anything the lexicon does not recognise comes out as status "unknown" ->
 * quarantine, never guessed. */
"use strict";

const FRACTIONS = { "\u00bd": 0.5, "\u2153": 1 / 3, "\u2154": 2 / 3, "\u00bc": 0.25, "\u00be": 0.75, "\u215b": 0.125 };

function withoutAccents(t) {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function prune(t) {
  return withoutAccents(String(t).toLowerCase())
    .replace(/\(.*?\)/g, " ")
    .replace(/['\u2019\u2013\u2014-]/g, " ")
    .replace(/[,;.!]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* Pulls the quantity from the start of the line: 2, 1/2, 1 1/2, one-half, 1.5. */
function extractQuantity(text) {
  let t = text, qty = null;
  const mFrac = t.match(/^([0-9]+)?\s*([\u00bd\u2153\u2154\u00bc\u00be\u215b])\s*/);
  if (mFrac) {
    qty = (mFrac[1] ? parseInt(mFrac[1], 10) : 0) + FRACTIONS[mFrac[2]];
    t = t.slice(mFrac[0].length);
  } else {
    const mMixte = t.match(/^([0-9]+)\s+([0-9]+)\s*\/\s*([0-9]+)\s*/);
    const mSimple = t.match(/^([0-9]+)\s*\/\s*([0-9]+)\s*/);
    const mDec = t.match(/^([0-9]+(?:[.,][0-9]+)?)\s*/);
    if (mMixte) { qty = parseInt(mMixte[1], 10) + parseInt(mMixte[2], 10) / parseInt(mMixte[3], 10); t = t.slice(mMixte[0].length); }
    else if (mSimple) { qty = parseInt(mSimple[1], 10) / parseInt(mSimple[2], 10); t = t.slice(mSimple[0].length); }
    else if (mDec) { qty = parseFloat(mDec[1].replace(",", ".")); t = t.slice(mDec[0].length); }
  }
  return { qty: qty, rest: t };
}

/* Pulls the unit from what is left; returns a normalised {unit, factor, type}. */
function extractUnit(text, lexicon) {
  const u = lexicon.units;
  const candidates = [];
  Object.keys(u.volume_ml).forEach(function (k) { candidates.push({ key: k, type: "ml", factor: u.volume_ml[k] }); });
  Object.keys(u.weight_g).forEach(function (k) { candidates.push({ key: k, type: "g", factor: u.weight_g[k] }); });
  u.natural_units.forEach(function (k) { candidates.push({ key: k, type: "unit", factor: 1 }); });
  candidates.sort(function (a, b) { return b.key.length - a.key.length; });
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const cleanKey = prune(c.key);
    const re = new RegExp("^" + cleanKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\s+|$)");
    if (re.test(text)) return { remainingText: text.replace(re, ""), unit: c.type, factor: c.factor, unitKey: cleanKey };
  }
  return { remainingText: text, unit: null, factor: 1, unitKey: null };
}

function stripDescriptors(text, lexicon) {
  const stop = new Set(lexicon.descriptors);
  return text.split(" ").filter(function (word) { return word && !stop.has(word); }).join(" ");
}

/* Builds the alias-to-id index once (keys are already unaccented in the lexicon). */
function buildIndex(lexicon) {
  const index = {};
  Object.keys(lexicon.aliases).forEach(function (id) {
    lexicon.aliases[id].forEach(function (a) {
      index[stripDescriptors(prune(a), lexicon)] = id;
    });
  });
  return index;
}

function findCanonical(text, index) {
  if (index[text]) return { id: index[text], confidence: "exact" };
  if (text.endsWith("s") && index[text.slice(0, -1)]) return { id: index[text.slice(0, -1)], confidence: "exact" };
  /* match on the longest key contained in the text */
  let best = null;
  Object.keys(index).forEach(function (key) {
    const re = new RegExp("(^|\\s)" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|\\s)");
    if (re.test(text) && (!best || key.length > best.length)) best = key;
  });
  if (best) return { id: index[best], confidence: "partial" };
  return null;
}

/* Main API: normalizeLine("2 cups all-purpose flour", lexicon, catalogue)
 * → { status: "recognized"|"unknown", id?, qty?, unit?, confidence?, originalText } */
function normalizeLine(line, lexicon, catalogue, index) {
  index = index || buildIndex(lexicon);
  const original = String(line);
  let t = prune(original);
  const q = extractQuantity(t);
  const u = extractUnit(q.rest.trim(), lexicon);
  const name = stripDescriptors(u.remainingText.trim(), lexicon);
  const found = findCanonical(name, index);
  if (!found || !catalogue[found.id]) {
    return { status: "unknown", originalText: original, parsedText: name };
  }
  let qty = null, unit = null;
  if (q.qty !== null && u.unit === "ml") { qty = Math.round(q.qty * u.factor * 10) / 10; unit = "ml"; }
  else if (q.qty !== null && u.unit === "g") { qty = Math.round(q.qty * u.factor * 10) / 10; unit = "g"; }
  else if (q.qty !== null) { qty = q.qty; unit = u.unitKey || "unit"; }
  return {
    status: "recognized",
    id: found.id,
    confidence: found.confidence,
    qty: qty,
    unit: unit,
    originalText: original
  };
}

module.exports = { normalizeLine: normalizeLine, buildIndex: buildIndex, prune: prune };
