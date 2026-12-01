/* A paywall in the client can be read around, so the server decides who
 * receives a paid recipe. The safety tables are never behind it. */
"use strict";

const Barcode = require("../engine/barcode.js");
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { verifySignature, relevantEvent, createSession } = require("./stripe.js");
const Apple = require("./apple.js");
const { TERMS_EN, PRIVACY_EN, TERMS_FR, PRIVACY_FR } = require("./legal-pages.js");
const Ratings = require("./ratings.js");

const root = path.join(__dirname, "..");
const dist = path.join(root, "dist");
const PORT = process.env.PORT || 8787;
/* Accounts, ratings and the product cache. In production DATA_DIR is a
 * persistent disk; elsewhere the files sit beside the server. */
const DATA_DIR = process.env.DATA_DIR || __dirname;
const ACCOUNTS_FILE = path.join(DATA_DIR, "accounts.json");
const SECRET_WEBHOOK = process.env.STRIPE_WEBHOOK_SECRET || "";
const GRACE_DAYS = 3;   /* access is not cut the second a payment fails */

/* ---------- accounts, kept in one file ---------- */
function readAccounts() {
  try { return JSON.parse(fs.readFileSync(ACCOUNTS_FILE, "utf8")); }
  catch (e) { return { accounts: {}, tokens: {} }; }
}
/* Written to a sibling file and renamed over the original. */
function writeAccounts(db) {
  const tmp = ACCOUNTS_FILE + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, ACCOUNTS_FILE);
}

/* Thirty days. A token used to live forever: a phone lost in 2026 could still
 * rate recipes in 2030. */
const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;
/* 254 characters is the most an address can be; anything longer is not
 * an address, it is a payload. */
function normaliseEmail(c) { return String(c || "").trim().toLowerCase().slice(0, 254); }
function newToken() { return crypto.randomBytes(24).toString("hex"); }
/* Stored hashed: a copy of accounts.json must not be a copy of every live
 * session. The token itself never rests on the server. */
function hashToken(token) { return crypto.createHash("sha256").update(String(token)).digest("hex"); }
/* Ratings are keyed on this rather than the address: the file must not read
 * as a list of parents of allergic children. */
function hashEmail(email) { return crypto.createHash("sha256").update("bouchees:" + String(email)).digest("hex").slice(0, 32); }

/* ---------- product lookups: cache and budget ---------- */

/* Shared across every caller. Hits keep for thirty days, misses for a day.
 * Persisted beside accounts.json so a redeploy does not start cold. */
const CACHE_FILE = path.join(DATA_DIR, "product-cache.json");
/* Products found once, shipped in the repository, so a new server or an
 * empty disk does not start cold. */
const SEED_FILE = path.join(__dirname, "..", "data", "products-seen.json");

/* Open Food Facts asks for this line wherever its data is shown. Set again on
 * the way out of the cache, so an entry stored under an older shape has it. */
const OFF_ATTRIBUTION = "Data from Open Food Facts, ODbL licence (opendatacommons.org/licenses/odbl/1-0)";
function withAttribution(payload) {
  const out = Object.assign({}, payload, { attribution: OFF_ATTRIBUTION });
  delete out.assignment;
  return out;
}

const ProductCache = (function () {
  const HIT_TTL = 30 * 24 * 3600 * 1000, MISS_TTL = 24 * 3600 * 1000, MAX = 50000;
  let table = {};
  let seed = {};
  try { seed = JSON.parse(fs.readFileSync(SEED_FILE, "utf8")); } catch (e) { seed = {}; }
  try { table = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")); } catch (e) { table = {}; }
  let timer = null;
  function persist() {
    timer = null;
    try {
      const tmp = CACHE_FILE + "." + process.pid + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(table));
      fs.renameSync(tmp, CACHE_FILE);
    } catch (e) { /* the cache is a convenience; losing it costs a lookup */ }
  }
  /* Written within five seconds of a change, never on every scan: the old
   * rule wrote every twenty, and a server that saw nineteen never wrote. */
  function schedulePersist() { if (!timer) timer = setTimeout(persist, 5000).unref(); }
  return {
    get: function (code) {
      const e = table[code];
      /* The seed wins over a cached miss: a product found once does not
       * vanish because one later lookup came back empty. */
      if (seed[code]) return { hit: true, payload: seed[code] };
      if (e) {
        if (Date.now() - e.at > (e.hit ? HIT_TTL : MISS_TTL)) { delete table[code]; }
        else return e;
      }
      return null;
    },
    set: function (code, entry) {
      entry.at = Date.now();
      table[code] = entry;
      if (Object.keys(table).length > MAX) table = {};
      schedulePersist();
    },
    /* Cancels the deferred write. A closed server must not write its table
     * five seconds later into a file another instance has since taken over
     * — which is how one test's miss reached the next test. */
    close: function () { if (timer) { clearTimeout(timer); timer = null; } },
    /* Every product found since the seed, for the cycle to fold in. */
    _hits: function () {
      const out = {};
      Object.keys(table).forEach(function (k) { if (table[k].hit && !seed[k]) out[k] = table[k].payload; });
      return out;
    },
    /* For the tests, and for a rebuild after a change to the shape. */
    _reset: function () { table = {}; },
    _size: function () { return Object.keys(table).length; },
    _flush: persist
  };
})();

/* Uncached product lookups one address may start in a minute. */
const LOOKUPS_PER_CLIENT = 10;

/* A sliding minute, kept below Open Food Facts' fifteen per address. */
const OffBudget = (function () {
  const PER_MINUTE = Number(process.env.OFF_BUDGET_PER_MINUTE) || 12;
  let marks = [];
  function prune() {
    const cutoff = Date.now() - 60000;
    marks = marks.filter(function (t) { return t > cutoff; });
  }
  return {
    available: function () {
      prune();
      return marks.length < PER_MINUTE;
    },
    take: function () {
      prune();
      if (marks.length >= PER_MINUTE) return false;
      marks.push(Date.now());
      return true;
    },
    secondsUntilFree: function () {
      prune();
      if (marks.length < PER_MINUTE) return 0;
      return Math.max(1, Math.ceil((marks[0] + 60000 - Date.now()) / 1000));
    },
    _reset: function () { marks = []; }
  };
})();

function missing(raw, forms, via) {
  return {
    error: "product not found",
    scanned: raw,
    tried: forms,
    via: via,
    contribute: "https://world.openfoodfacts.org/cgi/product.pl?code=" + forms[0]
  };
}

/* ---------- entitlement ---------- */
function activeFrom(a) {
  if (!a) return false;
  if (a.status === "active") return true;
  if (a.status === "past_due" && a.periodEnd)
    return Date.now() < new Date(a.periodEnd).getTime() + GRACE_DAYS * 864e5;
  return false;
}
/* Two subscription sources, Stripe on the web and Apple on iOS. An
 * account may hold both; either one is enough, and nobody is charged twice. */
function subscriptionActive(account) {
  if (!account) return false;
  return activeFrom(account.subscription) || activeFrom(account.appleSubscription);
}
/* Entitlement in the pool model: a free recipe goes to everyone, any other
 * body goes to a subscriber only. The catalogue itself is public. */
function canReadBody(card, account) {
  return !!(card && (card.free || subscriptionActive(account)));
}

/* ---------- reading the published content ---------- */
function loadManifest() {
  return JSON.parse(fs.readFileSync(path.join(dist, "manifest.json"), "utf8"));
}
let catalogueCache = null;
function loadCatalogue() {
  const p = path.join(dist, "catalogue.json");
  const stat = fs.statSync(p);
  if (!catalogueCache || catalogueCache.mtime !== stat.mtimeMs) {
    const list = JSON.parse(fs.readFileSync(p, "utf8"));
    const byId = {};
    list.forEach(function (c) { byId[c.id] = c; });
    catalogueCache = { mtime: stat.mtimeMs, list: list, byId: byId };
  }
  return catalogueCache;
}
function loadBody(id) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) return null;
  try { return JSON.parse(fs.readFileSync(path.join(dist, "recipes", id + ".json"), "utf8")); }
  catch (e) { return null; }
}

/* ---------- HTTP ---------- */
function json(res, code, body) {
  const s = JSON.stringify(body);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(s),
    "Cache-Control": "no-store"
  });
  res.end(s);
}
/* Sixty-four kilobytes is forty times the largest body any route here
 * expects. Without a ceiling, one request of a few gigabytes exhausts the
 * server's memory: the chunks are kept until the end of the stream. */
const MAX_BODY = 64 * 1024;

function rawBody(req) {
  return new Promise(function (res, rej) {
    const m = [];
    let total = 0;
    req.on("data", function (c) {
      total += c.length;
      if (total > MAX_BODY) {
        /* Stop reading, answer, then let the handler close the socket: a
         * destroy here would reset the connection before the 413 goes out. */
        req.pause();
        const e = new Error("body too large");
        e.status = 413;
        return rej(e);
      }
      m.push(c);
    });
    req.on("end", function () { res(Buffer.concat(m)); });
    req.on("error", rej);
  });
}
/* The JSON object a request carries. Anything else is the caller's error. */
async function jsonBody(req) {
  const raw = await rawBody(req);
  let value = null;
  try { value = JSON.parse(raw.toString("utf8")); } catch (e) { value = null; }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    const e = new Error("invalid JSON");
    e.status = 400;
    throw e;
  }
  return value;
}
/* The caller's address: from the header the host names in CLIENT_IP_HEADER,
 * which a client cannot forge; otherwise the first X-Forwarded-For entry. */
function clientAddress(req, header) {
  const direct = req.socket.remoteAddress || "unknown";
  if (header) return String(req.headers[header] || "").split(",")[0].trim().slice(0, 64) || direct;
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim().slice(0, 64);
  return forwarded || direct;
}
/* A token is stored under its hash, with the email and the issue time.
 * Past its lifetime it is deleted on sight. */
function validToken(db, token) {
  const key = hashToken(token);
  const entry = db.tokens[key];
  if (!entry) return null;
  if (Date.now() - (entry.issuedAt || 0) > TOKEN_TTL_MS) {
    delete db.tokens[key];
    return null;
  }
  return entry.email;
}

/* The receipt is the key: a bearer with two dots is a signed Apple
 * transaction, verified up to Apple's root. */
function accountFromRequest(req, db, apple) {
  const auth = req.headers.authorization || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  if ((token.match(/\./g) || []).length === 2) return accountFromReceipt(token, apple);
  const email = validToken(db, token);
  return email ? db.accounts[email] || null : null;
}

function accountFromReceipt(jws, apple) {
  const v = Apple.verifyJWS(jws, apple);
  if (!v.ok) return null;
  const state = Apple.subscriptionFrom(v.payload, apple);
  if (!state.ok) return null;
  return { email: null, fromReceipt: true,
           appleSubscription: { status: state.status, periodEnd: state.periodEnd } };
}

/* One lookup in flight per code: twenty parents scanning the same Cheerios
 * at once share one request instead of spending twenty. */
const inFlight = {};
function lookupProduct(ctx) {
  const key = Barcode.digits(ctx.url.searchParams.get("code")) || "";
  if (key && inFlight[key]) return inFlight[key];
  const p = lookupProductOnce(ctx).finally(function () { delete inFlight[key]; });
  if (key) inFlight[key] = p;
  return p;
}

async function lookupProductOnce(ctx) {
  /* GS1-aware: a QR or a Data Matrix hands over a URL or an element string,
   * and keeping only their digits gave a seventeen-digit key that nothing
   * indexes. `digits` finds the GTIN inside, or says there is none. */
  const raw = Barcode.digits(ctx.url.searchParams.get("code"));
  if (!raw) {
    return { status: 400, body: { error: "no barcode in this code",
                          scanned: String(ctx.url.searchParams.get("code") || "").slice(0, 80) } };
  }

  const forms = Barcode.forms(raw);
  if (!forms.length) return { status: 400, body: { error: "invalid barcode" } };

  /* The cache answers first, for everyone: Open Food Facts counts product
   * reads PER ADDRESS, and this server is one address for every parent. */
  /* Keyed on the canonical form — the longest, which is the thirteen-digit
   * one — so a UPC-A and its EAN-13 twin share one entry. */
  const key = forms.reduce(function (a, b) { return b.length > a.length ? b : a; }, forms[0]);
  const known = ProductCache.get(key);
  if (known) {
    if (known.hit) return { status: 200, body: withAttribution(known.payload) };
    return { status: 404, body: missing(raw, forms, "cache") };
  }

  /* One caller cannot spend the shared budget alone: its uncached lookups
   * are counted per address. Answers from the cache are never limited. */
  if (!rateLimit("product:" + ctx.client, LOOKUPS_PER_CLIENT)) {
    return { status: 429, body: { error: "too many requests", scanned: raw } };
  }

  /* The budget stops us before the ban does: twelve a minute, under their
   * fifteen: when it is spent, the answer is "try again shortly", not eight
   * requests that will all be refused. */
  if (!OffBudget.available()) {
    return { status: 503, body: {
    error: "product database unavailable",
    retryAfterSeconds: OffBudget.secondsUntilFree(),
    scanned: raw
    } };
  }

  const fields = "product_name,product_name_fr,brands,ingredients_text_fr," +
               "ingredients_text,allergens_tags,traces_tags,image_small_url";
  const headers = {
    /* The fallback names a domain that resolves. The old one, ".example",
     * gave Open Food Facts no one to contact before blocking an address. */
    "User-Agent": process.env.OFF_USER_AGENT || "Bouchees/1.0 (https://bouchees-production.up.railway.app)"
  };

  /* Food only: the sibling databases hold nothing edible and each miss
   * cost a call. */
  const steps = forms.slice().sort(function (a, b) { return b.length - a.length; })
    .map(function (form) { return { host: "world.openfoodfacts.org", kind: "food", form: form }; });

  let unavailable = false;
  for (const step of steps) {
    if (!OffBudget.take()) { unavailable = true; break; }
    let r;
    try {
    r = await fetch("https://" + step.host + "/api/v2/product/" + step.form +
                    "?fields=" + fields, { headers: headers });
    } catch (e) { unavailable = true; continue; }

  /* "limited" is not "not found": a refused request comes back as a 429,
     * a 503, or an HTML page. */
    const type = (r.headers.get("content-type") || "").toLowerCase();
    if (r.status === 429 || r.status >= 500 || type.indexOf("json") < 0) {
    unavailable = true;
    continue;
    }
    let d;
    try { d = await r.json(); } catch (e) { unavailable = true; continue; }
    if (!d || d.status !== 1 || !d.product) continue;

    const p = d.product;
    const payload = {
    code: step.form,
    scanned: raw,
    source: step.kind,
    name: p.product_name_fr || p.product_name || null,
    brand: p.brands || null,
    ingredientsText: p.ingredients_text_fr || p.ingredients_text || null,
    allergenTags: p.allergens_tags || [],
    traceTags: p.traces_tags || [],
    image: p.image_small_url || null,
    attribution: OFF_ATTRIBUTION,
    notice: "The database's own allergen tags are indicative — Bouchees " +
            "re-derives everything from the ingredient list."
    };
    ProductCache.set(key, { hit: true, payload: payload });
    return { status: 200, body: payload };
  }

  /* A miss is only a miss when every database actually answered. If one
   * was refusing, say so rather than remember a "not found" that is not
   * known to be true. */
  if (unavailable) {
    return { status: 503, body: {
    error: "product database unavailable",
    retryAfterSeconds: OffBudget.secondsUntilFree(),
    scanned: raw
    } };
  }
  ProductCache.set(key, { hit: false });
  return { status: 404, body: missing(raw, forms, "live") };

}

function legalPage(req, res, en, fr) {
  const lang = String(req.headers["accept-language"] || "");
  const page = /^\s*fr\b|,\s*fr\b/i.test(lang) && !/^\s*en\b/i.test(lang) ? fr : en;
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8",
                       "Cache-Control": "public, max-age=3600", "Vary": "Accept-Language" });
  res.end(page);
}

const routes = {
  /* Public: the pool's catalogue — every card, no body. */
  "GET /api/manifest": function (req, res, ctx) {
    const m = loadManifest();
    json(res, 200, {
      version: m.version,
      subscribed: subscriptionActive(ctx.account),
      rotationWeeks: m.rotationWeeks || 16,
      counts: m.counts || null,
      catalogueChecksum: m.catalogueChecksum || null
    });
  },

  "GET /api/catalogue": function (req, res) {
    const c = loadCatalogue();
    json(res, 200, { catalogue: c.list });
  },

  /* Legal pages, public as Apple requires. /fr/... and /en/... are explicit;
   * the bare path follows Accept-Language, and Vary tells caches so. */
  "GET /terms": function (req, res) { legalPage(req, res, TERMS_EN, TERMS_FR); },
  "GET /privacy": function (req, res) { legalPage(req, res, PRIVACY_EN, PRIVACY_FR); },
  "GET /fr/terms": function (req, res) { legalPage(req, res, TERMS_FR, TERMS_FR); },
  "GET /fr/privacy": function (req, res) { legalPage(req, res, PRIVACY_FR, PRIVACY_FR); },
  "GET /en/terms": function (req, res) { legalPage(req, res, TERMS_EN, TERMS_EN); },
  "GET /en/privacy": function (req, res) { legalPage(req, res, PRIVACY_EN, PRIVACY_EN); },

  /* The safety tables: free, always, no account required. */
  "GET /api/safety": function (req, res) {
    const s = fs.readFileSync(path.join(dist, "safety.json"));
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=3600" });
    res.end(s);
  },

  /* Bodies, by id. A free recipe goes to anyone; the rest to subscribers.
   * An id the caller is not entitled to answers 402 with the list, and no
   * other body leaves with it. */
  "GET /api/recipes": function (req, res, ctx) {
    const c = loadCatalogue();
    const ids = String(ctx.url.searchParams.get("ids") || "").split(",")
      .map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 200);
    if (!ids.length) return json(res, 400, { error: "ids required" });
    const known = ids.filter(function (id) { return !!c.byId[id]; });
    const unknown = ids.filter(function (id) { return !c.byId[id]; });
    if (!known.length) return json(res, 404, { error: "no such recipe", recipes: unknown });
    const refused = known.filter(function (id) { return !canReadBody(c.byId[id], ctx.account); });
    if (refused.length) return json(res, 402, { error: "subscription required", recipes: refused });
    /* Only a catalogue id ever reaches the file system. */
    const out = [];
    known.forEach(function (id) {
      const body = loadBody(id);
      if (body) out.push(Object.assign({}, c.byId[id], body));
    });
    json(res, 200, { subscribed: subscriptionActive(ctx.account), recipes: out, unknown: unknown });
  },

  /* A rating, 1 to 5. An account is required, so one person votes once. */
  "POST /api/rating": async function (req, res, ctx) {
    if (!ctx.account || !ctx.account.email) return json(res, 401, { error: "sign-in required to rate" });
    /* Sixty a minute per account: authentication stops a stranger writing,
     * not a signed-in client looping. */
    if (!rateLimit(ctx.account.email)) {
      return json(res, 429, { error: "too many requests" });
    }
    const body = await jsonBody(req);
    const r = body.rating === null
      ? Ratings.removeRating(body.recipe, hashEmail(ctx.account.email))
      : Ratings.rate(body.recipe, hashEmail(ctx.account.email), body.rating, body.ageMonths);
    if (!r.ok) return json(res, 400, { error: r.reason });
    json(res, 200, { ok: true, aggregate: r.aggregate });
  },

  /* Aggregates for a list of recipes, plus the account's own rating.
   * Other people's ratings are never exposed, only the totals. */
  "GET /api/ratings": function (req, res, ctx) {
    const ids = (ctx.url.searchParams.get("ids") || "").split(",").filter(Boolean);
    if (!ids.length) return json(res, 200, {});
    json(res, 200, Ratings.aggregates(ids, ctx.account && ctx.account.email ? hashEmail(ctx.account.email) : null));
  },

  /* The Top rated tab. This is how a recipe that left the window comes back:
   * on merit, and for good. Full content is returned even outside the window —
   * otherwise the ranking would show titles nobody can open. */
  "GET /api/top-rated": function (req, res, ctx) {
    const asked = Number(ctx.url.searchParams.get("limit"));
    const limit = asked > 0 ? Math.min(asked, Ratings.TOP) : Ratings.TOP;
    const ranked = Ratings.ranking(limit, ctx.url.searchParams.get("age"));
    if (!ranked.length) {
      return json(res, 200, { threshold: Ratings.MIN_VOTES, recipes: [],
        progress: Ratings.progress() });
    }
    const c = loadCatalogue();
    const out = [];
    ranked.forEach(function (r) {
      const card = c.byId[r.recipeId];
      if (!card) return;
      /* The card always; the body only where entitled. A ranked recipe a
       * free account cannot open still shows, locked, with its name. */
      const copy = JSON.parse(JSON.stringify(card));
      if (canReadBody(card, ctx.account)) {
        const body = loadBody(r.recipeId);
        if (body) Object.assign(copy, body);
      }
      copy.votes = r.votes;
      copy.average = r.average;
      if (ctx.account && ctx.account.email) copy.myRating = Ratings.ratingBy(r.recipeId, hashEmail(ctx.account.email));
      out.push(copy);
    });
    json(res, 200, { threshold: Ratings.MIN_VOTES, recipes: out, progress: Ratings.progress() });
  },

  "GET /api/me": function (req, res, ctx) {
    if (!ctx.account) return json(res, 200, { signedIn: false, subscribed: false });
    json(res, 200, {
      signedIn: true, email: ctx.account.email, subscribed: subscriptionActive(ctx.account),
      subscription: ctx.account.subscription || null,
      appleSubscription: ctx.account.appleSubscription || null,
      source: activeFrom(ctx.account.appleSubscription) ? "apple"
            : activeFrom(ctx.account.subscription) ? "stripe" : null
    });
  },

  /* The app posts its signed StoreKit transaction. It is verified in full
   * before anything is granted; the client is never taken at its word. */
  "POST /api/apple/transaction": async function (req, res, ctx) {
    if (!ctx.account) return json(res, 401, { error: "sign-in required" });
    const body = await jsonBody(req);
    const v = Apple.verifyJWS(body.signedTransaction, ctx.apple);
    if (!v.ok) return json(res, 400, { error: "transaction refused", detail: v.reason });
    const state = Apple.subscriptionFrom(v.payload, ctx.apple);
    if (!state.ok) return json(res, 400, { error: "transaction refused", detail: state.reason });

    /* A receipt used as bearer has no account to link: it is its own proof. */
    if (!ctx.account.email) {
      return json(res, 200, { ok: true, subscribed: activeFrom(state), status: state.status });
    }

    const db = ctx.db;
    /* One Apple transaction cannot serve two accounts. */
    const owner = Object.keys(db.accounts).find(function (c) {
      const a = db.accounts[c].appleSubscription;
      return a && a.transaction === state.transaction && c !== ctx.account.email;
    });
    if (owner) return json(res, 409, { error: "this transaction is already linked to another account" });

    db.accounts[ctx.account.email].appleSubscription = {
      status: state.status, periodEnd: state.periodEnd, product: state.product,
      transaction: state.transaction, environment: state.environment,
      updatedAt: new Date().toISOString()
    };
    writeAccounts(db);
    json(res, 200, { ok: true, subscribed: subscriptionActive(db.accounts[ctx.account.email]), status: state.status });
  },

  /* App Store Server Notifications V2: renewals, refunds, expirations. The
   * signed notification is the source of truth, not the client. */
  "POST /api/webhook/apple": async function (req, res, ctx) {
    const body = await jsonBody(req);
    const n = Apple.readNotification(body.signedPayload, ctx.apple);
    if (!n.ok) return json(res, 400, { error: "notification refused", detail: n.reason });
    if (n.ignored) return json(res, 200, { ignored: n.ignored });

    const db = ctx.db;
    const email = Object.keys(db.accounts).find(function (c) {
      const a = db.accounts[c].appleSubscription;
      return a && a.transaction === n.transaction;
    });
    /* No account holds this transaction yet: its state is kept aside. */
    if (!email) {
      db.appleOrphans = db.appleOrphans || {};
      db.appleOrphans[n.transaction] = { status: n.status, periodEnd: n.periodEnd, at: new Date().toISOString() };
      writeAccounts(db);
      return json(res, 200, { ok: true, pendingLink: n.transaction });
    }
    db.accounts[email].appleSubscription = {
      status: n.status, periodEnd: n.periodEnd, product: n.product,
      transaction: n.transaction, environment: n.environment,
      updatedAt: new Date().toISOString(), lastNotification: n.type
    };
    writeAccounts(db);
    json(res, 200, { ok: true, email: email, status: n.status });
  },

  /* The products found since the seed, for the cycle to fold into the
   * repository. Keyed on a secret so the list is not a public export. */
  "GET /api/products-seen": function (req, res, ctx) {
    const secret = process.env.BOUCHEES_ADMIN_SECRET;
    if (!secret || ctx.url.searchParams.get("key") !== secret) return json(res, 404, { error: "not found" });
    json(res, 200, ProductCache._hits());
  },

  /* Product lookup by barcode, relayed to Open Food Facts and cached. */
  "GET /api/product": async function (req, res, ctx) {
    const r = await lookupProduct(ctx);
    json(res, r.status, r.body);
  },

  /* Sign-in by email alone, for local development: the token comes back in
   * the answer. Closed unless the instance was opened explicitly. */
  "POST /api/login": async function (req, res, ctx) {
    if (!ctx.insecureLogin) {
      return json(res, 503, { error: "sign-in is not available yet" });
    }
    /* Five attempts a minute per address: sign-in creates accounts, and an
     * unmetered route that creates records is a way to fill the disk. */
    if (!rateLimit("login:" + ctx.client, 5)) {
      return json(res, 429, { error: "too many attempts" });
    }
    const body = await jsonBody(req);
    const email = normaliseEmail(body.email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(res, 400, { error: "invalid email" });
    const db = ctx.db;
    if (!db.accounts[email]) db.accounts[email] = { email: email, createdAt: new Date().toISOString(), subscription: null };
    const token = newToken();
    db.tokens[hashToken(token)] = { email: email, issuedAt: Date.now() };
    writeAccounts(db);
    json(res, 200, { token: token, email: email, subscribed: subscriptionActive(db.accounts[email]) });
  },

  "POST /api/logout": async function (req, res, ctx) {
    const auth = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
    const key = auth ? hashToken(auth) : "";
    if (key && ctx.db.tokens[key]) { delete ctx.db.tokens[key]; writeAccounts(ctx.db); }
    json(res, 200, { ok: true });
  },

  /* Opens a checkout session. The secret key stays on the server; the
   * browser only sees a Stripe URL. */
  "POST /api/checkout": async function (req, res, ctx) {
    if (!ctx.account) return json(res, 401, { error: "sign-in required" });
    if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_PRICE)
      console.error("checkout: STRIPE_SECRET_KEY or STRIPE_PRICE is not set");
      return json(res, 503, { error: "checkout unavailable" });
    const origin = process.env.BOUCHEES_ORIGIN || ("http://localhost:" + PORT);
    try {
      const session = await createSession({
        price: process.env.STRIPE_PRICE,
        email: ctx.account.email,
        successUrl: origin + "/?subscription=ok",
        cancelUrl: origin + "/?subscription=cancelled"
      });
      json(res, 200, { url: session.url });
    } catch (err) { json(res, 502, { error: err.message }); }
  },

  /* Stripe webhook: the only source of truth on subscription state. Never the
   * client. The signature is verified before anything is touched. */
  "POST /api/webhook/stripe": async function (req, res, ctx) {
    const raw = await rawBody(req);
    const sig = req.headers["stripe-signature"] || "";
    /* Refused, not "misconfigured": a 500 that names the missing variable
     * hands a stranger the shape of the configuration. The reason is logged
     * server-side only. */
    if (!SECRET_WEBHOOK) { console.error("stripe webhook: STRIPE_WEBHOOK_SECRET is not set"); return json(res, 401, { error: "signature refused" }); }
    if (!verifySignature(raw, sig, SECRET_WEBHOOK)) return json(res, 400, { error: "invalid signature" });

    let evt;
    try { evt = JSON.parse(raw.toString("utf8")); }
    catch (e) { if (e.status === 413) throw e; return json(res, 400, { error: "invalid JSON" }); }

    const update = relevantEvent(evt);
    if (!update) return json(res, 200, { ignored: evt.type });

    const email = normaliseEmail(update.email);
    const db = ctx.db;
    if (!db.accounts[email]) db.accounts[email] = { email: email, createdAt: new Date().toISOString(), subscription: null };
    db.accounts[email].subscription = {
      status: update.status, periodEnd: update.periodEnd,
      client: update.client, updatedAt: new Date().toISOString()
    };
    writeAccounts(db);
    json(res, 200, { ok: true, email: email, status: update.status });
  }
};

/* Photos live on the server, not in the app: batches rotate, and the
 * client caches them on the device, pruning when a batch leaves the window. */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8",
                ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };

/* A minute of recent calls per key, nothing persisted. */
const recentCalls = new Map();
function rateLimit(key, perMinute) {
  const max = perMinute || 60;
  const now = Date.now();
  const seen = (recentCalls.get(key) || []).filter(function (t) {
    return now - t < 60000;
  });
  if (seen.length >= max) { recentCalls.set(key, seen); return false; }
  seen.push(now);
  recentCalls.set(key, seen);
  /* Bounded: without this the map grows one entry per account, forever. */
  if (recentCalls.size > 5000) {
    for (const k of recentCalls.keys()) { recentCalls.delete(k); if (recentCalls.size <= 4000) break; }
  }
  return true;
}

const ALLOWED_IMAGE_EXT = [".png", ".webp", ".jpg", ".jpeg"];

function serveStatic(res, pathname) {
  let rel = pathname;
  if (rel === "/" || rel === "") rel = "/index.html";

    /* Recipe photos: the file name carries the ingredient fingerprint, so an
   * image never changes under the same name and the cache is immutable. */
  if (rel.indexOf("/images/") === 0) {
    const ext = path.extname(rel).toLowerCase();
    if (ALLOWED_IMAGE_EXT.indexOf(ext) === -1 || rel.indexOf("\0") !== -1) { res.writeHead(404); return res.end(); }
    const target = path.normalize(path.join(root, rel));
    if (target.indexOf(path.join(root, "images")) !== 0) { res.writeHead(403); return res.end(); }
    return fs.readFile(target, function (err, data) {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": TYPES[ext] || "application/octet-stream",
                           "Cache-Control": "public, max-age=31536000, immutable" });
      res.end(data);
    });
  }

  /* Nothing else is served: the repository is not a document root. */
  if (rel === "/" || rel === "/index.html") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Bouchees");
  }
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("not found");
}

/* Answers a failed request once. Only the caller's own mistakes are named;
 * anything else is logged here and answered without detail. */
function fail(req, res, err) {
  if (res.headersSent) return;
  if (err && (err.status === 400 || err.status === 413)) {
    json(res, err.status, { error: err.message });
    /* The socket is closed once the 413 has gone out, not before. */
    if (err.status === 413) res.on("finish", function () { req.destroy(); });
    return;
  }
  console.error("request failed: " + req.method + " " + String(req.url).split("?")[0], err);
  json(res, 500, { error: "internal error" });
}

async function handle(req, res, settings) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  let url, pathname;
  try {
    url = new URL(req.url, "http://x");
    pathname = decodeURIComponent(url.pathname);
  } catch (e) { return json(res, 400, { error: "bad request" }); }
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const route = routes[req.method + " " + url.pathname];
  if (!route) return serveStatic(res, pathname);
  const db = readAccounts();
  await route(req, res, {
    db: db, url: url, client: clientAddress(req, settings.clientIPHeader),
    account: accountFromRequest(req, db, settings.apple),
    apple: settings.apple, insecureLogin: settings.insecureLogin
  });
}

/* Options are read once, here, so a test can open sign-in or trust its own
 * signing root on one instance without touching another beside it. */
function createServer(options) {
  options = options || {};
  const settings = {
    insecureLogin: "allowInsecureLogin" in options
      ? !!options.allowInsecureLogin
      : process.env.ALLOW_INSECURE_LOGIN === "1",
    apple: options.apple || {},
    clientIPHeader: String(("clientIPHeader" in options ? options.clientIPHeader
      : process.env.CLIENT_IP_HEADER) || "").trim().toLowerCase()
  };
  const server = http.createServer(function (req, res) {
    req.on("error", function () { /* aborted by rawBody; the 413 answers */ });
    handle(req, res, settings).catch(function (err) { fail(req, res, err); });
  });
  server.on("close", function () { ProductCache.close(); });
  return server;
}

if (require.main === module) {
  if (process.env.NODE_ENV === "production" && !process.env.DATA_DIR) {
    console.error("DATA_DIR must point to a persistent disk in production. The server did not start.");
    process.exit(1);
  }
  createServer().listen(PORT, function () {
    console.log("Bouch\u00e9es server listening on http://localhost:" + PORT);
  });
}

module.exports = { createServer: createServer, canReadBody: canReadBody,
                   subscriptionActive: subscriptionActive, routes: routes,
                   /* Exposed for the tests only. */
                   _ProductCache: ProductCache, _OffBudget: OffBudget,
                   _MAX_BODY: MAX_BODY, _TOKEN_TTL_MS: TOKEN_TTL_MS,
                   _hashToken: hashToken };
