// The /face-swap-ai guide: explains how AI face swapping works, how to check
// a result for the seams a swap can leave, and the consent rules that decide
// whose face may be swapped. The on-page tool (FaceSwapTool) runs the whole
// swap on the visitor's own device, so the guide can be tried in place.
import { FaceSwapTool } from "./FaceSwapTool";
import type { PageProps } from "./registry";
import type { UiStrings } from "@/lib/ui-strings";

type MarkdownLink = { label: string; href: string };

/** Render the inline [label](/href/) links the approved copy embeds in prose. */
function Prose({ text }: { text: string }) {
  const parts: Array<string | MarkdownLink> = [];
  const pattern = /\[([^\]]+)\]\(([^)]+)\)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    parts.push({ label: match[1], href: match[2] });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return (
    <>
      {parts.map((part, index) =>
        typeof part === "string" ? (
          <span key={index}>{part}</span>
        ) : (
          <a key={index} href={part.href}>{part.label}</a>
        ),
      )}
    </>
  );
}

export default function FaceSwapGuidePage({ content }: PageProps) {
  const sections = content.sections ?? [];
  const section = (id: string) => sections.find((s) => s.id === id);
  const how = section("how-it-works");
  const verify = section("verify");
  const ethics = section("ethics");
  const tryIt = section("try-it");
  return (
    <div className="ss-page">
      <header className="ss-hero">
        <div className="container">
          <h1>{content.h1}</h1>
          <p className="ss-hero-intro">{content.heroText}</p>
          <p className="fs-row" style={{ justifyContent: "center" }}>
            {(content.ctas ?? []).map((cta) => (
              <a key={cta.href} className={cta.primary ? "ss-primary" : "ss-secondary"} href={cta.href}>
                {cta.label}
              </a>
            ))}
          </p>
        </div>
      </header>

      {how ? (
        <section className="ss-section" id={how.id}>
          <div className="container">
            <h2>{how.title}</h2>
            <div className="prose">
              <p><Prose text={how.body ?? ""} /></p>
            </div>
            <ul className="ss-points">
              {(how.steps ?? []).map((step) => (
                <li key={step.title}>
                  <strong>{step.title}</strong>
                  <span>{step.body}</span>
                </li>
              ))}
              {(how.items ?? []).map((item) => (
                <li key={item.title}>
                  <strong>{item.title}</strong>
                  <span><Prose text={item.body ?? ""} /></span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {verify ? (
        <section className="ss-section ss-section--alt" id={verify.id}>
          <div className="container">
            <h2>{verify.title}</h2>
            <div className="prose">
              <p><Prose text={verify.body ?? ""} /></p>
            </div>
            <ul className="ss-points">
              {(verify.items ?? []).map((item) => (
                <li key={item.title}>
                  <strong>{item.title}</strong>
                  <span><Prose text={item.body ?? ""} /></span>
                </li>
              ))}
            </ul>
            {verify.table ? (
              <div className="ss-table-wrap">
                <table>
                  <caption>{verify.table.caption}</caption>
                  <thead>
                    <tr>
                      {(verify.table.columns ?? []).map((column) => (
                        <th key={column} scope="col">{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(verify.table.rows ?? []).map((row, index) => (
                      <tr key={index}>
                        {(row.cells ?? []).map((cell, cellIndex) => (
                          <td key={cellIndex} data-role={cellIndex === 0 ? "identity" : undefined}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {ethics ? (
        <section className="ss-section" id={ethics.id}>
          <div className="container">
            <h2>{ethics.title}</h2>
            <div className="prose">
              <p><Prose text={ethics.body ?? ""} /></p>
            </div>
            <ul className="ss-points">
              {(ethics.items ?? []).map((item) => (
                <li key={item.title}>
                  <strong>{item.title}</strong>
                  <span><Prose text={item.body ?? ""} /></span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {/* The guide's own two-photo local face swap: the photos stay on the
          device, exactly as the how-it-works and ethics sections describe. */}
      <section className="ss-section ss-section--alt" id="try-the-tool">
        <div className="container">
          <FaceSwapTool
            label="Photo face swap"
            strings={{
              statusIdle: "Pick two photos to start.",
              statusReading: "Reading your photos…",
              statusLoadingModels: "Loading the face model on your device…",
              statusWorking: "Swapping the faces…",
              statusDone: "Done. Compare the result and download it below.",
              statusError: "Something went wrong. Try two different photos.",
              statusBadFile: "That file is not a supported photo (PNG, JPEG or WebP, up to 10 MB).",
              statusNoFace: "No clear face was found in one of the photos.",
              statusNoFaceDetail: "Use a portrait with one clearly visible face.",
              statusModelsUnavailable: "The face model could not be loaded. Check your connection and try again.",
              needSource: "Add the source photo (the face to use).",
              needTarget: "Add the target photo (the face to replace).",
              sourceLabel: "Source photo: the face to use",
              targetLabel: "Target photo: the face to replace",
              sourceTitle: "Source photo",
              sourceHint: "The face you want to swap in",
              targetTitle: "Target photo",
              targetHint: "The picture that keeps its scene",
              chooseFile: "Choose file",
              dropOr: "or drop a photo here",
              sourcePreviewAlt: "Chosen source photo",
              targetPreviewAlt: "Chosen target photo",
              resultAlt: "Face swap result: the target picture with the source face blended in",
              editedTag: "Edited image",
              compareLabel: "Compare",
              download: "Download",
              manualToggle: "Set the face points manually",
              manualHint: "Point positions in percent of the target photo",
              leftEyeLabel: "Left eye",
              rightEyeLabel: "Right eye",
              noseLabel: "Nose tip",
              moreOptions: "More options",
              formatLabel: "Format",
              primaryWorking: "Swapping…",
              primaryNotReady: "Swap faces",
              primaryReady: "Swap faces",
              trySample: "Try a sample pair",
            } as unknown as UiStrings}
          />
          {tryIt ? (
            <div className="prose" style={{ marginTop: 18 }}>
              <p><Prose text={tryIt.body ?? ""} /></p>
            </div>
          ) : null}
        </div>
      </section>

      {content.faq?.length ? (
        <section className="ss-section" id="faq">
          <div className="container">
            <h2>Frequently asked questions</h2>
            {content.faq.map((entry) => (
              <div key={entry.question} className="ss-faq-item">
                <h3>{entry.question}</h3>
                <p>{entry.answer}</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="ss-section">
        <div className="container">
          <div className="ss-closing">
            <h2>Swap a face on your own device</h2>
            <p>Pick two photos, press Swap faces, and nothing ever leaves your browser. Ask before you swap someone else&apos;s face — the consent rules take a minute to read.</p>
            <p className="fs-row" style={{ justifyContent: "center" }}>
              <a className="ss-primary" href="/">Try the face swap tool</a>
              <a className="ss-secondary" href="/consent/">Read the consent rules</a>
              <a className="ss-secondary" href="/privacy/">Privacy policy</a>
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
