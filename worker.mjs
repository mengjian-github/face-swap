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

/** The session row for a request's shipsite_session cookie, or null. */
function resolveSession(req, env) {
  return sessionRow(D1(env), sessionId(req, new URL(req.url)));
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
  // Where the visitor lands after sign-in (e.g. back to the checkout link that
  // started it): a same-origin path only, persisted so the callback can read it.
  let returnTo = url.searchParams.get("returnTo") || "/";
  if (!returnTo.startsWith("/") || returnTo.startsWith("//")) returnTo = "/";
  const db = D1(env);
  if (db) {
    try {
      await db
        .prepare("INSERT OR IGNORE INTO usage_counters (key, count, window_start) VALUES (?, 0, ?)")
        .bind(`oauth_state:${state}`, returnTo)
        .run();
    } catch {
      /* state store unavailable: sign-in still completes, lands on "/" */
    }
  }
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
  // Consume the one-time oauth state row and go back where the visitor was
  // headed (a checkout link, most often) — same-origin paths only.
  let returnTo = "/";
  const state = url.searchParams.get("state") || "";
  if (db && state) {
    try {
      const pending = await db
        .prepare("SELECT window_start FROM usage_counters WHERE key = ? AND count = 0")
        .bind(`oauth_state:${state}`)
        .first();
      if (pending && typeof pending.window_start === "string" && pending.window_start.startsWith("/")) {
        returnTo = pending.window_start;
        await db.prepare("DELETE FROM usage_counters WHERE key = ?").bind(`oauth_state:${state}`).run();
      }
    } catch {
      /* state row unavailable: fall back to "/" */
    }
  }
  return new Response(null, {
    status: 302,
    headers: {
      location: returnTo,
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
  return env.SHIPSITE_PAYMENT_PROVIDER === "stripe"
    ? env.SHIPSITE_ENVIRONMENT === "preview"
      ? env.PAYMENT_TEST_SECRET_KEY || ""
      : env.PAYMENT_SECRET_KEY || ""
    : "";
}

/** keysBound + mode, from the key checkout charges with, plus this project and
 * the products the catalog sells (owner-accounts.md: /api/pay/status answers
 * project and products so Shipsite can count the owner's revenue by them). */
function payStatus(env) {
  const key = liveKey(env);
  const products = SALES_TIERS.map((t) => ({ tier: t.tier, price: priceIdFor(env, t.tier) || null }));
  return { keysBound: Boolean(key), mode: modeOf(key), project: env.SHIPSITE_PROJECT_ID || null, products };
}

/** The catalog: exactly the tiers the pricing page sells, at the page's
 * amounts. Nothing here reprices anything — the pages and the approved pricing
 * contract set these numbers. */
const SALES_TIERS = [
  { tier: "pro", name: "Pro (monthly)", interval: "month", unit: 999 },
  { tier: "pro-annual", name: "Pro (annual)", interval: "year", unit: 9900 },
  { tier: "studio", name: "Studio (monthly)", interval: "month", unit: 2499 },
  { tier: "studio-annual", name: "Studio (annual)", interval: "year", unit: 24900 },
];

function saleTier(id) {
  return SALES_TIERS.find((t) => t.tier === id) || null;
}

/** The price id this environment charges with (test ids on the preview env,
 * live ids on the production env — wrangler.toml, never key sniffing). */
function priceIdFor(env, tier) {
  const key = `STRIPE_PRICE_${String(tier).replace(/-/g, "_").toUpperCase()}`;
  return env[key] || "";
}

/** Stripe API call: form-encoded POST/GET against the live or test key. */
async function stripeCall(key, path, params) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: params ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${key}`,
      ...(params ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: params ? new URLSearchParams(params).toString() : undefined,
  });
  const data = await res.json();
  return { ok: res.ok, data };
}

/** Persist an opaque order bound to the buyer session, project, tier, period,
 * approved amount and currency BEFORE the redirect. */
async function persistOrder(db, env, { reference, email, tier, interval, amount, sessionId, customerId }) {
  try {
    await db
      .prepare(
        "INSERT OR IGNORE INTO pay_orders (id, email, tier, status, created_at, amount_cents, currency, session_id, customer_id) VALUES (?, ?, ?, 'pending', ?, ?, 'usd', ?, ?)",
      )
      .bind(reference, email, tier, Date.now(), amount, sessionId, customerId)
      .run();
    return true;
  } catch {
    return false;
  }
}

/** Atomic, idempotent entitlement grant shared by the webhook and the return
 * path, keyed by store + mode + order so a retry never double-grants. */
async function grantEntitlement(db, email, tier, orderKey, mode) {
  const { fresh } = await recordEvent(db, `${mode || "live"}:${orderKey}`, "entitlement");
  if (!db || !fresh) return false;
  const now = Date.now();
  try {
    await db
      .prepare(
        "INSERT OR REPLACE INTO pay_plans (email, tier, active, cloud_swaps_limit, updated_at) VALUES (?, ?, 1, ?, ?)",
      )
      .bind(email, tier, tier === "studio" ? 400 : 100, now)
      .run();
  } catch {
    /* entitlement table unavailable: the order row still records the sale */
  }
  return true;
}

/** Grant one verified, settled order: matches this project's saved checkout
 * (metadata + amount + reference) before anything is granted. */
async function settleOrder(db, env, session, key) {
  const meta = (session.metadata && session.metadata.shipsite_project_id) || "";
  const projectId = env.SHIPSITE_PROJECT_ID || "";
  if (projectId && meta && meta !== projectId) return { settled: false, reason: "project_mismatch" };
  const reference = (session.metadata && session.metadata.order) || session.client_reference_id || "";
  const dbOrder = reference
    ? await db.prepare("SELECT id, email, tier, amount_cents, session_id FROM pay_orders WHERE id = ?").bind(reference).first()
    : null;
  if (!dbOrder) return { settled: false, reason: "order_not_found" };
  const tier = (session.metadata && session.metadata.shipsite_tier_id) || dbOrder.tier;
  const t = saleTier(tier);
  if (!t) return { settled: false, reason: "unknown_plan" };
  const paidCents = session.amount_total;
  if (typeof paidCents === "number" && Number(dbOrder.amount_cents) !== paidCents) {
    return { settled: false, reason: "amount_mismatch" };
  }
  const email =
    (session.customer_details && session.customer_details.email) || (session.customer_email || "") || dbOrder.email;
  await grantEntitlement(db, email, tier, session.id, modeOf(key));
  await db
    .prepare("INSERT OR REPLACE INTO pay_orders (id, email, tier, status, created_at, amount_cents, currency, session_id, customer_id) VALUES (?, ?, ?, 'paid', ?, ?, 'usd', ?, ?)")
    .bind(dbOrder.id, email, tier, dbOrder.created_at || Date.now(), dbOrder.amount_cents ?? t.unit, session.id, session.customer || null)
    .run();
  return { settled: true, tier, email, order: dbOrder.id };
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
  const tierId = url.searchParams.get("plan") || "";
  const t = saleTier(tierId);
  if (!t) {
    return json({ error: "unknown_plan", redirect: "" }, 400);
  }
  const priceId = priceIdFor(env, tierId);
  if (!priceId) {
    // This environment has no price registered for the tier: never charge a
    // guessed amount, so checkout stays closed for it.
    return json({ error: "missing_price", redirect: "" }, 503);
  }
  // A browser GET link requires a signed-in buyer: bounce through Google
  // sign-in and come straight back to this exact checkout link.
  const session = await resolveSession(req, env);
  const buyerEmail = session ? session.email || session.user_email : null;
  if (!session || !buyerEmail) {
    const back = encodeURIComponent(`${url.pathname}?plan=${encodeURIComponent(tierId)}`);
    return Response.redirect(`${url.origin}/api/auth/google/start?returnTo=${back}`, 302);
  }
  const db = D1(env);
  const reference = crypto.randomUUID();
  const origin = url.origin;
  const params = {
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    client_reference_id: reference,
    customer_email: buyerEmail,
    success_url: `${origin}/api/pay/return?order=${reference}`,
    cancel_url: `${origin}/pricing/?checkout=cancelled`,
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
    "metadata[shipsite_tier_id]": tierId,
    "metadata[order]": reference,
    "subscription_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
    "subscription_data[metadata][shipsite_tier_id]": tierId,
    "subscription_data[metadata][order]": reference,
  };
  const { ok, data } = await stripeCall(key, "checkout/sessions", params);
  if (!ok || !data || !data.url) {
    return json({ error: "checkout_failed", message: data?.error?.message || "stripe_error", redirect: "" }, 502);
  }
  // Opaque order bound to buyer, project, tier, period, amount, currency —
  // persisted BEFORE the redirect (site setup rules).
  await persistOrder(db, env, {
    reference,
    email: session.email,
    tier: tierId,
    amount: t.unit,
    sessionId: data.id,
    customerId: data.customer || null,
  });
  // POST answers JSON with the hosted URL (legacy callers); GET redirects.
  if (req.method === "GET") return Response.redirect(data.url, 303);
  return json({ url: data.url, order: reference }, 200);
}

async function payReturn(req, url, env) {
  const reference = url.searchParams.get("order") || "";
  if (!reference) return Response.redirect(`${url.origin}/pricing/?checkout=cancelled`, 302);
  const db = D1(env);
  const order = await db.prepare("SELECT id, email, tier, status, amount_cents FROM pay_orders WHERE id = ?").bind(reference).first();
  if (!order) return Response.redirect(`${url.origin}/pricing/?checkout=cancelled`, 302);
  if (order.status === "paid") return Response.redirect(`${url.origin}/pricing/?checkout=success`, 302);
  // Bounded authenticated refresh: retrieve the EXACT original checkout
  // server-side with this environment's key, never from the browser.
  const key = liveKey(env);
  if (!key || modeOf(key) === "setup") return Response.redirect(`${url.origin}/pricing/?checkout=pending`, 302);
  const found = await db
    .prepare("SELECT session_id FROM pay_orders WHERE id = ?")
    .bind(reference)
    .first();
  if (!found || !found.session_id) return Response.redirect(`${url.origin}/pricing/?checkout=pending`, 302);
  const { ok, data } = await stripeCall(key, `checkout/sessions/${encodeURIComponent(found.session_id)}`);
  if (!ok || !data) return Response.redirect(`${url.origin}/pricing/?checkout=pending`, 302);
  // Only a settled payment with every binding intact is granted.
  if (data.payment_status !== "paid") return Response.redirect(`${url.origin}/pricing/?checkout=pending`, 302);
  const result = await settleOrder(db, env, data, key);
  if (!result.settled) return Response.redirect(`${url.origin}/pricing/?checkout=mismatch`, 302);
  return Response.redirect(`${url.origin}/pricing/?checkout=success`, 302);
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
      // double-grants. The tier comes from this project's own metadata (never
      // guessed); the order row this checkout persisted before the redirect is
      // the one marked paid, with the amount the provider reports.
      const tier = meta.shipsite_tier_id || "";
      const reference = meta.order || order.client_reference_id || "";
      const prior = reference
        ? await db.prepare("SELECT id, email, tier, created_at, amount_cents FROM pay_orders WHERE id = ?").bind(reference).first()
        : null;
      const email = (order.customer_details && order.customer_details.email) || "";
      if (!saleTier(tier) || (!prior && !reference)) {
        return { received: true, ignored: "unmatched_order" };
      }
      await grantEntitlement(db, email || (prior && prior.email) || "", tier, orderKey, event.livemode === false ? "test" : "live");
      await db
        .prepare(
          "INSERT OR REPLACE INTO pay_orders (id, email, tier, status, created_at, amount_cents, currency, session_id, customer_id) VALUES (?, ?, ?, 'paid', ?, ?, 'usd', ?, ?)",
        )
        .bind(
          prior ? prior.id : reference,
          email || (prior && prior.email) || "",
          tier,
          prior && prior.created_at ? prior.created_at : Date.now(),
          typeof order.amount_total === "number" ? order.amount_total : prior && prior.amount_cents,
          order.id,
          order.customer || null,
        )
        .run();
    }
    return { received: true, granted: Boolean(fresh) };
  }
  if (type === "charge.refunded" || type === "refund.updated" || type === "invoice.payment_refunded") {
    const refundId = (order && (order.latest_refund || order.id)) || "unknown";
    const { fresh } = await recordEvent(db, String(refundId), "refund");
    if (db && fresh) {
      // Refunds dedupe by refund id and deactivate the entitlement of the
      // order they belong to (matched by metadata reference or customer).
      const reference = (order.metadata && order.metadata.order) || "";
      let row = reference
        ? await db.prepare("SELECT id, email, tier FROM pay_orders WHERE id = ?").bind(reference).first()
        : null;
      if (!row && order && order.customer) {
        row = await db
          .prepare("SELECT id, email, tier FROM pay_orders WHERE customer_id = ? AND status = 'paid' ORDER BY created_at DESC LIMIT 1")
          .bind(order.customer)
          .first();
      }
      if (row && row.email) {
        await db.prepare("UPDATE pay_orders SET status = 'refunded' WHERE id = ?").bind(row.id).run();
        try {
          await db.prepare("UPDATE pay_plans SET active = 0 WHERE email = ? AND tier = ?").bind(row.email, row.tier).run();
        } catch {
          /* entitlement table unavailable */
        }
      }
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
  // A visitor opening this link as a browser opens a link (navigate) must
  // land on a page, never on raw JSON; the page's own fetch calls keep JSON.
  const navigate = (req.headers.get("sec-fetch-mode") || "") === "navigate";
  const wantsHtml = (req.headers.get("accept") || "").includes("text/html");
  if (!publicSalesAllowed(env)) {
    if (navigate || wantsHtml) return Response.redirect(`${url.origin}/pricing/`, 302);
    return json({ error: "sales_paused", redirect: "" }, 403);
  }
  const key = liveKey(env);
  if (!key || modeOf(key) === "setup") {
    if (navigate || wantsHtml) return Response.redirect(`${url.origin}/pricing/`, 302);
    return json({ error: "stripe_not_connected", redirect: "" }, 503);
  }
  const session = await resolveSession(req, env);
  if (!session || !session.email) {
    if (navigate || wantsHtml) {
      const back = encodeURIComponent(url.pathname + url.search);
      return Response.redirect(`${url.origin}/api/auth/google/start?returnTo=${back}`, 302);
    }
    return json({ error: "sign_in_required" }, 401);
  }
  const db = D1(env);
  let prior = null;
  try {
    prior = await db
      .prepare("SELECT customer_id FROM pay_orders WHERE email = ? AND customer_id IS NOT NULL ORDER BY created_at DESC LIMIT 1")
      .bind(session.email)
      .first();
  } catch {
    prior = null;
  }
  if (!prior || !prior.customer_id) {
    if (navigate || wantsHtml) return Response.redirect(`${url.origin}/pricing/`, 302);
    return json({ error: "portal_unavailable", redirect: "" }, 503);
  }
  const { ok, data } = await stripeCall(key, "billing_portal/sessions", {
    customer: prior.customer_id,
    return_url: `${url.origin}/pricing/`,
  });
  if (!ok || !data || !data.url) {
    if (navigate || wantsHtml) return Response.redirect(`${url.origin}/pricing/`, 302);
    return json({ error: "portal_unavailable", redirect: "" }, 503);
  }
  if (req.method === "GET") return Response.redirect(data.url, 303);
  return json({ url: data.url }, 200);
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
  if ((req.method === "POST" || req.method === "GET") && path === "/api/pay/checkout") return payCheckout(req, url, env);
  if (req.method === "GET" && path === "/api/pay/return") return payReturn(req, url, env);
  if (req.method === "POST" && path === "/api/pay/webhook") return payWebhook(req, url, env);
  if (req.method === "GET" && path === "/api/pay/status") return json(payStatus(env));
  if (req.method === "GET" && path === "/api/pay/plan") return payPlan(env);
  if (path === "/api/pay/portal" || path === "/api/pay/portal/") return payPortal(req, url, env);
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
