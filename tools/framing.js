"use strict";
/* Where the dish sits in a square photo, as a fraction of the height. The
 * subject is the sharp, saturated part. */

const fs = require("fs");
const Thumbs = require("./thumbs.js");

/* Keeps the dish and drops the faint texture of the cloth around it. */
const CORE_THRESHOLD = 0.70;
/* A blurred counter edge reaches a third of the peak, so the bar sits
 * higher: below this the dish has not started. */
const SUBJECT_THRESHOLD = 0.55;

/* Where the subject may start, as a fraction of the height. Below this
 * the hero's title covers the dish. */
const START_MAX = 0.48;

function profile(file) {
  const img = Thumbs.scale(Thumbs.decode(fs.readFileSync(file)), 200);
  const w = img.width, h = img.height, c = img.channels, px = img.px;
  const rows = [];
  for (let y = 1; y < h - 1; y++) {
    let sharp = 0, sat = 0, n = 0;
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * c;
      const g = (px[i] + px[i + 1] + px[i + 2]) / 3;
      const gx = (px[i + c] + px[i + c + 1] + px[i + c + 2]) / 3;
      const gy = (px[i + w * c] + px[i + w * c + 1] + px[i + w * c + 2]) / 3;
      sharp += Math.abs(g - gx) + Math.abs(g - gy);
      sat += Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]);
      n++;
    }
    rows.push((sharp / n) * (sat / n + 8));
  }
  return rows;
}

function bounds(rows, fraction) {
  const max = Math.max.apply(null, rows), threshold = max * fraction;
  const inside = rows.map(function (v) { return v >= threshold; });
  const top = inside.indexOf(true), bottom = inside.lastIndexOf(true);
  return { top: top / rows.length, bottom: bottom / rows.length };
}

/* Top and bottom of the whole subject, and of its dense core. */
function measure(file) {
  const rows = profile(file);
  const subject = bounds(rows, SUBJECT_THRESHOLD);
  const core = bounds(rows, CORE_THRESHOLD);
  return {
    subjectTop: +subject.top.toFixed(3), subjectBottom: +subject.bottom.toFixed(3),
    coreTop: +core.top.toFixed(3), coreBottom: +core.bottom.toFixed(3)
  };
}

/* True when the dish starts too low: it then sits inside the band the
 * title covers, and the hero shows a bowl rim and a counter. */
function tooLow(file) { return measure(file).subjectTop >= START_MAX; }

module.exports = { measure: measure, tooLow: tooLow, profile: profile, bounds: bounds, START_MAX: START_MAX };
