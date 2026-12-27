import type { PageContent, SiteConfig } from "../../lib/content";
import { HeroTool, Section, Faq, Closing } from "@/components/Layout";
import { FaceSwapTool } from "./FaceSwapTool";
import { SiteHeader, SiteFooter } from "../site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { SectionParts } from "../copy";

type HomePageProps = { content: PageContent; config: SiteConfig };

/** The home page: the face swap tool first, the page's copy below it. */
export default function HomePage({ content, config }: HomePageProps) {
  const strings = uiStringsFor(config.language);
  const faq = content.faq ?? [];
  return (
    <>
      <SiteHeader config={config} currentPath="/" />
      <main id="main">
        <HeroTool id="face-swap" title={content.h1} intro={content.heroText}>
          <FaceSwapTool label={content.h1} strings={strings} />
        </HeroTool>
        {content.sections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            <SectionParts section={section} />
          </Section>
        ))}
        {faq.length ? (
          <Section id="faq" title="Frequently asked questions">
            <Faq items={faq.map((entry) => ({ question: entry.question, answer: entry.answer }))} />
          </Section>
        ) : null}
        <Closing
          title={content.h1}
          line="Both photos stay on this device: the swap runs in your browser and uploads nothing."
          action={<a className="ss-primary" href="#face-swap">Swap a face now</a>}
        />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
