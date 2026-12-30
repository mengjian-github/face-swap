import type { ComponentType } from "react";
import type { PageContent } from "../../lib/content";
import type { SiteConfig } from "../../lib/site-config";

import ConsentPage from "./ConsentPage";
import ContactPage from "./ContactPage";
import CookiesPage from "./CookiesPage";
import FaceSwapAiPage from "./FaceSwapAiPage";
import HomePage from "./HomePage";
import PrivacyPage from "./PrivacyPage";
import PricingPage from "./PricingPage";
import RefundPage from "./RefundPage";
import TermsPage from "./TermsPage";

export type PageProps = {
  route?: unknown;
  content: PageContent;
  config: SiteConfig;
};

/**
 * Registered native routes. The path key is the route with a trailing slash.
 * The PageRenderer renders the component as the whole page body when the
 * registry carries the route; otherwise the page keeps its platform rendering.
 */
export const nativeRoutes: Record<string, ComponentType<PageProps>> = {
  "/": HomePage,
  "/consent/": ConsentPage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/face-swap-ai/": FaceSwapAiPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
};
