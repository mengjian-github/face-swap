// The site's analytics tags, one component wherever a page renders them.
// An owner's configured tag loads here; with none configured nothing renders.
// Deliberately no second copy of anything the PageRenderer already paints.

type Props = {
  tags?: {
    gtm?: string | null;
    ga?: string | null;
    clarity?: string | null;
    plausible?: { src?: string | null; domain?: string | null } | null;
    cloudflare?: string | null;
  } | null;
};

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    clarity?: (...args: unknown[]) => void;
  }
}

export function SiteAnalytics({ tags }: Props) {
  if (!tags) return null;
  const scripts: Array<{ src: string; attrs?: Record<string, string> }> = [];
  if (tags.gtm) {
    scripts.push({ src: `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}` });
  }
  if (tags.ga) {
    scripts.push({ src: `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga)}` });
  }
  if (tags.plausible?.src) {
    scripts.push({ src: tags.plausible.src });
  }
  if (tags.cloudflare) {
    scripts.push({
      src: `https://static.cloudflareinsights.com/beacon.min.js`,
      attrs: { "data-cf-beacon": `{"token": "${tags.cloudflare}"}` },
    });
  }
  if (tags.clarity) {
    // Microsoft Clarity's snippet, idempotent via window.clarity.
    scripts.push({
      src: `https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`,
    });
  }
  if (!scripts.length) return null;
  return (
    <>
      {tags.gtm ? (
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${tags.gtm}');`,
          }}
        />
      ) : null}
      {scripts
        .filter((script) => !script.src.includes("gtm.js"))
        .map((script) => (
          <script key={script.src} src={script.src} async {...(script.attrs ?? {})} />
        ))}
    </>
  );
}
