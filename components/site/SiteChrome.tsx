"use client";

// The site's own header and footer, kept to the chrome contract (site_chrome_contract):
// SiteHeader takes config: SiteConfig and an optional currentPath, renders config.nav as
// the visible header strip, and paints config.brandLogo as <img className="brand-logo">
// when it is set. SiteFooter renders config.footerGroups so the legal routes are
// linkable. Free-first launch: no sign-in control and no checkout control here —
import Link from "next/link";
import { usePathname } from "next/navigation";
import { uiStringsFor } from "@/lib/ui-strings";
import { SiteAnalytics } from "@/components/SiteAnalytics";
import { AccountArea } from "@/components/AccountArea";
import type { SiteConfig } from "@/lib/site-config";

type AnalyticsTags = Parameters<typeof SiteAnalytics>[0]["tags"];

/** config.nav as the contract types it: a label and an href, nothing invented. */

const normalize = (path: string | null | undefined): string =>
  (path || "/").replace(/\/+$/, "") || "/";

export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const t = uiStringsFor(config.language);
  const pathname = usePathname();
  const active = normalize(currentPath ?? pathname);
  const nav = config.nav;
  const row = nav.slice(0, 4);
  const more = nav.slice(4);

  const isCurrent = (href: string): boolean => normalize(href) === active;

  const renderLink = (item: { label: string; href: string }, key: string) => (
    <li key={key}>
      <Link href={item.href} aria-current={isCurrent(item.href) ? "page" : undefined}>
        {item.label}
      </Link>
    </li>
  );

  return (
    <>
      <a className="ss-skip" href="#main">
        {t.skipToContent}
      </a>
      <SiteAnalytics tags={(config as SiteConfig & { analyticsTags?: AnalyticsTags }).analyticsTags ?? null} />
      <header className="ss-header">
        <div className="ss-header-inner container">
          <Link className="brand" href="/" aria-label={config.brandName}>
            {config.brandLogo ? (
              <img className="brand-logo" src={config.brandLogo} alt="" width="28" height="28" />
            ) : null}
            <span>{config.brandName}</span>
          </Link>
          <nav className="site-nav" aria-label="Primary">
            <ul>{row.map((item) => renderLink(item, item.href))}</ul>
          </nav>
          <details className="site-nav-more">
            <summary>{t.menuMore}</summary>
            <ul>{more.map((item) => renderLink(item, item.href))}</ul>
            <AccountArea layout="list" />
          </details>
          <AccountArea />
        </div>
      </header>
    </>
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
  const t = uiStringsFor(config.language);
  return (
    <footer className="ss-footer">
      <div className="container ss-footer-inner">
        {(config.footerGroups ?? []).map((group) => (
          <div className="footer-group" key={group.title}>
            <h2>{group.title}</h2>
            <ul>
              {group.links.map((item) => (
                <li key={item.href}>
                  <Link href={item.href}>{item.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="footer-note">{t.footerNote ?? config.footerNote ?? ""}</p>
      </div>
    </footer>
  );
}