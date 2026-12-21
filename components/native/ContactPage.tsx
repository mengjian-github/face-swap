// Contact: the visitor came to reach the people. The form is the address the
// eye lands on — first after the heading, before any guidance — and the page's
// picture follows it. The sections and the FAQ carry what to send and what to
// expect; the closing action points at the privacy policy by name.
import { Closing, Faq, Section, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import type { PageContent } from "@/lib/content";
import type { SiteConfig } from "@/lib/site-config";
import { ContactForm } from "./ContactForm";

type ContactSection = {
  id: string;
  title: string;
  body?: string;
  items?: { title: string; body: string }[];
};

export default function ContactPage({
  content,
  config,
}: {
  content: PageContent;
  config: SiteConfig;
}) {
  const sections = (content.sections ?? []) as ContactSection[];
  const faq = (content.faq ?? []) as { question?: string; answer?: string }[];
  const ctas = content.ctas ?? [];
  const closing = sections.find((section) => section.id === "form-note");

  return (
    <>
      <SiteHeader config={config} currentPath="/contact/" />
      <main id="main" className="ss-page">
        <header className="ss-doc-head container">
          <h1>{content.h1}</h1>
          {content.heroText ? <p className="ss-lede">{inline(content.heroText)}</p> : null}
        </header>

        {sections.map((section) => (
          <Section
            key={section.id}
            id={section.id}
            title={section.title}
            band={section.id === "before-you-write"}
          >
            {section.id === "before-you-write" ? <ContactForm language={config.language} /> : null}
            {section.body ? <p>{inline(section.body)}</p> : null}
            {section.items?.length ? (
              <div className="ss-card-grid">
                {section.items.map((item) => (
                  <article className="ss-card" key={item.title}>
                    <h3>{item.title}</h3>
                    <p>{inline(item.body)}</p>
                  </article>
                ))}
              </div>
            ) : null}
          </Section>
        ))}

        <figure className="ss-figure container">
          <img
            src="/images/slots/contact-hero.png"
            alt="An envelope on a scatter of red envelopes."
            width="1200"
            height="798"
            loading="lazy"
          />
          <figcaption>An envelope on a scatter of red envelopes — the contact page&apos;s picture.</figcaption>
        </figure>

        {faq.length ? (
          <Faq
            items={faq.map((item) => ({
              question: item.question ?? "",
              answer: item.answer ?? "",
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
