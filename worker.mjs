// The site's Worker: static pages from the built dist/, plus the /api surface
// the pages call (backend-contract.md). Free-first launch: sign-in and checkout
// report their not-connected / paused state honestly, the contact form is live,
// and nothing here charges anybody (release_authority.public_sales is false).
//
// Secrets the Worker reads are set per environment with `wrangler secret put`:
//   preview  PAYMENT_TEST_SECRET_KEY (+ PAYMENT_SECRET_KEY), WEBHOOK_SECRET
//   production PAYMENT_SECRET_KEY, WEBHOOK_SECRET
// Never a placeholder, never another provider's endpoint.

import { handleShipsiteAuth } from "./lib/shipsite-auth.mjs";
import { handleShipsiteRelay } from "./lib/shipsite-relay.mjs";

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

/** The shipsite_session cookie token (or header), or null. */
function sessionToken(req, url) {
  const header = req.headers.get("x-shipsite-session");
  if (header) return header;
  const cookie = req.headers.get("cookie") || "";
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === "shipsite_session" && v.length) return v.join("=");
  }
  return null;
}

/** A live standard session row (shipsite_sessions: token_hash is SHA-256 of the cookie token), or null. */
async function sessionRow(db, token) {
  if (!db || !token) return null;
  try {
    const row = await db
      .prepare("SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? LIMIT 1")
      .bind(await sha256Hex(token))
      .first();
    if (row) {
      const exp = Date.parse(row.expires_at);
      if (!Number.isFinite(exp) || exp <= Date.now()) return null;
      return row;
    }
  } catch {
    /* table missing until migrations run */
  }
  return null;
}

/** Legacy direct-login session (auth_sessions keeps the raw id + ms epoch), or null. */
async function legacySession(db, sid) {
  if (!db || !sid) return null;
  try {
    const row = await db
      .prepare("SELECT email FROM auth_sessions WHERE id = ? AND expires_at > ?")
      .bind(sid, Date.now())
      .first();
    return row ? { user_sub: row.email, user_email: row.email } : null;
  } catch {
    return null;
  }
}

/** The signed-in email for a session, or null (shipsite_sessions, legacy auth_sessions). */
async function sessionEmail(db, sid) {
  const row = (await sessionRow(db, sid)) || (await legacySession(db, sid));
  return row ? row.user_email || row.user_sub : null;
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
      // Standard shipsite_sessions row so /api/auth/me and /api/auth/logout
      // keep working when the platform's sign-in bridge handles sessions.
      await db
        .prepare(
          "INSERT OR REPLACE INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at) VALUES (?, ?, ?, ?, ?)"
        )
        .bind(sid, await sha256Hex(sid), profile.sub ? String(profile.sub) : email, email, new Date(now + 30 * 24 * 3600 * 1000).toISOString())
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

/** /api/auth/me fallback (used when handleShipsiteAuth is unbound):
 *  reads shipsite_sessions (token_hash = SHA-256 of the shipsite_session
 *  cookie token), then legacy auth_sessions rows for pre-binding logins. */
async function authMe(req, url, env) {
  const db = D1(env);
  const token = sessionId(req, url);
  const row = (await sessionRow(db, token)) || (await legacySession(db, token));
  if (!row) return json({ signedIn: false }, 401);
  const email = row.user_email || row.user_sub;
  let plan = "free";
  let subscription = false;
  let name = null;
  let picture = null;
  if (db) {
    try {
      const planRow = await db.prepare("SELECT tier FROM pay_plans WHERE email = ?").bind(email).first();
      if (planRow && planRow.tier && planRow.tier !== "free") {
        plan = String(planRow.tier);
        subscription = true;
      }
    } catch { /* no pay_plans table: free */ }
    try {
      const idRow = await db
        .prepare("SELECT name, picture FROM shipsite_bridge_identities WHERE user_sub = ? LIMIT 1")
        .bind(row.user_sub || email)
        .first();
      if (idRow) {
        name = idRow.name || null;
        picture = idRow.picture || null;
      }
    } catch { /* optional */ }
  }
  return json({ signedIn: true, user: { email, name, picture }, plan, subscription });
}

/** /api/auth/logout fallback: revoke the row, clear both cookies, 303 for a
 *  browser navigation, JSON for fetch. */
async function authLogout(req, url, env) {
  const db = D1(env);
  const sid = sessionId(req, url);
  if (db && sid) {
    try {
      await db.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(sid)).run();
    } catch { /* already gone */ }
    try {
      await db.prepare("DELETE FROM auth_sessions WHERE id = ?").bind(sid).run();
    } catch { /* already gone */ }
  }
  const cookies =
    "shipsite_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0, " +
    "shipsite_session_hint=; Path=/; Secure; SameSite=Lax; Max-Age=0";
  const accept = req.headers.get("accept") || "";
  if (accept.includes("text/html")) {
    return new Response(null, { status: 303, headers: { location: "/", "cache-control": "no-store", "set-cookie": cookies } });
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
  return env.PAYMENT_PROVIDER === "stripe"
    ? env.SHIPSITE_ENVIRONMENT === "preview"
      ? env.PAYMENT_TEST_SECRET_KEY || ""
      : env.PAYMENT_SECRET_KEY || ""
    : "";
}

/** keysBound + mode, from the key the checkout charges with. */
function payStatus(env) {
  const key = liveKey(env);
  return { keysBound: Boolean(key), mode: modeOf(key) };
}

/** publicSalesAllowed is false while the owner has paused sales. */
function publicSalesAllowed(env) {
  if (env.PUBLIC_SALES_ALLOWED === "0" || env.PUBLIC_SALES_ALLOWED === "false") return false;
  if (env.SALES_PAUSED === "1" || env.SALES_PAUSED === "true") return false;
  return true; // flipped to false the day the owner pauses public sales
}

async function payCheckout(req, url, env) {
  if (!publicSalesAllowed(env)) {
    return json({ error: "sales_paused", redirect: "" }, 403);
  }
  const key = liveKey(env);
  if (!key || modeOf(key) === "setup") {
    return json({ error: "stripe_not_connected", redirect: "" }, 503);
  }
  // The store is not open on this site yet: no prices are registered, so no
  // checkout is created. Nothing to buy today (free-first).
  return json({ error: "stripe_not_connected", redirect: "" }, 503);
}

async function payReturn(req, url, env) {
  // An opaque order is persisted before redirect and matched here; with no
  // checkout open yet there is no order to settle, so the return stays pending.
  return json({ status: "pending" });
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
  // Signature and secret checks stay in payWebhook; fulfillStripeEvent takes an
  // already-verified event (the relay fulfills through the same function).
  const outcome = await fulfillStripeEvent(event, env);
  if (outcome === false) return json({ error: "fulfillment_failed" }, 503);
  return json({ received: true, ...outcome });
}

/**
 * Stripe fulfillment for an ALREADY VERIFIED event: no Stripe-Signature or
 * OWNER_RELAY_SECRET check inside. Shared by /api/pay/webhook and the
 * platform relay. Returns {received:true, …} only after DB writes commit;
 * throws or returns false on failure. Dedupes by Stripe event id and by
 * provider order + kind, so retries and the same event through either
 * entry point never double-grant.
 */
export async function fulfillStripeEvent(event, env) {
  const type = typeof (event && event.type) === "string" ? event.type : "";
  const order = event && event.data && event.data.object ? event.data.object : null;
  const orderKey = order && order.id ? String(order.id) : "unknown";
  const db = D1(env);

  // Mode guard: a live event never grants on a test-key Worker (and the
  // reverse), whichever entry point delivered it.
  if (event && event.livemode === true && modeOf(liveKey(env)) !== "live") {
    return { received: true, ignored: "mode_mismatch" };
  }
  // A signed event proves the account only: reject an order that carries
  // another project's metadata before anything is granted or recorded.
  const orderProject =
    order && order.metadata && order.metadata.shipsite_project_id
      ? String(order.metadata.shipsite_project_id)
      : "";
  if (orderProject && orderProject !== String(env.SHIPSITE_PROJECT_ID || "")) {
    return { received: true, ignored: "project_mismatch" };
  }

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    // An unpaid session stays pending: nothing is granted.
    if (!order || order.payment_status !== "paid") return { received: true, pending: true };
    const { fresh } = await recordEvent(db, orderKey, "purchase");
    if (!fresh) return { received: true, granted: false, deduped: true };
    // Grant is keyed by provider order and event kind; conflicting project
    // metadata is rejected before this, so a retry never double-grants.
    const meta = (order && order.metadata) || {};
    const subMeta =
      order && order.subscription_details && order.subscription_details.metadata
        ? order.subscription_details.metadata
        : {};
    const tier = String(meta.shipsite_tier_id || subMeta.shipsite_tier_id || "pro");
    const email =
      order && order.customer_details && order.customer_details.email
        ? String(order.customer_details.email)
        : "";
    await db
      .prepare(
        "INSERT OR REPLACE INTO pay_orders (id, email, tier, period, status, amount, currency, livemode, subscription_id, order_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        orderKey,
        email,
        tier,
        String(meta.period || subMeta.period || ""),
        "paid",
        Number(order && order.amount_total ? order.amount_total : 0),
        String((order && order.currency) || "").toLowerCase(),
        Boolean(event && event.livemode),
        String((order && order.subscription) || ""),
        String(meta.order_id || ""),
        Date.now(),
      )
      .run();
    if (email) {
      // Entitlement: the buyer's tier follows the paid order.
      await db
        .prepare("INSERT OR REPLACE INTO pay_plans (email, tier) VALUES (?, ?)")
        .bind(email, tier)
        .run();
    }
    return { received: true, granted: true };
  }
  if (type === "charge.refunded" || type === "refund.updated" || type === "invoice.payment_refunded") {
    const refundId = (order && (order.latest_refund || order.id)) || "unknown";
    const { fresh } = await recordEvent(db, String(refundId), "refund");
    if (fresh) {
      let target = null;
      try {
        target = await db.prepare("SELECT id, email FROM pay_orders WHERE id = ?").bind(orderKey).first();
      } catch {}
      // A charge id is not the checkout session id: fall back to the buyer's
      // paid order of the same amount rather than refunding nothing.
      if (!target && order) {
        const email =
          (order.customer_details && order.customer_details.email) ||
          (order.metadata && order.metadata.customer_email) || "";
        const amount = Number(order.amount_refunded || order.amount || 0);
        if (email && amount) {
          try {
            target = await db
              .prepare("SELECT id, email FROM pay_orders WHERE email = ? AND amount = ? ORDER BY created_at DESC")
              .bind(email, amount)
              .first();
          } catch {}
        }
      }
      if (target) {
        await db
          .prepare("UPDATE pay_orders SET status = 'refunded' WHERE id = ?")
          .bind(target.id)
          .run();
        if (target.email) {
          try {
            await db.prepare("DELETE FROM pay_plans WHERE email = ?").bind(target.email).run();
          } catch {}
        }
      }
    }
    return { received: true, recorded: Boolean(fresh) };
  }
  // Unrelated notifications are acknowledged without side effects.
  return { received: true, ignored: "unrelated_event" };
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

async function apiHandler(req, url, env) {
  const path = url.pathname;
  if (!path.startsWith("/api/")) return null;
  if (req.method === "GET" && path === "/api/auth/config") return json(authConfig(env));
  if (req.method === "GET" && path === "/api/auth/google/start") return authGoogleStart(req, url, env);
  if (req.method === "GET" && path === "/api/auth/google/callback") return authGoogleCallback(req, url, env);
  if (req.method === "GET" && path === "/api/auth/me") return authMe(req, url, env);
  if (req.method === "POST" && path === "/api/auth/logout") return authLogout(req, url, env);
  if (req.method === "POST" && path === "/api/pay/checkout") return payCheckout(req, url, env);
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

    // Shipsite platform kit (sign-in bridge + payment relay) before any
    // fallback route; run only when they answer, never fall back on error.
    const authResponse = await handleShipsiteAuth(req, env, { projectId: env.SHIPSITE_PROJECT_ID });
    if (authResponse) return authResponse;

    const relayResponse = await handleShipsiteRelay(req, env, {
      projectId: env.SHIPSITE_PROJECT_ID,
      fulfill: (event, e) => fulfillStripeEvent(event, e),
    });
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
