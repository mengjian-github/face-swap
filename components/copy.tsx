// The pages' shared copy renderer: approved copy in, the plan's markup out.
// Every page renders its sections through this file so the words are rendered
// in exactly one way (inline markdown links live, tables styled, figures
// credited) and nothing drifts page by page.
import { Cards, inline } from "@/components/Layout";
import type { PageImage, PageSection, PageTable } from "@/lib/content";

/** A paragraph of approved copy, links rendered as anchors, split on blank lines. */
export function Copy({ text }: { text?: string }) {
  if (!text) return null;
  const paragraphs = text.split(/\n{2,}/).filter((paragraph) => paragraph.trim().length);
  return (
    <>
      {paragraphs.map((paragraph, index) => (
        <p key={index}>{inline(paragraph)}</p>
      ))}
    </>
  );
}

/** A figure from the content plane: the picture, its caption and its credit. */
export function Figure({ image }: { image?: PageImage }) {
  if (!image) return null;
  return (
    <figure className="fs-figure">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image.src} alt={image.alt} loading="lazy" />
      {image.caption ? <figcaption>{inline(image.caption)}</figcaption> : null}
      {image.credit ? (
        <figcaption className="fs-credit">
          {image.sourceUrl ? <a href={image.sourceUrl}>{image.credit}</a> : image.credit}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** The one way a data table renders on this site: styled, scrollable on phones. */
export function CopyTable({ table }: { table?: PageTable }) {
  if (!table) return null;
  return (
    <div className="ss-scroll fs-table-wrap">
      <table className="fs-table">
        {table.caption ? <caption>{inline(table.caption)}</caption> : null}
        <thead>
          <tr>
            {table.columns.map((column, index) => (
              <th key={index} scope="col">{inline(column)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={index}>
              {row.cells.map((cell, cellIndex) => (
                <td key={cellIndex}>{inline(cell)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A section's body in the plan's order: body, steps, items, picture, table. */
export function SectionParts({ section }: { section: PageSection }) {
  return (
    <>
      <Copy text={section.body} />
      {section.steps?.length ? (
        <ol className="fs-steps">
          {section.steps.map((step, index) => (
            <li key={index}>
              <h3>{step.title}</h3>
              <Copy text={step.body} />
              {step.image ? <Figure image={step.image} /> : null}
            </li>
          ))}
        </ol>
      ) : null}
      {section.items?.length ? (
        <Cards>
          {section.items.map((item, index) => (
            <div key={index} className="fs-card">
              <h3>{item.title}</h3>
              <Copy text={item.body} />
            </div>
          ))}
        </Cards>
      ) : null}
      {section.image ? <Figure image={section.image} /> : null}
      <CopyTable table={section.table} />
    </>
  );
}
