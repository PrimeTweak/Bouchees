/* Stripe: webhook signature verification, event reading and checkout
 * sessions. No key is written here. */
"use strict";
const crypto = require("crypto");

const TOLERANCE = 300; /* seconds: a signature older than 5 minutes is refused */

/* Header format: t=1719000000,v1=abcdef...
 * The HMAC of "t.body" is recomputed and compared in constant time. */
function verifySignature(rawBody, header, secret, now) {
  if (!header || !secret) return false;
  const parts = {};
  String(header).split(",").forEach(function (p) {
    const i = p.indexOf("=");
    if (i === -1) return;
    const k = p.slice(0, i).trim(), v = p.slice(i + 1).trim();
    if (k === "v1") (parts.v1 = parts.v1 || []).push(v);
    else parts[k] = v;
  });
  if (!parts.t || !parts.v1) return false;

  const t = parseInt(parts.t, 10);
  if (!Number.isFinite(t)) return false;
  if (Math.abs((now || Math.floor(Date.now() / 1000)) - t) > TOLERANCE) return false;

  const expected = crypto.createHmac("sha256", secret)
    .update(parts.t + "." + Buffer.from(rawBody).toString("utf8"))
    .digest("hex");
  const ab = Buffer.from(expected, "utf8");
  return parts.v1.some(function (v) {
    const vb = Buffer.from(v, "utf8");
    return vb.length === ab.length && crypto.timingSafeEqual(vb, ab);
  });
}

/* Translates a Stripe event into an account update, or null when the event is
 * none of our business. Only the subscription lifecycle matters here. */
function relevantEvent(evt) {
  if (!evt || !evt.type || !evt.data || !evt.data.object) return null;
  const o = evt.data.object;

  const email = o.customer_email || o.customer_details && o.customer_details.email ||
                   o.metadata && o.metadata.email || null;
  const periodEnd = o.current_period_end ? new Date(o.current_period_end * 1000).toISOString() : null;

  switch (evt.type) {
    case "checkout.session.completed":
      if (!email) return null;
      return { email: email, status: "active", periodEnd: periodEnd, client: o.customer || null };

    case "customer.subscription.created":
    case "customer.subscription.updated": {
      if (!email) return null;
      const statuses = { active: "active", trialing: "active", past_due: "past_due",
                         unpaid: "past_due", canceled: "ended", incomplete_expired: "ended" };
      return { email: email, status: statuses[o.status] || "ended",
               periodEnd: periodEnd, client: o.customer || null };
    }

    case "customer.subscription.deleted":
      if (!email) return null;
      return { email: email, status: "ended", periodEnd: periodEnd, client: o.customer || null };

    case "invoice.payment_failed":
      if (!email) return null;
      return { email: email, status: "past_due", periodEnd: periodEnd, client: o.customer || null };

    default:
      return null;
  }
}

/* Creates a checkout session. Needs the network and the secret key, so it
 * runs on the server only. */
async function createSession(options) {
  const key = process.env.STRIPE_CLE_SECRETE;
  if (!key) throw new Error("STRIPE_CLE_SECRETE is not set");
  const body = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price]": options.price,
    "line_items[0][quantity]": "1",
    customer_email: options.email,
    "metadata[email]": options.email,
    "subscription_data[metadata][email]": options.email,
    success_url: options.successUrl,
    cancel_url: options.cancelUrl
  });
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/x-www-form-urlencoded" },
    body: body
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error && data.error.message || "Stripe refused the request");
  return data;
}

module.exports = { verifySignature: verifySignature, relevantEvent: relevantEvent,
                   createSession: createSession, TOLERANCE: TOLERANCE };
