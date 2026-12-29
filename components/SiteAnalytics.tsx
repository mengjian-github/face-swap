// The site's analytics tags, one component wherever a page renders them.
// An owner's configured tag loads here; with none configured nothing renders.
// Deliberately no second copy of anything the PageRenderer already paints.
// The tags load through the DOM on the client: no script element is authored
// in JSX, and each is inserted once per page view.

"use client";

import { useEffect } from "react";

export type AnalyticsTags = {
  gtm?: string | null;
  ga?: string | null;
  /** SiteConfig records the GA4 measurement id under ga4. */
  ga4?: string | null;
  clarity?: string | null;
  plausible?: { src?: string | null; domain?: string | null } | null;
  cloudflare?: string | null;
};

type Props = { tags?: AnalyticsTags | null };

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    clarity?: (...args: unknown[]) => void;
  }
}

// Srcs this page view already appended: one loader, never a duplicate tag.
const addedSrcs = new Set<string>();

function addScript(src: string, attrs?: Record<string, string>) {
  if (addedSrcs.has(src)) return;
  const el = document.createElement("script");
  el.src = src;
  el.async = true;
  for (const [key, value] of Object.entries(attrs ?? {})) {
    el.setAttribute(key, value);
  }
  document.head.appendChild(el);
}

export function SiteAnalytics({ tags }: Props) {
  useEffect(() => {
    if (!tags || process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if (tags.gtm) {
      // Google Tag Manager's standard bootstrap, idempotent via dataLayer.
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
      addScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }
    const gaId = tags.ga ?? tags.ga4;
    if (gaId) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () {
        // eslint-disable-next-line prefer-rest-params
        window.dataLayer!.push(arguments);
      };
      window.gtag("js", new Date());
      window.gtag("config", gaId);
      addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`);
    }
    if (tags.plausible?.src) {
      // Only an https src is accepted; an invalid or non-https URL is skipped.
      try {
        if (new URL(tags.plausible.src).protocol === "https:") {
          addScript(tags.plausible.src, {
            "data-domain": tags.plausible.domain ?? "",
          });
        }
      } catch {
        // Not a parsable URL: skip rather than append a broken tag.
      }
    }
    if (tags.cloudflare) {
      addScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }
    if (tags.clarity) {
      const src = `https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`;
      if (!window.clarity) {
        // The tag reads the queue immediately, before the recorder loads.
        const buffer: NonNullable<Window["clarity"]> & { q?: IArguments[] } = function () {
          (buffer.q ??= []).push(arguments);
        };
        window.clarity = buffer;
      }
      if (!Array.from(document.scripts).some(script => script.src === src)) {
        addScript(src);
      }
    }
  }, [tags]);

  return null;
}
