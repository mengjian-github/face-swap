"use client";

import { useEffect } from "react";
import siteConfig from "../lib/site-config.json";

type PlausibleTag = { src?: string; domain?: string };

type AnalyticsTagConfig = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: PlausibleTag;
};

/**
 * Loads the owner's analytics tags from lib/site-config.json on the production
 * build only. Mount once in the root layout; renders nothing in the DOM and
 * appends each vendor script to document.head at most once.
 */
export default function SiteAnalytics() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const tags = siteConfig.analyticsTags as AnalyticsTagConfig | undefined;
    if (!tags) return;

    const appendOnce = (
      key: string,
      src: string,
      attrs?: Record<string, string>,
      defer = false,
    ) => {
      if (document.head.querySelector(`script[data-shipsite-analytics="${key}"]`)) return;
      const el = document.createElement("script");
      el.setAttribute("data-shipsite-analytics", key);
      el.src = src;
      el.async = true;
      if (defer) el.defer = true;
      if (attrs) {
        for (const [name, value] of Object.entries(attrs)) {
          el.setAttribute(name, value);
        }
      }
      document.head.appendChild(el);
    };

    const w = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
    };

    if (tags.gtm) {
      try {
        w.dataLayer = w.dataLayer || [];
        w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
        appendOnce("gtm", "https://www.googletagmanager.com/gtm.js?id=" + encodeURIComponent(tags.gtm));
      } catch {
        // Keep loading the remaining configured tags.
      }
    }

    if (tags.ga4) {
      try {
        w.dataLayer = w.dataLayer || [];
        w.gtag = function () {
          w.dataLayer!.push(arguments);
        };
        w.gtag("js", new Date());
        w.gtag("config", tags.ga4);
        appendOnce("ga4", "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(tags.ga4));
      } catch {
        // Keep loading the remaining configured tags.
      }
    }

    if (tags.clarity) {
      try {
        w.clarity =
          w.clarity ||
          function () {
            (w.clarity!.q = w.clarity!.q || []).push(arguments);
          };
        appendOnce("clarity", "https://www.clarity.ms/tag/" + encodeURIComponent(tags.clarity));
      } catch {
        // Keep loading the remaining configured tags.
      }
    }

    if (tags.cloudflare) {
      try {
        appendOnce(
          "cloudflare",
          "https://static.cloudflareinsights.com/beacon.min.js",
          { "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }) },
          true,
        );
      } catch {
        // Keep loading the remaining configured tags.
      }
    }

    if (tags.plausible?.src && tags.plausible?.domain) {
      try {
        const url = new URL(tags.plausible.src);
        if (url.protocol === "https:") {
          appendOnce("plausible", url.href, { "data-domain": tags.plausible.domain });
        }
      } catch {
        // Skip an invalid or non-https Plausible URL.
      }
    }
  }, []);

  return null;
}
