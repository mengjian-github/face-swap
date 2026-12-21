// The pricing contract's entry offer: the cheapest paid plan, shared by the
// pricing page and the tool's result card so every control states the same
// price for the same plan. The numbers are the contract's own (pricing.md);
// nothing here invents a price.
import type { PaywallOffer } from "@/components/Paywall";

/** The entry offer — Pro, monthly, no intro period. */
export const ENTRY_OFFER: PaywallOffer = {
  id: "pro",
  tierId: "pro",
  button: "Get Pro — $9.99/month",
  terms: null,
  href: "/api/pay/checkout?plan=pro",
};
