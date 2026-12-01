/* Illustration.dish(adaptedResult, catalogue) draws an SVG from the
 * ingredients AFTER adaptation, so the picture never contradicts the card.
 * Deterministic: same recipe and profile, same image. */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) module.exports = factory();
  else root.Illustration = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ---------- food palette ----------
   * [colour, shape, weight]  weight: 3 = base of the dish, 2 = topping, 1 = touch */
  var INGREDIENTS = {
    wheat_flour: ["#E6CB93", "powder", 3], oat_flour: ["#DEC49B", "powder", 3],
    rice_flour: ["#EDE3CE", "powder", 3], chickpea_flour: ["#E0C583", "powder", 3],
    gf_flour_blend: ["#E9DCBE", "powder", 3], breadcrumbs: ["#DBB782", "grain", 2],
    gf_breadcrumbs: ["#E4CDA6", "grain", 2], rolled_oats: ["#D9C49A", "grain", 3],
    wheat_pasta: ["#E9C97F", "strand", 3], rice_pasta: ["#EFE2CB", "strand", 3],
    rice: ["#F1EADB", "grain", 3], couscous: ["#E6CE9B", "grain", 3], quinoa: ["#D8C6A4", "grain", 3],
    flour_tortillas: ["#E7CE9C", "powder", 3], corn_tortillas: ["#EFCF80", "powder", 3],
    cornstarch: ["#F2ECDE", "powder", 1],

    egg: ["#F2C64E", "round", 2], applesauce: ["#E3CE93", "arc", 2],
    mashed_banana: ["#EBD588", "arc", 2], ground_flaxseed: ["#9E7A50", "powder", 1],
    chia_seeds: ["#4C4237", "powder", 1], aquafaba: ["#EDE6D3", "arc", 1],

    cow_milk: ["#F6F1E4", "arc", 2], soy_beverage: ["#EFE7D2", "arc", 2],
    oat_beverage: ["#EDE2CC", "arc", 2], coconut_milk: ["#F8F5EC", "arc", 2],
    butter: ["#F0D479", "drop", 1], dairy_free_margarine: ["#F2DA92", "drop", 1],
    heavy_cream: ["#F7F2E5", "arc", 2], plain_yogurt: ["#F6F2E8", "arc", 2],
    greek_yogurt: ["#F4F0E6", "arc", 2], soy_yogurt: ["#EFE8D6", "arc", 2],
    coconut_yogurt: ["#F8F5EC", "arc", 2],
    cheddar: ["#E79B33", "chunk", 2], mozzarella: ["#F4EEDD", "chunk", 2],
    parmesan: ["#EBD9A8", "powder", 1], nutritional_yeast: ["#E0B84E", "powder", 1],

    olive_oil: ["#B7A03C", "drop", 1], canola_oil: ["#E2C558", "drop", 1],
    mashed_avocado: ["#7E9B4E", "arc", 2],
    peanut_butter: ["#BE8347", "drop", 2], sunflower_seed_butter: ["#A98A55", "drop", 2],
    soy_butter: ["#B79A62", "drop", 2], tahini: ["#D3BC86", "drop", 2],
    almond_butter: ["#B98D5E", "drop", 2], walnuts: ["#9C7248", "round", 1],

    chicken: ["#D8A778", "chunk", 3], ground_turkey: ["#C99672", "chunk", 3],
    white_fish: ["#EBDCC6", "chunk", 3], salmon: ["#E8926B", "chunk", 3],
    shrimp: ["#EE9F80", "chunk", 2], firm_tofu: ["#F1EBDA", "chunk", 3],
    lentils: ["#9A7A4E", "round", 3], chickpeas: ["#D8BC7E", "round", 3],

    honey: ["#E0A32C", "drop", 1], maple_syrup: ["#B5722C", "drop", 1],
    sugar: ["#F4EFE3", "powder", 1], dates: ["#7A5136", "round", 2],

    banana: ["#EDD264", "round", 2], apple: ["#C5533A", "round", 2],
    mango: ["#EFA22F", "round", 2], blueberries: ["#5A5A93", "round", 1],
    raisins: ["#7B5340", "round", 1], dried_apricots: ["#DE9440", "round", 1],
    lemon_juice: ["#EFDD73", "drop", 1],

    sweet_potato: ["#DE8B41", "chunk", 3], butternut_squash: ["#E5A03F", "chunk", 3],
    carrot: ["#DE7F32", "chunk", 2], raw_carrot: ["#E88A38", "chunk", 2],
    cucumber: ["#8FAE5E", "round", 2], zucchini: ["#7C9E4F", "round", 2],
    spinach: ["#4F7A3E", "leaf", 2], green_peas: ["#6E9B45", "round", 2],
    bell_pepper: ["#CE4C39", "chunk", 2], broccoli: ["#557F42", "leaf", 2],
    onion: ["#E8DFC9", "arc", 1], garlic: ["#EFE8D6", "round", 1],
    crushed_tomatoes: ["#C24A2E", "arc", 3],

    dijon_mustard: ["#D8B23F", "drop", 1], salt: ["#F5F2EA", "powder", 1],
    cinnamon: ["#9A6238", "powder", 1], vanilla: ["#C4A578", "drop", 1],
    basil: ["#4E7B3C", "leaf", 1], ginger: ["#D7B36A", "powder", 1],
    soy_sauce: ["#4A3226", "arc", 1], tamari: ["#4A3226", "arc", 1],
    coconut_aminos: ["#6B4A33", "arc", 1], fish_sauce: ["#8A6437", "drop", 1],
    baking_powder: ["#F5F2EA", "powder", 1], baking_soda: ["#F5F2EA", "powder", 1],
    unsalted_broth: ["#E4D7B4", "arc", 2], water: ["#EDF1EE", "arc", 1]
  };

  var BY_ROLE = {
    flour: ["#E6CB93", "powder", 3], protein: ["#D8A778", "chunk", 3],
    vegetable: ["#7C9E4F", "round", 2], fruit: ["#D98A50", "round", 2],
    dairy: ["#F5F0E3", "arc", 2], liquid: ["#EAE3D0", "arc", 2],
    fat: ["#E2C558", "drop", 1], binder: ["#E3CE93", "arc", 1],
    sweetener: ["#C98A34", "drop", 1], topping: ["#9C7248", "round", 1],
    seasoning: ["#C8B994", "powder", 1], leavening: ["#F5F2EA", "powder", 1]
  };

  var BACKGROUND_TINTS = {
    Breakfast: ["#F7F1E4", "#EFE4CE"],
    Meal:      ["#EDF2EA", "#DFEAD9"],
    Snack:     ["#F8EFF3", "#F0E1E9"],
    Dessert:   ["#F4EFF6", "#E8E0EF"]
  };

  /* ---------- deterministic randomness ---------- */
  function seed(text) {
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function randomFrom(state) {
    return function () {
      state |= 0; state = (state + 0x6D2B79F5) | 0;
      var t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var r2 = function (n) { return Math.round(n * 100) / 100; };
  function darken(hex, k) {
    var n = parseInt(hex.slice(1), 16);
    var r = Math.round(((n >> 16) & 255) * k), v = Math.round(((n >> 8) & 255) * k), b = Math.round((n & 255) * k);
    return "#" + (1 << 24 | r << 16 | v << 8 | b).toString(16).slice(1);
  }

  /* ---------- shapes ---------- */
  function blob(cx, cy, r, rnd, points) {
    points = points || 9;
    var d = "", i, a, rr, x, y;
    for (i = 0; i < points; i++) {
      a = (i / points) * Math.PI * 2;
      rr = r * (0.9 + rnd() * 0.2);
      x = cx + Math.cos(a) * rr; y = cy + Math.sin(a) * rr * 0.94;
      d += (i === 0 ? "M" : "L") + r2(x) + " " + r2(y);
    }
    return d + "Z";
  }
  function dropPath(cx, cy, t) {
    return "M" + r2(cx) + " " + r2(cy - t) +
      "C" + r2(cx + t * 0.85) + " " + r2(cy - t * 0.15) +
      " " + r2(cx + t * 0.6) + " " + r2(cy + t) +
      " " + r2(cx) + " " + r2(cy + t) +
      "C" + r2(cx - t * 0.6) + " " + r2(cy + t) +
      " " + r2(cx - t * 0.85) + " " + r2(cy - t * 0.15) +
      " " + r2(cx) + " " + r2(cy - t) + "Z";
  }
  function leafPath(cx, cy, t, rot) {
    return '<path d="M' + r2(cx - t) + " " + r2(cy) +
      "Q" + r2(cx) + " " + r2(cy - t * 0.95) + " " + r2(cx + t) + " " + r2(cy) +
      "Q" + r2(cx) + " " + r2(cy + t * 0.95) + " " + r2(cx - t) + " " + r2(cy) +
      'Z" transform="rotate(' + r2(rot) + " " + r2(cx) + " " + r2(cy) + ')"';
  }

  function draw(shape, cx, cy, t, colour, rnd) {
    var rot = rnd() * 360, o = "", i;
    if (shape === "chunk") {
      return '<rect x="' + r2(cx - t) + '" y="' + r2(cy - t * 0.78) + '" width="' + r2(t * 2) +
        '" height="' + r2(t * 1.56) + '" rx="' + r2(t * 0.42) + '" fill="' + colour +
        '" transform="rotate(' + r2(rot * 0.16 - 8) + " " + r2(cx) + " " + r2(cy) + ')"/>';
    }
    if (shape === "round") {
      for (i = 0; i < 3; i++) {
        var a = rot + i * 118, d = t * 0.72;
        o += '<circle cx="' + r2(cx + Math.cos(a * Math.PI / 180) * d) + '" cy="' +
          r2(cy + Math.sin(a * Math.PI / 180) * d * 0.9) + '" r="' + r2(t * 0.6) + '" fill="' + colour + '"/>';
      }
      return o;
    }
    if (shape === "grain") {
      for (i = 0; i < 5; i++) {
        var ag = rot + i * 72;
        o += '<ellipse cx="' + r2(cx + Math.cos(ag * Math.PI / 180) * t * 0.8) + '" cy="' +
          r2(cy + Math.sin(ag * Math.PI / 180) * t * 0.7) + '" rx="' + r2(t * 0.46) + '" ry="' + r2(t * 0.26) +
          '" fill="' + colour + '" transform="rotate(' + r2(ag * 0.7) + " " + r2(cx) + " " + r2(cy) + ')"/>';
      }
      return o;
    }
    if (shape === "strand") {
      for (i = 0; i < 3; i++) {
        var dy = (i - 1) * t * 0.62;
        o += '<path d="M' + r2(cx - t * 1.5) + " " + r2(cy + dy) + "q" + r2(t * 0.75) + " " + r2(-t * 0.5) +
          " " + r2(t * 1.5) + " 0 q" + r2(t * 0.75) + " " + r2(t * 0.5) + " " + r2(t * 1.5) + ' 0" fill="none" stroke="' +
          colour + '" stroke-width="' + r2(t * 0.42) + '" stroke-linecap="round"/>';
      }
      return o;
    }
    if (shape === "arc") {
      return '<path d="M' + r2(cx - t * 1.35) + " " + r2(cy) + "a" + r2(t * 1.35) + " " + r2(t * 0.95) +
        " 0 0 1 " + r2(t * 2.7) + ' 0" fill="none" stroke="' + colour + '" stroke-width="' + r2(t * 0.6) +
        '" stroke-linecap="round" transform="rotate(' + r2(rot * 0.3 - 15) + " " + r2(cx) + " " + r2(cy) + ')"/>';
    }
    if (shape === "drop") return '<path d="' + dropPath(cx, cy, t * 0.95) + '" fill="' + colour + '"/>';
    if (shape === "leaf") return "<" + "path " + leafPath(cx, cy, t * 1.15, rot * 0.4 - 20).slice(6) + ' fill="' + colour + '"/>';
    /* powder */
    for (i = 0; i < 7; i++) {
      o += '<circle cx="' + r2(cx + (rnd() - 0.5) * t * 2.6) + '" cy="' + r2(cy + (rnd() - 0.5) * t * 2.2) +
        '" r="' + r2(t * 0.19 + rnd() * t * 0.1) + '" fill="' + colour + '"/>';
    }
    return o;
  }

  /* ---------- composition ---------- */
  function visualOf(id, role, catalogue) {
    if (INGREDIENTS[id]) return INGREDIENTS[id];
    var def = catalogue[id];
    var r = role || (def && def.roles && def.roles[0]) || "seasoning";
    return BY_ROLE[r] || BY_ROLE.seasoning;
  }

  function dish(result, catalogue, category) {
    var visible = result.ingredients.filter(function (i) {
      return i.status !== "omitted" && i.status !== "blocked";
    }).map(function (i) {
      var id = i.to || i.id;
      var v = visualOf(id, i.role, catalogue);
      return { id: id, colour: v[0], shape: v[1], weight: v[2] };
    });

    var key = result.id + "|" + visible.map(function (v) { return v.id; }).join(",");
    var rnd = randomFrom(seed(key));
    var tint = BACKGROUND_TINTS[category] || BACKGROUND_TINTS.Meal;

    var sorted = visible.slice().sort(function (a, b) { return b.weight - a.weight; });
    var base = sorted[0] || { colour: "#E9E3D2", shape: "powder" };
    var accents = [];
    var seen = {};
    sorted.slice(1).forEach(function (v) {
      if (seen[v.colour + v.shape] || accents.length >= 6) return;
      seen[v.colour + v.shape] = 1;
      accents.push(v);
    });

    var cx = 160, cy = 126, uid = "b" + (seed(key) % 100000);
    var s = '<svg viewBox="0 0 320 240" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true" preserveAspectRatio="xMidYMid slice">';
    s += '<defs><clipPath id="' + uid + '"><circle cx="' + cx + '" cy="' + cy + '" r="74"/></clipPath>' +
      '<linearGradient id="g' + uid + '" x1="0" y1="0" x2="0.6" y2="1">' +
      '<stop offset="0" stop-color="' + tint[0] + '"/><stop offset="1" stop-color="' + tint[1] + '"/></linearGradient>' +
      '<radialGradient id="o' + uid + '" cx="0.5" cy="0.5" r="0.5">' +
      '<stop offset="0.62" stop-color="#1B211B" stop-opacity="0"/>' +
      '<stop offset="1" stop-color="#1B211B" stop-opacity="0.17"/></radialGradient></defs>';
    s += '<rect width="320" height="240" fill="url(#g' + uid + ')"/>';

    /* crumbs on the table: seeded positions, never the same twice */
    accents.slice(0, 3).forEach(function (a, i) {
      var ang = (seed(a.id + key) % 360) * Math.PI / 180;
      var d0 = 112 + rnd() * 26;
      var px = cx + Math.cos(ang) * d0, py = cy + Math.sin(ang) * d0 * 0.78;
      var dist = Math.sqrt((px - cx) * (px - cx) + (py - cy) * (py - cy));
      if (dist < 104) { px = cx + (px - cx) / dist * 106; py = cy + (py - cy) / dist * 106; }
      px = Math.max(24, Math.min(296, px)); py = Math.max(24, Math.min(216, py));
      s += '<g opacity=".6">' + draw(a.shape, px, py, 7 + rnd() * 3, a.colour, rnd) + "</g>";
    });

    s += '<ellipse cx="' + cx + '" cy="' + (cy + 84) + '" rx="86" ry="12" fill="#1B211B" opacity=".08"/>';
    s += '<circle cx="' + cx + '" cy="' + cy + '" r="90" fill="#FCFBF6"/>';
    s += '<circle cx="' + cx + '" cy="' + cy + '" r="90" fill="none" stroke="#1B211B" opacity=".12" stroke-width="1.5"/>';
    s += '<circle cx="' + cx + '" cy="' + cy + '" r="76" fill="#F8F5EC"/>';

    s += '<g clip-path="url(#' + uid + ')">';

    /* The base is drawn by its NATURE: a soup fills the bowl, something in
     * pieces sits as pieces, a bake forms a dome. */
    var mode = (base.shape === "arc") ? "liquid" : (base.shape === "chunk" ? "pieces" : "dome");
    if (mode === "liquid") {
      s += '<circle cx="' + cx + '" cy="' + cy + '" r="74" fill="' + base.colour + '"/>';
      s += '<circle cx="' + cx + '" cy="' + (cy + 10) + '" r="70" fill="' + darken(base.colour, 0.92) + '"/>';
      s += '<path d="M' + (cx - 46) + " " + (cy + 6) + "q23 -20 46 0 q23 20 46 0" +
        '" fill="none" stroke="#FFFFFF" opacity=".3" stroke-width="5" stroke-linecap="round"/>';
    } else if (mode === "pieces") {
      s += '<circle cx="' + cx + '" cy="' + cy + '" r="72" fill="' + base.colour + '" opacity=".3"/>';
      for (var c = 0; c < 5; c++) {
        var ac = c * 72 + rnd() * 26;
        s += draw("chunk", cx + Math.cos(ac * Math.PI / 180) * (16 + rnd() * 24),
          cy + Math.sin(ac * Math.PI / 180) * (15 + rnd() * 22), 15 + rnd() * 6, base.colour, rnd);
      }
    } else {
      s += '<path d="' + blob(cx, cy + 9, 64, rnd, 11) + '" fill="' + darken(base.colour, 0.86) + '"/>';
      s += '<path d="' + blob(cx, cy + 1, 65, rnd, 11) + '" fill="' + base.colour + '"/>';
      if (base.shape === "strand" || base.shape === "grain") {
        for (var k = 0; k < 8; k++) {
          var ab = k * 45 + rnd() * 22;
          s += draw(base.shape, cx + Math.cos(ab * Math.PI / 180) * (18 + rnd() * 24),
            cy + Math.sin(ab * Math.PI / 180) * (16 + rnd() * 22), 11, darken(base.colour, 0.84), rnd);
        }
      }
    }

    /* toppings: enough of them for the bowl to look full */
    var n = accents.length;
    accents.forEach(function (a, i) {
      var reps = n <= 2 ? 3 : (n <= 4 ? 2 : 1);
      for (var j = 0; j < reps; j++) {
        var idx = i + j * n;
        var ang = idx * 137.508 + (seed(a.id) % 70);
        var ray = 13 + 42 * Math.sqrt((idx + 0.55) / Math.max(n * reps, 1));
        s += draw(a.shape, cx + Math.cos(ang * Math.PI / 180) * ray,
          cy + Math.sin(ang * Math.PI / 180) * ray * 0.93, 12 + rnd() * 5, a.colour, rnd);
      }
    });
    s += "</g>";

    s += '<circle cx="' + cx + '" cy="' + cy + '" r="74" fill="url(#o' + uid + ')"/>';
    s += '<circle cx="' + cx + '" cy="' + cy + '" r="76" fill="none" stroke="#1B211B" opacity=".1" stroke-width="1"/>';
    s += '<path d="M' + (cx - 58) + " " + (cy - 52) + "a76 76 0 0 1 44 -21" +
      '" fill="none" stroke="#FFFFFF" opacity=".8" stroke-width="3.5" stroke-linecap="round"/>';
    return s + "</svg>";
  }

  /* ---------- allergen glyphs (monoline, currentColor) ---------- */
  var GLYPHS = {
    milk: '<path d="M7 3h6v3l2 3v9H5v-9l2-3z"/><path d="M7 6h6"/>',
    egg: '<path d="M10 3c3 0 5 4.2 5 7.6C15 14.3 12.8 17 10 17s-5-2.7-5-6.4C5 7.2 7 3 10 3z"/>',
    peanut: '<path d="M7.4 4.2c2 0 2.6 1.6 3.4 2.8.9 1.3 2.4 1.6 2.4 3.6 0 2.2-1.6 3.9-3.6 3.9-2 0-2.7-1.5-3.5-2.7C5.2 10.5 3.7 10 3.7 8.1c0-2.1 1.7-3.9 3.7-3.9z" transform="translate(3 1)"/><path d="M8.6 8.6l2.8 2.8"/>',
    tree_nut: '<circle cx="10" cy="10" r="6.5"/><path d="M10 3.5v13M7 5.2c1.6 2.4 1.6 7.2 0 9.6M13 5.2c-1.6 2.4-1.6 7.2 0 9.6"/>',
    wheat: '<path d="M10 17V7"/><path d="M10 7.5c0-2 1.2-3.4 3-3.9.3 2.1-.8 3.6-3 3.9zM10 7.5c0-2-1.2-3.4-3-3.9-.3 2.1.8 3.6 3 3.9zM10 12c0-2 1.2-3.4 3-3.9.3 2.1-.8 3.6-3 3.9zM10 12c0-2-1.2-3.4-3-3.9-.3 2.1.8 3.6 3 3.9z"/>',
    soy: '<path d="M4.5 12.5c0-4 3.5-7.5 7.5-7.5 2 0 3.5 1.5 3.5 3.5 0 4-3.5 7.5-7.5 7.5-2 0-3.5-1.5-3.5-3.5z"/><circle cx="8" cy="12.5" r="1.4"/><circle cx="11.8" cy="9" r="1.4"/>',
    sesame: '<ellipse cx="7" cy="8" rx="1.8" ry="2.8" transform="rotate(-25 7 8)"/><ellipse cx="12.5" cy="7" rx="1.8" ry="2.8" transform="rotate(20 12.5 7)"/><ellipse cx="10" cy="13" rx="1.8" ry="2.8" transform="rotate(-8 10 13)"/>',
    fish: '<path d="M3 10c2.6-3 5.6-4.5 8.6-4.5 2.4 0 4.2 1.8 5.4 4.5-1.2 2.7-3 4.5-5.4 4.5C8.6 14.5 5.6 13 3 10z"/><path d="M3 10L1.2 7v6L3 10z"/><circle cx="12.6" cy="9" r=".9"/>',
    shellfish: '<path d="M15 5.5c-4 0-7.5 2.4-7.5 5.4 0 2.2 1.8 3.8 4 3.8 2 0 3.5-1.3 3.5-3"/><path d="M7.5 11c-1.6 0-3-.9-3.6-2.3M15 5.5c1.2-.6 2-1.5 2.3-2.5"/><circle cx="14.4" cy="7.6" r=".8"/>',
    mustard: '<path d="M8 3h4v2.2l1.6 2.3V17H6.4V7.5L8 5.2z"/><path d="M6.4 10h7.2"/>',
    sulphites: '<path d="M8 3h4v4.4l3.3 7.1c.5 1.1-.2 2.5-1.5 2.5H6.2c-1.3 0-2-1.4-1.5-2.5L8 7.4V3z"/><circle cx="9" cy="13.4" r="1"/><circle cx="11.8" cy="15" r=".8"/>'
  };
  function glyph(id) {
    return '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (GLYPHS[id] || '<circle cx="10" cy="10" r="6"/>') + "</svg>";
  }

  return { dish: dish, glyph: glyph, visualOf: visualOf };
});
