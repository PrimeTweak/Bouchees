/* Apple's signed data: StoreKit 2 transactions and App Store Server
 * Notifications V2. Nothing is believed before the signature and the
 * certificate chain up to Apple Root CA - G3 have been verified. */
"use strict";
const crypto = require("crypto");

/* SHA-256 of Apple Root CA - G3, as Apple publishes it. */
const APPLE_ROOT_G3_SHA256 = "63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179";
const BUNDLE_ID = "ca.bouchees.app";
const PRODUCT_IDS = ["ca.bouchees.abo.mensuel", "ca.bouchees.abo.annuel"];

/* The extensions that mark Apple's receipt-signing leaf (1.2.840.113635.100.6.11.1)
 * and its intermediate (1.2.840.113635.100.6.2.1), as the hex of the DER OID. */
const LEAF_MARKER = "2a864886f76364060b01";
const INTERMEDIATE_MARKER = "2a864886f76364060201";
const CLOCK_SKEW_MS = 60 * 1000;

function refuse(reason) { return { ok: false, reason: reason }; }
function isObject(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
function readJson(base64url) {
  return JSON.parse(Buffer.from(String(base64url), "base64url").toString("utf8"));
}
function sha256(buffer) { return crypto.createHash("sha256").update(buffer).digest("hex"); }

/* One DER element: its tag and the bounds of its content. */
function derElement(der, at) {
  if (at + 2 > der.length) throw new Error("truncated DER");
  let length = der[at + 1], start = at + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count < 1 || count > 3 || start + count > der.length) throw new Error("unsupported DER length");
    length = der.readUIntBE(start, count);
    start += count;
  }
  if (start + length > der.length) throw new Error("truncated DER");
  return { tag: der[at], start: start, end: start + length };
}
function derChildren(der, parent) {
  const out = [];
  for (let at = parent.start; at < parent.end;) {
    const child = derElement(der, at);
    out.push(child);
    at = child.end;
  }
  return out;
}

/* The OIDs of a certificate's extensions, each as the hex of its DER content. */
function extensionOids(certificate) {
  const der = certificate.raw;
  const tbs = derChildren(der, derElement(der, 0))[0];
  const holder = derChildren(der, tbs).find(function (e) { return e.tag === 0xa3; });
  if (!holder) return [];
  return derChildren(der, derChildren(der, holder)[0]).map(function (extension) {
    const oid = derChildren(der, extension)[0];
    return der.subarray(oid.start, oid.end).toString("hex");
  });
}

/* The x5c chain, checked the way Apple's own library does: exactly a leaf,
 * an intermediate and the root; each signed by the next and carrying its
 * marker; all valid on the day the data was signed. */
function verifyChain(x5c, signedAt, rootSha256) {
  if (!Array.isArray(x5c) || x5c.length !== 3) return refuse("the certificate chain is not three certificates");
  let leaf, intermediate, root, marked;
  try {
    const chain = x5c.map(function (c) {
      return new crypto.X509Certificate(Buffer.from(String(c), "base64"));
    });
    leaf = chain[0]; intermediate = chain[1]; root = chain[2];
    marked = extensionOids(leaf).indexOf(LEAF_MARKER) !== -1 &&
             extensionOids(intermediate).indexOf(INTERMEDIATE_MARKER) !== -1;
  } catch (e) { return refuse("unreadable certificate"); }

  if (sha256(root.raw) !== rootSha256) return refuse("the chain does not end at the Apple root");
  if (!intermediate.ca || intermediate.issuer !== root.subject || !intermediate.verify(root.publicKey))
    return refuse("the intermediate was not issued by the root");
  if (leaf.issuer !== intermediate.subject || !leaf.verify(intermediate.publicKey))
    return refuse("the leaf was not issued by the intermediate");
  if (!marked) return refuse("the certificates were not issued for App Store receipts");
  const valid = [leaf, intermediate, root].every(function (c) {
    return new Date(c.validFrom).getTime() <= signedAt + CLOCK_SKEW_MS &&
           new Date(c.validTo).getTime() >= signedAt - CLOCK_SKEW_MS;
  });
  if (!valid) return refuse("a certificate was not valid on the signing date");
  return { ok: true, key: leaf.publicKey };
}

/* Verifies a JWS signed by Apple and returns its payload. Any input, however
 * malformed, gets an answer: this never throws. */
function verifyJWS(jws, options) {
  options = options || {};
  try {
    const parts = String(jws || "").split(".");
    if (parts.length !== 3) return refuse("malformed JWS");
    const header = readJson(parts[0]), payload = readJson(parts[1]);
    if (!isObject(header) || !isObject(payload)) return refuse("malformed JWS");
    if (header.alg !== "ES256") return refuse("algorithm refused");

    const now = options.now ? options.now.getTime() : Date.now();
    const signedAt = typeof payload.signedDate === "number" ? payload.signedDate : now;
    if (signedAt > now + CLOCK_SKEW_MS) return refuse("signed in the future");

    const chain = verifyChain(header.x5c, signedAt, options.rootSha256 || APPLE_ROOT_G3_SHA256);
    if (!chain.ok) return chain;

    const signature = Buffer.from(parts[2], "base64url");
    const curve = (chain.key.asymmetricKeyDetails || {}).namedCurve;
    if (chain.key.asymmetricKeyType !== "ec" || curve !== "prime256v1" || signature.length !== 64)
      return refuse("signature refused");
    const signed = crypto.verify("sha256", Buffer.from(parts[0] + "." + parts[1]),
      { key: chain.key, dsaEncoding: "ieee-p1363" }, signature);
    if (!signed) return refuse("invalid signature");
    return { ok: true, payload: payload };
  } catch (e) { return refuse("unreadable JWS"); }
}

/* Turns a verified transaction into subscription state. Only this app's own
 * subscriptions count, and a transaction with no expiry is not one. */
function subscriptionFrom(payload, options) {
  options = options || {};
  if (!isObject(payload)) return refuse("no transaction");
  if (payload.bundleId !== (options.bundleId || BUNDLE_ID)) return refuse("unexpected bundle");
  if ((options.productIds || PRODUCT_IDS).indexOf(payload.productId) === -1) return refuse("unknown product");
  const expires = payload.expiresDate;
  if (typeof expires !== "number" || !(expires > 0)) return refuse("no expiry date");

  const now = options.now ? options.now.getTime() : Date.now();
  return {
    ok: true,
    status: !payload.revocationDate && expires > now ? "active" : "ended",
    periodEnd: new Date(expires).toISOString(),
    product: payload.productId,
    transaction: payload.originalTransactionId || payload.transactionId || null,
    environment: payload.environment || null
  };
}

/* What each notification does to access. The type outranks the expiry date:
 * a refund ends access inside a paid period. Null follows the transaction. */
const STATUS_BY_NOTIFICATION = {
  SUBSCRIBED: "active", DID_RENEW: "active", OFFER_REDEEMED: "active",
  DID_CHANGE_RENEWAL_STATUS: null, DID_CHANGE_RENEWAL_PREF: null,
  DID_FAIL_TO_RENEW: "past_due",
  GRACE_PERIOD_EXPIRED: "ended", EXPIRED: "ended", REFUND: "ended", REVOKE: "ended"
};

/* Reads a Notifications V2 payload: the envelope and the transaction inside
 * it are each signed, and each is verified. */
function readNotification(signedPayload, options) {
  const envelope = verifyJWS(signedPayload, options);
  if (!envelope.ok) return envelope;
  const type = envelope.payload.notificationType;
  if (typeof type !== "string") return refuse("not a notification");
  if (!Object.prototype.hasOwnProperty.call(STATUS_BY_NOTIFICATION, type))
    return { ok: true, ignored: type };

  const data = isObject(envelope.payload.data) ? envelope.payload.data : {};
  if (!data.signedTransactionInfo) return refuse("notification without a transaction");
  const inner = verifyJWS(data.signedTransactionInfo, options);
  if (!inner.ok) return refuse("nested transaction refused: " + inner.reason);
  const state = subscriptionFrom(inner.payload, options);
  if (!state.ok) return state;

  return {
    ok: true, type: type, subtype: envelope.payload.subtype || null,
    status: STATUS_BY_NOTIFICATION[type] || state.status,
    periodEnd: state.periodEnd, product: state.product,
    transaction: state.transaction, environment: data.environment || state.environment
  };
}

module.exports = {
  verifyJWS: verifyJWS, subscriptionFrom: subscriptionFrom, readNotification: readNotification,
  APPLE_ROOT_G3_SHA256: APPLE_ROOT_G3_SHA256, BUNDLE_ID: BUNDLE_ID, PRODUCT_IDS: PRODUCT_IDS
};
