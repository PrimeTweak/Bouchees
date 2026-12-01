/* Barcode normalisation: pure arithmetic — no network, no state, fully
 * testable offline. */
"use strict";

/* UPC-E packs a 12-digit UPC-A into 6 by dropping runs of zeros. The last
 * digit of the compressed form says which run was dropped, so expanding is a
 * lookup, not a guess. */
function expandUPCE(code) {
  var c = String(code).replace(/\D/g, "");

  /* Accept 6, 7 or 8 digits: bare payload, with number system, or with both
   * number system and check digit. */
  var numberSystem = "0";
  var body;
  if (c.length === 6) {
    body = c;
  } else if (c.length === 7) {
    numberSystem = c[0];
    body = c.slice(1);
  } else if (c.length === 8) {
    numberSystem = c[0];
    body = c.slice(1, 7);
  } else {
    return null;
  }
  if (numberSystem !== "0" && numberSystem !== "1") return null;

  var d = body.split("");
  var last = d[5];
  var middle;

  if (last === "0" || last === "1" || last === "2") {
    middle = d[0] + d[1] + last + "0000" + d[2] + d[3] + d[4];
  } else if (last === "3") {
    middle = d[0] + d[1] + d[2] + "00000" + d[3] + d[4];
  } else if (last === "4") {
    middle = d[0] + d[1] + d[2] + d[3] + "00000" + d[4];
  } else {
    middle = d[0] + d[1] + d[2] + d[3] + d[4] + "0000" + last;
  }

  var eleven = numberSystem + middle;
  return eleven + checkDigit(eleven);
}

/* The standard modulo-10 check digit, for any length. */
function checkDigit(partial) {
  var sum = 0;
  var digitsReversed = String(partial).split("").reverse();
  for (var i = 0; i < digitsReversed.length; i++) {
    var n = parseInt(digitsReversed[i], 10);
    sum += (i % 2 === 0) ? n * 3 : n;
  }
  return String((10 - (sum % 10)) % 10);
}

/* Every form of a code worth trying, most likely first, no duplicates. Open
 * Food Facts indexes mostly in EAN-13. */
function forms(raw) {
  var c = String(raw || "").replace(/\D/g, "");
  if (!c) return [];

  var out = [c];

  /* UPC-E expands to UPC-A, which pads to EAN-13. */
  if (c.length === 6 || c.length === 7 || c.length === 8) {
    var upca = expandUPCE(c);
    if (upca) {
      out.push(upca);
      out.push("0" + upca);
    }
  }

  /* UPC-A pads to EAN-13. */
  if (c.length === 12) out.push("0" + c);

  /* EAN-13 with a leading zero IS a UPC-A. */
  if (c.length === 13 && c[0] === "0") out.push(c.slice(1));

  /* ITF-14 wraps an EAN-13: drop the packaging indicator and the check. */
  if (c.length === 14) {
    var inner = c.slice(1, 13);
    out.push(inner + checkDigit(inner));
    out.push(c.slice(1));
  }

  return out.filter(function (v, i, a) { return v && a.indexOf(v) === i; });
}

/* What the camera hands over is not always a number: a QR code on a package
 * usually carries a GS1 Digital Link — a URL with the GTIN after "/01/". */
function digits(payload) {
  let p = String(payload || "").trim();
  if (!p) return null;

  /* Symbology identifiers some readers prepend: ]d2 Data Matrix, ]Q3 QR,
   * ]e0 DataBar, ]C1 Code 128. Three characters, always. */
  if (/^\][A-Za-z][0-9]/.test(p)) p = p.slice(3);

  /* GS1 Digital Link, in any of its spellings. */
  const link = p.match(/\/01\/(\d{14})(?:[\/?#]|$)/);
  if (link) return link[1];

  /* GS1 element string. FNC1 arrives as \u001d; the (01) form is what a
   * human types. The GTIN is the fourteen digits after AI 01. */
  const bare = p.replace(/\u001d/g, "").replace(/[()]/g, "");
  const element = bare.match(/^01(\d{14})/);
  if (element && !/^\d{8}$|^\d{12,14}$/.test(p)) return element[1];

  /* Anything else: a plain barcode, possibly with spaces or dashes. */
  const plain = p.replace(/[^0-9]/g, "");
  if (plain.length >= 6 && plain.length <= 14) return plain;

  /* Digits alone that are too long to be a barcode: the payload carried
   * something else — a URL without a GTIN, a serial. Not a lookup. */
  return null;
}

module.exports = { forms: forms, expandUPCE: expandUPCE, checkDigit: checkDigit, digits: digits };
