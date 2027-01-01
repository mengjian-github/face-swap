// This site's own Stripe catalog and plan resolution. Shared by worker.mjs and
// the offline checkout harness so the page's plan ids, the Stripe price ids and
// the rejection rules are asserted against one source. Never edit a price; add
// a new one and archive the old one.

export const PRICE_IDS = {
  live: {
    pro: "price_1UryjFGILeKe9UoaUK0F43lV",
    "pro-annual": "price_1UryjGGILeKe9UoaoSSUMWUz",
    studio: "price_1UryjIGILeKe9Uoa86BQGUwZ",
    "studio-annual": "price_1UryjJGILeKe9UoaUzPpnNGf",
  },
  test: {
    pro: "price_1Uryj9GILeKe9Uoapz4HQM0U",
    "pro-annual": "price_1UryjAGILeKe9UoaCmFMOoXn",
    studio: "price_1UryjCGILeKe9UoaLYg5jGMt",
    "studio-annual": "price_1UryjDGILeKe9UoaoqOUoCtK",
  },
};

// The pricing page's plan ids (pro-yearly, studio-yearly) map to the Stripe
// tier ids the products are tagged with (pro-annual, studio-annual).
export const TIER_ALIASES = { "pro-yearly": "pro-annual", "studio-yearly": "studio-annual" };

// Cloud swaps included per billing month for each tier.
export const TIER_LIMITS = { pro: 100, "pro-annual": 100, studio: 400, "studio-annual": 400 };

export function normalizeTier(raw) {
  const t = String(raw || "").trim().toLowerCase();
  return TIER_ALIASES[t] || t;
}

export function priceTableFor(mode) {
  return mode === "live" ? PRICE_IDS.live : PRICE_IDS.test;
}

/**
 * Resolve a checkout request to a tier and its Stripe price.
 * Unknown plans and wrong periods are rejected before Stripe is called; a tier
 * whose price is not configured reports missing_price instead of charging.
 */
export function resolvePlan(rawPlan, period, table) {
  const tier = normalizeTier(rawPlan);
  if (!tier || !Object.prototype.hasOwnProperty.call(table, tier)) {
    return { error: "unknown_plan", status: 400 };
  }
  if (period) {
    const p = String(period).trim().toLowerCase();
    const expected = tier.endsWith("-annual") ? ["annual", "year", "yearly"] : ["month", "monthly"];
    if (!expected.includes(p)) return { error: "wrong_period", status: 400 };
  }
  const price = table[tier];
  if (!price) return { error: "missing_price", status: 503 };
  return { tier, price };
}
