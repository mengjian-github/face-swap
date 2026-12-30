// Face swap AI guide (/face-swap-ai/): explains what face swap AI is, how to
// judge a natural result, and lets the visitor try the existing local tool.
// Renders content/face-swap-ai.json verbatim in the site's shared kit — the
// same chrome as /pricing/ and the same section, card and table components.
import { Cards, Section, inline } from "@/components/Layout";
import { Copy, CopyTable } from "@/components/copy";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageContent, PageSection } from "@/lib/content";
import type { SiteConfig } from "@/lib/site-config";
import { FaceSwapTool } from "./FaceSwapTool";

type GuideItem = { title: string; body: string };
type GuideCta = { label: string; href: string; primary?: boolean };

function GuideSectionBody({ section }: { section: PageSection }) {
  const items = (section.items ?? []) as GuideItem[];
  return (
    <>
      {section.body ? <Copy text={section.body} /> : null}
      {items.length ? (
        <Cards>
          {items.map((item) => (
            <article key={item.title} className="ss-card">
              <h3>{item.title}</h3>
              <Copy text={item.body} />
            </article>
          ))}
        </Cards>
      ) : null}
      <CopyTable table={section.table} />
    </>
  );
}

export default function FaceSwapAiPage({ content, config }: { content: PageContent; config: SiteConfig }) {
  const strings = uiStringsFor(config.language);
  const ctas = ((content as unknown as { ctas?: GuideCta[] }).ctas ?? []) as GuideCta[];

  return (
    <>
      <SiteHeader config={config} currentPath="/face-swap-ai/" />
      <main id="main" className="ss-page">
        <header className="ss-doc-head container">
          <h1>{content.h1}</h1>
          {content.heroText ? <p className="ss-lede">{inline(content.heroText)}</p> : null}
          {ctas.length ? (
            <p className="ss-doc-cta">
              {ctas.map((cta) => (
                <a key={`${cta.label}-${cta.href}`} className={cta.primary ? "ss-primary" : "ss-secondary"} href={cta.href}>
                  {cta.label}
                </a>
              ))}
            </p>
          ) : null}
        </header>

        {content.sections.map((section, index) => {
          // The embedded tool frame renders <section id="tool"> itself; keep ids unique.
          const sectionId = section.id === "tool" ? undefined : section.id;
          return (
            <Section key={section.id} id={sectionId} title={section.title} band={index % 2 === 1}>
              <GuideSectionBody section={section} />
              {section.id === "tool" ? <FaceSwapTool label={section.title} strings={strings} /> : null}
            </Section>
          );
        })}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
