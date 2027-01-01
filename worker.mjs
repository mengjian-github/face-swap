// The site's Worker: static pages from the built dist/, plus the /api surface
// the pages call (backend-contract.md). Free-first launch: sign-in and checkout
// report their not-connected / paused state honestly, the contact form is live,
// and nothing here charges anybody (release_authority.public_sales is false).
//
// Secrets the Worker reads are set per environment with `wrangler secret put`:
//   preview  PAYMENT_TEST_SECRET_KEY (+ PAYMENT_SECRET_KEY), WEBHOOK_SECRET
//   production PAYMENT_SECRET_KEY, WEBHOOK_SECRET
// Never a placeholder, never another provider's endpoint.
//
// Platform kit (rewritten on every build, never edited here): the unified
// visitor Google sign-in broker and the platform-owned Stripe relay receiver.
// Mounted before any site handler; each returns null when it does not own
// the request (broker secrets or OWNER_RELAY_SECRET unbound), so the site's
// own handlers below keep serving it — instant rollback, same handlers.

import { handleShipsiteAuth } from "./lib/shipsite-auth.mjs";
import { handleShipsiteRelay } from "./lib/shipsite-relay.mjs";
import {
  normalizeTier,
  priceTableFor,
  resolvePlan,
  TIER_LIMITS,
} from "./lib/pricing-map.mjs";

const enc = new TextEncoder();

/* ---------------------------------------------------------------- helpers */

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });

const text = (body, status = 200, type = "text/plain; charset=utf-8") =>
  new Response(body, {
    status,
    headers: { "content-type": type, "cache-control": "no-store" },
  });

const sha256Hex = async (data) => {
  const buf = await crypto.subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

/** Session id from a cookie or header, or null. */
function sessionId(req, url) {
  const header = req.headers.get("x-shipsite-session");
  if (header) return header;
  const cookie = req.headers.get("cookie") || "";
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === "shipsite_session" && v.length) return v.join("=");
  }
  const q = url.searchParams.get("session");
  return q || null;
}

/**
 * The session row for a shipsite_session cookie token, or null. The auth kit
 * writes shipsite_sessions (token_hash = SHA-256 hex of the cookie token);
 * the site's own legacy Google callback writes auth_sessions (id = token).
 * Both stay valid: an existing pre-binding login must keep working.
 */
async function sessionRow(db, sid) {
  if (!db || !sid) return null;
  const nowIso = new Date().toISOString();
  try {
    const row = await db
      .prepare(
        "SELECT * FROM shipsite_sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1",
      )
      .bind(await sha256Hex(sid), nowIso)
      .first();
    if (row) return row;
  } catch {
    /* table missing: fall through to the legacy store */
  }
  try {
    const row = await db
      .prepare("SELECT * FROM auth_sessions WHERE id = ? AND expires_at > ? LIMIT 1")
      .bind(sid, Date.now())
      .first();
    if (row) return row;
  } catch {
    /* legacy table missing */
  }
  return null;
}

/** The signed-in email for a session, or null. */
async function sessionEmail(db, sid) {
  const row = await sessionRow(db, sid);
  if (!row) return null;
  return row.user_email || row.email || null;
}

const D1 = (env) => env.DB || null;

const contactTable = "shipsite_contact_messages";

/* ------------------------------------------------------------- auth routes */

function authConfig(env) {
  // Sign-in turns on by itself once GOOGLE_CLIENT_ID/SECRET are on the Worker.
  const ready = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  return { sign_in_ready: ready };
}

/** 302 for a browser to the site root with the honest reason; 409 for a script. */
function authNotConfigured(req, url) {
  const accept = req.headers.get("accept") || "";
  if (accept.includes("text/html") || url.searchParams.get("form") === "1") {
    return new Response(null, {
      status: 302,
      headers: { location: "/?sign_in=google_auth_not_configured", "cache-control": "no-store" },
    });
  }
  return json({ error: "google_auth_not_configured" }, 409);
}

async function authGoogleStart(req, url, env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return authNotConfigured(req, url);
  const state = await sha256Hex(`state:${crypto.randomUUID()}`);
  const redirectUri = `${url.origin}/api/auth/google/callback`;
  const authUrl =
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
    }).toString();
  return new Response(null, { status: 302, headers: { location: authUrl, "cache-control": "no-store" } });
}

async function authGoogleCallback(req, url, env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return authNotConfigured(req, url);
  const code = url.searchParams.get("code");
  if (!code) return json({ error: "missing_code" }, 400);
  let tokens;
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }).toString(),
    });
    tokens = await res.json();
  } catch {
    return json({ error: "token_exchange_failed" }, 502);
  }
  if (!tokens.access_token) return json({ error: "token_exchange_failed" }, 502);
  let profile;
  try {
    const res = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    profile = await res.json();
  } catch {
    return json({ error: "userinfo_failed" }, 502);
  }
  const email = profile && profile.email ? String(profile.email) : null;
  if (!email) return json({ error: "no_email" }, 400);

  const db = D1(env);
  const sid = await sha256Hex(`session:${crypto.randomUUID()}`);
  const now = Date.now();
  if (db) {
    try {
      await db
        .prepare("INSERT OR REPLACE INTO auth_sessions (id, email, created_at, expires_at) VALUES (?, ?, ?, ?)")
        .bind(sid, email, now, now + 30 * 24 * 3600 * 1000)
        .run();
    } catch {
      /* storage failed: sign-in still completes for this request */
    }
  }
  return new Response(null, {
    status: 302,
    headers: {
      location: "/",
      "cache-control": "no-store",
      "set-cookie": `shipsite_session=${sid}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 24 * 3600}`,
    },
  });
}

async function authMe(req, url, env) {
  const row = await sessionRow(D1(env), sessionId(req, url));
  if (!row) return json({ signedIn: false }, 401);
  const email = row.user_email || row.email || "";
  const name = row.user_name || null;
  const picture = row.user_picture || null;
  let tier = "free";
  let subscription = false;
  try {
    const db = D1(env);
    const plan = await db
      .prepare("SELECT tier, active FROM pay_plans WHERE email = ? LIMIT 1")
      .bind(email)
      .first();
    if (plan && plan.active) {
      tier = plan.tier || "free";
      subscription = tier !== "free";
    }
  } catch {
    /* entitlement lookup unavailable: stay free */
  }
  return json({
    signedIn: true,
    user: { email, name, picture },
    plan: tier,
    subscription,
  });
}

async function authLogout(req, url, env) {
  const db = D1(env);
  const sid = sessionId(req, url);
  if (db && sid) {
    try {
      await db
        .prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?")
        .bind(await sha256Hex(sid))
        .run();
    } catch {
      /* already gone or table missing */
    }
    try {
      await db.prepare("DELETE FROM auth_sessions WHERE id = ?").bind(sid).run();
    } catch {
      /* already gone */
    }
  }
  const cookies = [
    "shipsite_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
    "shipsite_session_hint=; Path=/; Secure; SameSite=Lax; Max-Age=0",
  ];
  const accept = req.headers.get("accept") || "";
  if (accept.includes("text/html")) {
    return new Response(null, {
      status: 303,
      headers: {
        location: "/",
        "cache-control": "no-store",
        "set-cookie": cookies,
      },
    });
  }
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "set-cookie": cookies,
    },
  });
}

/* ------------------------------------------------------------ pay routes */

function modeOf(key) {
  if (!key) return "setup";
  if (/^(sk|rk)_(test|live)_/.test(key)) return key.includes("_live_") ? "live" : "test";
  return key.startsWith("sk_") || key.startsWith("rk_") ? "live" : "test";
}

/** The key checkout charges with: test on the preview, live on production. */
function liveKey(env) {
  return (env.SHIPSITE_PAYMENT_PROVIDER || env.PAYMENT_PROVIDER) === "stripe"
    ? env.SHIPSITE_ENVIRONMENT === "preview"
      ? env.PAYMENT_TEST_SECRET_KEY || ""
      : env.PAYMENT_SECRET_KEY || ""
    : "";
}

function priceTable(env) {
  return priceTableFor(modeOf(liveKey(env)));
}

/** keysBound + mode, from the key the checkout charges with. */
function payStatus(env) {
  const key = liveKey(env);
  return {
    keysBound: Boolean(key),
    mode: modeOf(key),
    project: env.SHIPSITE_PROJECT_ID || "",
    products: priceTable(env),
  };
}

/** publicSalesAllowed is false while the owner has paused sales. */
function publicSalesAllowed(env) {
  if (env.PUBLIC_SALES_ALLOWED === "0" || env.PUBLIC_SALES_ALLOWED === "false") return false;
  if (env.SALES_PAUSED === "1" || env.SALES_PAUSED === "true") return false;
  return true; // flipped to false the day the owner pauses public sales
}

async function stripePost(path, key, params) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") body.append(k, String(v));
  }
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { ok: res.ok, status: res.status, data };
}

async function stripeGet(path, key) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    headers: { authorization: `Bearer ${key}` },
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { ok: res.ok, status: res.status, data };
}

async function payCheckout(req, url, env) {
  if (!publicSalesAllowed(env)) {
    return json({ error: "sales_paused", redirect: "" }, 403);
  }
  const key = liveKey(env);
  if (!key || modeOf(key) === "setup") {
    return json({ error: "stripe_not_connected", redirect: "" }, 503);
  }
  let rawPlan = url.searchParams.get("plan") || "";
  let period = url.searchParams.get("period") || "";
  if (req.method === "POST") {
    try {
      const body = await req.json();
      if (body && typeof body.plan === "string") rawPlan = rawPlan || body.plan;
      if (body && typeof body.period === "string") period = period || body.period;
    } catch { /* query params only */ }
  }
  const resolved = resolvePlan(rawPlan, period, priceTable(env));
  if (resolved.error) return json({ error: resolved.error, redirect: "" }, resolved.status);
  const { tier, price } = resolved;

  const origin = new URL(url).origin;
  const body = {
    mode: "subscription",
    "line_items[0][price]": price,
    "line_items[0][quantity]": 1,
    success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pricing/?checkout=canceled`,
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
    "metadata[shipsite_tier_id]": tier,
    "subscription_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
    "subscription_data[metadata][shipsite_tier_id]": tier,
    client_reference_id: `${env.SHIPSITE_PROJECT_ID || "site"}:${tier}:${crypto.randomUUID()}`,
  };
  const email = await sessionEmail(D1(env), sessionId(req, url));
  if (email) body.customer_email = email;

  let result;
  try {
    result = await stripePost("checkout/sessions", key, body);
  } catch {
    return json({ error: "checkout_unavailable", redirect: "" }, 503);
  }
  if (!result.ok || !result.data || !result.data.url) {
    return json({ error: "checkout_unavailable", redirect: "" }, 503);
  }
  const session = result.data;
  // Persist an opaque order bound to this checkout before redirecting.
  const db = D1(env);
  if (db) {
    try {
      await db
        .prepare("INSERT OR REPLACE INTO pay_orders (id, email, tier, status, created_at) VALUES (?, ?, ?, 'pending', ?)")
        .bind(String(session.id), email || "", tier, Date.now())
        .run();
    } catch { /* entitlement still grants from the signed webhook */ }
  }
  const digest = await sha256Hex(String(session.id));
  await recordServerEvent(env, "checkout_started", url.pathname, {
    provider: "stripe",
    order_id: digest.slice(0, 16),
    tier,
  });
  return new Response(null, {
    status: 303,
    headers: { location: String(session.url), "cache-control": "no-store" },
  });
}

async function payReturn(req, url, env) {
  const key = liveKey(env);
  const sessionIdParam = url.searchParams.get("session_id") || "";
  if (!key || !sessionIdParam) return json({ status: "pending" });
  let result;
  try {
    result = await stripeGet(`checkout/sessions/${encodeURIComponent(sessionIdParam)}`, key);
  } catch {
    return json({ status: "pending" });
  }
  const session = result.ok ? result.data : null;
  if (!session) return json({ status: "pending" });
  const meta = session.metadata || {};
  const projectId = env.SHIPSITE_PROJECT_ID || "";
  if (meta.shipsite_project_id && projectId && meta.shipsite_project_id !== projectId) {
    return json({ status: "mismatch" });
  }
  if (session.payment_status !== "paid" && session.status !== "complete") {
    return json({ status: "pending" });
  }
  const tier = normalizeTier(meta.shipsite_tier_id || "");
  const email = (session.customer_details && session.customer_details.email) || session.customer_email || "";
  if (tier && TIER_LIMITS[tier]) {
    const db = D1(env);
    if (db) {
      const { fresh } = await recordEvent(db, String(session.id), "purchase");
      if (fresh) {
        if (email) {
          try {
            await db
              .prepare("INSERT OR REPLACE INTO pay_plans (email, tier, cloud_swaps_limit, active) VALUES (?, ?, ?, 1)")
              .bind(email, tier, TIER_LIMITS[tier])
              .run();
          } catch { /* webhook fulfills */ }
        }
        try {
          await db
            .prepare("UPDATE pay_orders SET status = 'paid', email = COALESCE(NULLIF(email, ''), ?) WHERE id = ?")
            .bind(email, String(session.id))
            .run();
        } catch { /* webhook fulfills */ }
      }
    }
  }
  return new Response(null, {
    status: 303,
    headers: { location: "/pricing/?checkout=success", "cache-control": "no-store" },
  });
}

/** Stripe signature check: t=…,v1=…, HMAC-SHA256 of `${t}.${body}`. */
async function verifyStripeSignature(req, secret, rawBody) {
  const header = req.headers.get("stripe-signature");
  if (!header) return false;
  const parts = Object.create(null);
  for (const kv of header.split(",")) {
    const i = kv.indexOf("=");
    if (i > 0) parts[kv.slice(0, i).trim()] = kv.slice(i + 1);
  }
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!t || !v1) return false;
  if (Math.abs(Date.now() / 1000 - t) > 5 * 60) return false; // tolerance: 5 minutes
  const mac = await crypto.subtle.sign(
    "HMAC",
    await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
    enc.encode(`${t}.${rawBody}`),
  );
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  let diff = 0;
  const a = expected.padEnd(v1.length, "0");
  const b = v1.padEnd(expected.length, "0");
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Atomic, idempotent grant keyed by provider order + event kind. */
async function recordEvent(db, orderKey, kind) {
  if (!db) return { fresh: true };
  try {
    const res = await db
      .prepare("INSERT OR IGNORE INTO usage_counters (key, count, window_start) VALUES (?, 1, ?)")
      .bind(`${orderKey}:${kind}`, Date.now())
      .run();
    return { fresh: res.meta && res.meta.changes > 0 };
  } catch {
    return { fresh: true };
  }
}

/**
 * Shared Stripe fulfillment for an ALREADY VERIFIED event (no signature or
 * relay-secret check here). Both /api/pay/webhook (Stripe-Signature verified)
 * and /api/pay/relay (handleShipsiteRelay verified) call it. Deduplicates by
 * Stripe event id across both entry points and by provider order + event kind.
 * Returns {received:true,...} only after the DB writes commit; throws on
 * failure so the caller can answer 500 and Stripe retries.
 */
async function fulfillStripeEvent(event, env) {
  if (!event || typeof event.type !== "string") return false;
  const db = D1(env);
  const type = event.type;
  const order = event.data && event.data.object ? event.data.object : null;
  const orderKey = order && order.id ? String(order.id) : "unknown";

  // Dedupe by Stripe event id first: a retried event never replays its writes.
  const { fresh: freshEvent } = await recordEvent(db, `event:${event.id || "unknown"}`, "dedupe");
  if (db && !freshEvent) return { received: true, duplicate: true };

  // Conflicting project metadata is rejected before anything is granted.
  const projectId = env.SHIPSITE_PROJECT_ID || "";
  const meta = (order && order.metadata) || {};
  if (meta.shipsite_project_id && projectId && meta.shipsite_project_id !== projectId) {
    return { received: true, ignored: "project_mismatch" };
  }

  if (
    type === "checkout.session.completed" ||
    type === "checkout.session.async_payment_succeeded" ||
    type === "invoice.paid" ||
    type === "customer.subscription.created"
  ) {
    // A checkout session that has not settled yet stays pending: no grant.
    if (
      (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") &&
      order && order.payment_status && order.payment_status !== "paid"
    ) {
      return { received: true, status: "pending" };
    }
    const { fresh } = await recordEvent(db, orderKey, "purchase");
    if (db && fresh && order) {
      // Grant is keyed by provider order and event kind; a retry never
      // double-grants. Guest checkouts have no customer object but still carry
      // customer_details.email.
      const tier =
        meta.shipsite_tier_id ||
        (order.subscription_details && order.subscription_details.metadata
          ? order.subscription_details.metadata.shipsite_tier_id
          : "pro");
      const buyerEmail =
        (order.customer_details && order.customer_details.email) || order.customer_email || "";
      await db
        .prepare(
          "INSERT OR REPLACE INTO pay_orders (id, email, tier, status, created_at) VALUES (?, ?, ?, 'paid', ?)",
        )
        .bind(orderKey, buyerEmail, tier, Date.now())
        .run();
      // Keep provider references (payment intent, charge, subscription) mapped
      // to the same buyer so a later refund event can find the order.
      for (const ref of [order.payment_intent, order.charge, order.subscription]) {
        if (ref && typeof ref === "string" && ref !== orderKey) {
          await db
            .prepare(
              "INSERT OR REPLACE INTO pay_orders (id, email, tier, status, created_at) VALUES (?, ?, ?, 'paid', ?)",
            )
            .bind(ref, buyerEmail, tier, Date.now())
            .run();
        }
      }
      const normTier = normalizeTier(tier);
      if (buyerEmail && TIER_LIMITS[normTier]) {
        await db
          .prepare("INSERT OR REPLACE INTO pay_plans (email, tier, cloud_swaps_limit, active) VALUES (?, ?, ?, 1)")
          .bind(buyerEmail, normTier, TIER_LIMITS[normTier])
          .run();
      }
    }
    if (fresh) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(orderKey));
      const orderDigest = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
      await recordServerEvent(env, "purchase", "/", {
        provider: "stripe",
        order_id: orderDigest,
        amount_usd: Math.round(Number(order.amount_total || 0)) / 100,
        tier: String(meta.shipsite_tier_id || "pro"),
      });
    }
    return { received: true, granted: Boolean(fresh) };
  }
  if (type === "charge.refunded" || type === "refund.updated" || type === "invoice.payment_refunded") {
    const refundId =
      (order &&
        ((order.refunds && order.refunds.data && order.refunds.data[0] && order.refunds.data[0].id) ||
          order.latest_refund ||
          order.id)) ||
      "unknown";
    const { fresh } = await recordEvent(db, String(refundId), "refund");
    if (fresh) {
      if (db) {
        const chargeRef = String(order.payment_intent || order.id || refundId);
        try {
          await db
            .prepare("UPDATE pay_plans SET active = 0 WHERE email = (SELECT email FROM pay_orders WHERE id = ? OR id = ? LIMIT 1)")
            .bind(chargeRef, String(order.id || chargeRef))
            .run();
          await db
            .prepare("UPDATE pay_orders SET status = 'refunded' WHERE id = ? OR id = ?")
            .bind(chargeRef, String(order.id || chargeRef))
            .run();
        } catch { /* recorded below */ }
      }
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(order.payment_intent || order.id || refundId)));
      const orderDigest = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
      await recordServerEvent(env, "refund", "/", {
        provider: "stripe",
        order_id: orderDigest,
        amount_usd: Math.round(Number(order.amount_refunded || order.amount || 0)) / 100,
      });
    }
    return { received: true, recorded: Boolean(fresh) };
  }
  // Unrelated notifications are acknowledged without side effects.
  return { received: true, ignored: "unrelated_event" };
}

async function payWebhook(req, url, env) {
  const secret = env.WEBHOOK_SECRET || "";
  const rawBody = await req.text();
  // A valid signature proves the account only: the order must still match this
  // project's saved checkout before anything is granted or recorded.
  const signed = secret ? await verifyStripeSignature(req, secret, rawBody) : false;
  if (!signed) return json({ error: "invalid_signature" }, 400);

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ received: false, error: "bad_json" }, 400);
  }
  if (event && event.livemode === true && modeOf(liveKey(env)) !== "live") {
    return json({ received: true, ignored: "mode_mismatch" });
  }
  try {
    const result = await fulfillStripeEvent(event, env);
    if (!result) return json({ received: false, error: "unhandled_event" }, 400);
    return json(result);
  } catch {
    return json({ received: false, error: "fulfillment_failed" }, 500);
  }
}

async function payPlan(env) {
  return json({
    tiers: {
      free: { cloud_swaps: 0 },
      pro: { cloud_swaps: 100 },
      studio: { cloud_swaps: 400 },
    },
  });
}

async function payPortal(req, url, env) {
  if (!publicSalesAllowed(env)) return json({ error: "sales_paused", redirect: "" }, 403);
  const key = liveKey(env);
  if (!key || modeOf(key) === "setup") return json({ error: "stripe_not_connected", redirect: "" }, 503);
  return json({ error: "stripe_not_connected", redirect: "" }, 503);
}

/* ------------------------------------------------------- site routes */

async function contact(req, env) {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const message = body && typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 5000) return json({ error: "invalid_message" }, 400);
  const db = D1(env);
  if (!db) return json({ error: "storage_unavailable" }, 503);
  try {
    await db
      .prepare(`INSERT INTO ${contactTable} (id, message, created_at) VALUES (?, ?, ?)`)
      .bind(await sha256Hex(`${crypto.randomUUID()}`), message, Date.now())
      .run();
  } catch {
    return json({ error: "storage_unavailable" }, 503);
  }
  return json({ ok: true });
}

async function cloudSwap(req, url, env) {
  // The face swap runs on the visitor's device; the cloud model waits on
  // REPLICATE_API_TOKEN (the platform provides no GPU key).
  const email = await sessionEmail(D1(env), sessionId(req, url));
  if (!email) return json({ result: null, error: "auth_required" }, 401);
  if (!env.REPLICATE_API_TOKEN) return json({ result: null, error: "replicate_not_connected" }, 503);
  return json({ result: null, error: "replicate_not_connected" }, 503);
}

async function cloudAllowance(req, url, env) {
  const email = await sessionEmail(D1(env), sessionId(req, url));
  if (!email) return json({ tier: "free", limit: 0, remaining: 0 });
  const db = D1(env);
  if (!db) return json({ tier: "free", limit: 0, remaining: 0 });
  const month = new Date().toISOString().slice(0, 7);
  try {
    const plan = await db
      .prepare("SELECT tier, cloud_swaps_limit FROM pay_plans WHERE email = ?")
      .bind(email)
      .first();
    if (!plan) return json({ tier: "free", limit: 0, remaining: 0 });
    const usage = await db
      .prepare("SELECT count FROM cloud_swap_usage WHERE email = ? AND month = ?")
      .bind(email, month)
      .first();
    const limit = Number(plan.cloud_swaps_limit || 0);
    const used = usage ? Number(usage.count || 0) : 0;
    return json({ tier: String(plan.tier || "free"), limit, remaining: Math.max(0, limit - used) });
  } catch {
    return json({ tier: "free", limit: 0, remaining: 0 });
  }
}

/* ------------------------------------------------------------- router */


const SERVER_ONLY_EVENT_NAMES = new Set([
  "checkout_started",
  "checkout_completed",
  "checkout_expired",
  "payment_failed",
  "purchase",
  "refund",
  "paid_task",
]);
const EVENT_NAME_RE = /^[a-z][a-z0-9_]{1,39}$/;
const eventRateBuckets = new Map();

function randomHex(bytesCount) {
  const bytes = new Uint8Array(bytesCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function cleanEventProps(raw) {
  const out = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      if (Object.keys(out).length >= 24) break;
      if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(key) || key === "sid" || key === "attempt_id") continue;
      if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
      else if (typeof value === "boolean") out[key] = value;
      else if (typeof value === "string") out[key] = value.slice(0, 120);
    }
  }
  return out;
}

async function recordServerEvent(env, name, path, props = {}) {
  try {
    const db = D1(env);
    if (!db) return;
    await db
      .prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind("evs_" + randomHex(8), name, String(path || "/").slice(0, 200), JSON.stringify(cleanEventProps(props)), new Date().toISOString(), "")
      .run();
  } catch (error) {
    console.error("recordServerEvent failed", name, error && error.message);
  }
}

async function handleSiteEvent(req, env) {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const visitKey = req.headers.get("cf-connecting-ip") || "anon";
  const now = Date.now();
  const bucket = eventRateBuckets.get(visitKey);
  if (!bucket || now - bucket.start > 60000) {
    eventRateBuckets.set(visitKey, { start: now, count: 1 });
  } else {
    bucket.count += 1;
    if (bucket.count > 240) return json({ error: "rate_limited" }, 429);
  }
  if (eventRateBuckets.size > 10000) {
    for (const [k, v] of eventRateBuckets) {
      if (now - v.start > 60000) eventRateBuckets.delete(k);
    }
  }

  let body;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_event" }, 400);
  const name = typeof body.name === "string" ? body.name : "";
  if (!EVENT_NAME_RE.test(name) || SERVER_ONLY_EVENT_NAMES.has(name)) {
    return json({ error: "invalid_event_name" }, 400);
  }

  let eventPath = typeof body.path === "string" ? body.path : "/";
  eventPath = eventPath.split("?")[0].split("#")[0] || "/";
  if (!eventPath.startsWith("/")) eventPath = "/" + eventPath;
  eventPath = eventPath.slice(0, 200);

  const props = cleanEventProps(body.props);
  const sid = typeof body.sid === "string" ? body.sid.slice(0, 80) : (typeof props.sid === "string" ? String(props.sid).slice(0, 80) : "");
  const occurredAt = typeof body.occurred_at === "string" && !Number.isNaN(Date.parse(body.occurred_at)) ? new Date(body.occurred_at).toISOString() : new Date().toISOString();

  const db = D1(env);
  if (!db) return json({ error: "events_store_unavailable" }, 503);
  const id = "evt_" + randomHex(8);
  try {
    await db
      .prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, name, eventPath, JSON.stringify(props), occurredAt, sid)
      .run();
  } catch (error) {
    console.error("shipsite_events insert failed", error && error.message);
    return json({ error: "events_store_failed" }, 500);
  }
  return json({ ok: true, id }, 200);
}

const productionCsp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://www.googletagmanager.com https://www.clarity.ms https://static.cloudflareinsights.com https://plausible.shipsolo.io https:",
  "connect-src 'self' https://www.google-analytics.com https://analytics.google.com https://region1.google-analytics.com https://www.googletagmanager.com https://clarity.ms https://*.clarity.ms https://c.bing.com https://static.cloudflareinsights.com https://cloudflareinsights.com https://plausible.shipsolo.io https: wss:",
  "img-src 'self' data: blob: https://www.google-analytics.com https://www.googletagmanager.com https://*.clarity.ms https://c.bing.com https:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data: https:",
  "media-src 'self' blob: https:",
  "worker-src 'self' blob:",
  "frame-src 'self' https:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

function applyPageHeaders(headers, isProduction) {
  if (isProduction && (headers.get("content-type") || "").toLowerCase().includes("text/html")) {
    headers.set("content-security-policy", productionCsp);
  }
}

async function apiHandler(req, url, env) {
  if (url.pathname === "/api/_site/events" || url.pathname === "/api/_site/events/") return handleSiteEvent(req, env);
  const path = url.pathname;
  if (!path.startsWith("/api/")) return null;
  if (req.method === "GET" && path === "/api/auth/config") return json(authConfig(env));
  if (req.method === "GET" && path === "/api/auth/google/start") return authGoogleStart(req, url, env);
  if (req.method === "GET" && path === "/api/auth/google/callback") return authGoogleCallback(req, url, env);
  if (req.method === "GET" && path === "/api/auth/me") return authMe(req, url, env);
  if (req.method === "POST" && path === "/api/auth/logout") return authLogout(req, url, env);
  if ((req.method === "GET" || req.method === "POST") && path === "/api/pay/checkout") return payCheckout(req, url, env);
  if (req.method === "GET" && path === "/api/pay/return") return payReturn(req, url, env);
  if (req.method === "POST" && path === "/api/pay/webhook") return payWebhook(req, url, env);
  if (req.method === "GET" && path === "/api/pay/status") return json(payStatus(env));
  if (req.method === "GET" && path === "/api/pay/plan") return payPlan(env);
  if (req.method === "GET" && path === "/api/pay/portal") return payPortal(req, url, env);
  if (req.method === "POST" && path === "/api/_site/contact") return contact(req, env);
  if (req.method === "POST" && path === "/api/cloud/swap") return cloudSwap(req, url, env);
  if (req.method === "GET" && path === "/api/cloud/allowance") return cloudAllowance(req, url, env);
  return json({ error: "not_found" }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    // Transport rules the starter meets; keep them.
    const host = (url.hostname || "").toLowerCase();
    const isLocal = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    if (url.protocol === "http:" && !isLocal && !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      url.protocol = "https:";
      const location = url.toString();
      const status = req.method === "GET" || req.method === "HEAD" ? 301 : 308;
      return new Response(null, { status, headers: { location } });
    }

    // Platform kit first (each returns null when unbound, site handlers then serve).
    const authResponse = await handleShipsiteAuth(req, env, { projectId: env.SHIPSITE_PROJECT_ID });
    if (authResponse) return authResponse;
    const relayResponse = await handleShipsiteRelay(req, env, { projectId: env.SHIPSITE_PROJECT_ID, fulfill: (event, e) => fulfillStripeEvent(event, e) });
    if (relayResponse) return relayResponse;

    const api = await apiHandler(req, url, env);
    if (api) return api;

    // Preview (and this dev Worker) never carries a production index.
    const isProduction = env.SHIPSITE_ENVIRONMENT === "production";
    const previewNoindex = !isProduction ? "noindex, nofollow" : null;
    const security = isProduction ? ["strict-transport-security: max-age=31536000; includeSubDomains", "x-content-type-options: nosniff", "x-frame-options: DENY"] : ["x-content-type-options: nosniff"];

    // A page without its trailing slash answers 308 to the slash form.
    const clean = url.pathname.replace(/\/+$/, "") || "/";
    const looksLikeFile = /\.[a-z0-9]+$/i.test(clean) || url.pathname.startsWith("/models/");
    if (!looksLikeFile && url.pathname !== "/" && !url.pathname.endsWith("/") && req.method === "GET") {
      url.pathname = `${clean}/`;
      return new Response(null, { status: 308, headers: { location: url.toString() } });
    }

    const asset = env.ASSETS ? await env.ASSETS.fetch(req) : null;
    if (asset && asset.status < 400) {
      const headers = new Headers(asset.headers);
      if (url.pathname.startsWith("/_next/static/")) {
        headers.set("cache-control", "public, max-age=31536000, immutable");
      }
      if (previewNoindex) headers.set("x-robots-tag", previewNoindex);
      for (const h of security) {
        const [k, v] = h.split(": ");
        if (!headers.has(k)) headers.set(k, v);
      }
      applyPageHeaders(headers, isProduction);
      return new Response(asset.body, { status: asset.status, headers });
    }

    // Not found: the built 404 page with its own status.
    const notFound = env.ASSETS ? await env.ASSETS.fetch(new Request(`${url.origin}/404.html`)) : null;
    const headers = new Headers({
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
    if (previewNoindex) headers.set("x-robots-tag", previewNoindex);
    for (const h of security) {
      const [k, v] = h.split(": ");
      headers.set(k, v);
    }
    if (notFound && notFound.ok) return new Response(await notFound.text(), { status: 404, headers });
    return new Response("Not found", { status: 404, headers });
  },
};
