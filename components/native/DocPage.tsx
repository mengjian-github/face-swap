// One document page's composition: the approved copy rendered in the site's
// system — h1, lead, the sections in their array order (a band on the section
// that carries the page's key fact), the section items as cards, the FAQ and
// the closing action. Each policy page is its own component file and passes
// its own content; nothing here invents copy.
import { Cards, Closing, Faq, Section, inline } from "@/components/Layout";
import { CopyTable } from "@/components/copy";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import type { PageContent, PageTable } from "@/lib/content";
import type { SiteConfig } from "@/lib/site-config";

type DocSection = {
  id: string;
  title: string;
  body?: string;
  items?: { title: string; body: string }[];
  table?: PageTable;
};

type DocProps = {
  content: PageContent;
  config: SiteConfig;
  /** The section id that gets the page's tone step (its key fact). */
  bandOn?: string;
};

export default function DocPage({ content, config, bandOn }: DocProps) {
  const sections = (content.sections ?? []) as DocSection[];
  const faq = (content.faq ?? []) as { question?: string; answer?: string; q?: string; a?: string }[];
  const ctas = content.ctas ?? [];
  const closing = sections.find((section) => section.id === "closing");
  const rest = sections.filter((section) => section.id !== "closing");

  return (
    <>
      <SiteHeader
        config={config}
        currentPath={typeof content.schema?.url === "string" ? content.schema.url : undefined}
      />
      <main id="main" className="ss-page">
        <header className="ss-doc-head container">
          <h1>{content.h1}</h1>
          {content.heroText ? <p className="ss-lede">{inline(content.heroText)}</p> : null}
          {ctas.length ? (
            <p className="ss-doc-cta">
              {ctas.map((cta) => (
                <a
                  key={cta.href}
                  className={cta.primary ? "ss-primary" : "ss-secondary"}
                  href={cta.href}
                >
                  {cta.label}
                </a>
              ))}
            </p>
          ) : null}
        </header>

        {rest.map((section) => (
          <Section
            key={section.id}
            id={section.id}
            title={section.title}
            band={section.id === bandOn}
          >
            {section.body ? <p>{inline(section.body)}</p> : null}
            {section.items?.length ? (
              <Cards>
                {section.items.map((item) => (
                  <article className="ss-card" key={item.title}>
                    <h3>{item.title}</h3>
                    <p>{inline(item.body)}</p>
                  </article>
                ))}
              </Cards>
            ) : null}
            <CopyTable table={section.table} />
          </Section>
        ))}

        {faq.length ? (
          <Faq
            items={faq.map((item) => ({
              question: item.question ?? item.q ?? "",
              answer: item.answer ?? item.a ?? "",
            }))}
          />
        ) : null}

        <Closing
          id="close"
          title={closing?.title ?? content.h1}
          line={closing?.body ? inline(closing.body) : undefined}
          action={
            ctas.length ? (
              <a className={ctas[0].primary ? "ss-primary" : "ss-secondary"} href={ctas[0].href}>
                {ctas[0].label}
              </a>
            ) : undefined
          }
        />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
