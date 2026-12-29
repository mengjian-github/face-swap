// Pricing: the visitor came to compare what is free and what a plan buys.
// The approved copy renders in the site's system — h1, lead, the plans side by
// side with one action each, the comparison table in a scroll wrapper, the FAQ
// and the closing action. Free-first launch: the free plan keeps the tool CTA;
// every paid tier has its own checkout control, the monthly and the annual one
// alike (a toggle-less page keeps both sets in the HTML).
import { Closing, Faq, Section, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import type { PageContent } from "@/lib/content";
import type { SiteConfig } from "@/lib/site-config";

type PlanItem = { title: string; body: string };
type CompareRow = { cells: string[] };
type CompareTable = {
  caption?: string;
  columns?: string[];
  rows?: CompareRow[];
};

type PricingSection = {
  id: string;
  title: string;
  body?: string;
  items?: PlanItem[];
  table?: CompareTable;
};

export default function PricingPage({
  content,
  config,
}: {
  content: PageContent;
  config: SiteConfig;
}) {
  const sections = (content.sections ?? []) as PricingSection[];
  const faq = (content.faq ?? []) as { question?: string; answer?: string }[];
  const ctas = content.ctas ?? [];
  const plans = sections.find((section) => section.id === "plans");
  const compare = sections.find((section) => section.id === "compare");
  const closing = sections.find((section) => section.id === "closing");
  const rest = sections.filter(
    (section) => section.id !== "plans" && section.id !== "compare" && section.id !== "closing",
  );
  const freeCta = ctas.find((cta) => cta.href === "/" && !cta.action) ?? ctas[0];
  // The pricing contract's tiers, one period each; the order matters (Pro is matched before Studio).
  const tiers: { match: RegExp; monthly: string; annual: string }[] = [
    { match: /pro/i, monthly: "pro", annual: "pro-annual" },
    { match: /studio/i, monthly: "studio", annual: "studio-annual" },
  ];
  const tiersFor = (title: string) => tiers.find((tier) => tier.match.test(title));

  return (
    <>
      <SiteHeader config={config} currentPath="/pricing/" />
      <main id="main" className="ss-page">
        <header className="ss-doc-head container">
          <h1>{content.h1}</h1>
          {content.heroText ? <p className="ss-lede">{inline(content.heroText)}</p> : null}
          {freeCta ? (
            <p className="ss-doc-cta">
              <a
                className={freeCta.primary ? "ss-primary" : "ss-secondary"}
                href={freeCta.href}
              >
                {freeCta.label}
              </a>
            </p>
          ) : null}
        </header>

        {plans ? (
          <Section id={plans.id} title={plans.title}>
            {plans.body ? <p>{inline(plans.body)}</p> : null}
            {plans.items?.length ? (
              <div className="ss-plans">
                {plans.items.map((item, index) => (
                  <article
                    className={index === 0 ? "ss-plan ss-plan-featured" : "ss-plan"}
                    key={item.title}
                  >
                    <h3 className="ss-plan-name">{item.title}</h3>
                    <p>{inline(item.body)}</p>
                    <p className="ss-plan-action">
                      {index === 0 ? (
                        freeCta ? (
                          <a
                            className={freeCta.primary ? "ss-primary" : "ss-secondary"}
                            href={freeCta.href}
                          >
                            {freeCta.label}
                          </a>
                        ) : null
                      ) : tiersFor(item.title) ? (
                        <>
                          <a
                            className="ss-primary"
                            href={`/api/pay/checkout?plan=${tiersFor(item.title)!.monthly}`}
                            data-shipsite-checkout
                            data-product={tiersFor(item.title)!.monthly}
                          >
                            Get monthly
                          </a>{" "}
                          <a
                            className="ss-secondary"
                            href={`/api/pay/checkout?plan=${tiersFor(item.title)!.annual}`}
                            data-shipsite-checkout
                            data-product={tiersFor(item.title)!.annual}
                          >
                            Get annual
                          </a>
                        </>
                      ) : null}
                    </p>
                  </article>
                ))}
              </div>
            ) : null}
            <p className="ss-plan-portal">
              <a href="/api/pay/portal/" data-shipsite-billing-portal>
                Manage or cancel your plan
              </a>{" "}
              — sign in with the account you bought it with.
            </p>
          </Section>
        ) : null}

        {compare?.table ? (
          <Section id={compare.id} title={compare.title}>
            {compare.body ? <p>{inline(compare.body)}</p> : null}
            <div className="ss-scroll">
              <table>
                {compare.table.caption ? <caption>{compare.table.caption}</caption> : null}
                {compare.table.columns?.length ? (
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="sr-only">Plan difference</span>
                      </th>
                      {compare.table.columns.map((column) => (
                        <th key={column} scope="col">
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                ) : null}
                {compare.table.rows?.length ? (
                  <tbody>
                    {compare.table.rows.map((row) => (
                      <tr key={row.cells[0]}>
                        {row.cells.map((cell, cellIndex) =>
                          cellIndex === 0 ? (
                            <th key={cell} scope="row">
                              {cell}
                            </th>
                          ) : (
                            <td key={`${cell}-${cellIndex}`}>{cell}</td>
                          ),
                        )}
                      </tr>
                    ))}
                  </tbody>
                ) : null}
              </table>
            </div>
          </Section>
        ) : null}

        {rest.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            {section.body ? <p>{inline(section.body)}</p> : null}
          </Section>
        ))}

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
            freeCta ? (
              <a
                className={freeCta.primary ? "ss-primary" : "ss-secondary"}
                href={freeCta.href}
              >
                {freeCta.label}
              </a>
            ) : undefined
          }
        />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
