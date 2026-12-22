"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { ToolFrame, Dropzone, PrimaryAction } from "@/components/Layout";
import { ensureModels, swapFaces, type AnchorSet } from "./faceSwapModel";
import type { UiStrings } from "@/lib/ui-strings";

type Loaded = { url: string; file: File; img: HTMLImageElement };
type Phase = "idle" | "working" | "done" | "error";
type Status = { text: string; tone?: "error" };

const ACCEPT = "image/png,image/jpeg,image/webp";

async function loadImage(file: File): Promise<Loaded> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("decode"));
    img.src = url;
  });
  return { url, file, img };
}

function makeAnchorSet(img: HTMLImageElement, pts: Array<[number, number]>): AnchorSet {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const left = Math.min(...xs) - img.naturalWidth * 0.1;
  const top = Math.min(...ys) - img.naturalHeight * 0.22;
  return {
    points: pts,
    box: {
      x: left,
      y: top,
      width: Math.max(...xs) - left + img.naturalWidth * 0.1,
      height: Math.max(...ys) - top + img.naturalHeight * 0.28,
    },
    full: [],
  };
}

/** The photo face swap tool: two drop wells, one swap button, the edited result in the same frame. */
export function FaceSwapTool({ label, strings }: { label: string; strings: UiStrings }) {
  const [source, setSource] = useState<Loaded | null>(null);
  const [target, setTarget] = useState<Loaded | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState<Status>({ text: strings.statusIdle });
  const [result, setResult] = useState<HTMLCanvasElement | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [format, setFormat] = useState<"png" | "jpeg">("png");
  const [manual, setManual] = useState(false);
  const [manualPts, setManualPts] = useState({
    lx: 40, ly: 45, rx: 60, ry: 45, nx: 50, ny: 62,
  });
  const [over, setOver] = useState<"source" | "target" | null>(null);
  const [seam, setSeam] = useState(100);
  const sourceInput = useRef<HTMLInputElement>(null);
  const targetInput = useRef<HTMLInputElement>(null);
  const busy = phase === "working";

  const pick = useCallback(async (file: File | undefined, side: "source" | "target") => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setStatus({ text: strings.statusBadFile, tone: "error" });
      setPhase("error");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setStatus({ text: strings.statusBadFile, tone: "error" });
      setPhase("error");
      return;
    }
    try {
      setStatus({ text: strings.statusReading });
      const loaded = await loadImage(file);
      if (side === "source") setSource(loaded); else setTarget(loaded);
      setStatus({ text: strings.statusIdle });
      setPhase("idle");
    } catch {
      setStatus({ text: strings.statusBadFile, tone: "error" });
      setPhase("error");
    }
  }, [strings]);

  const onInput = (side: "source" | "target") => (event: ChangeEvent<HTMLInputElement>) => {
    void pick(event.target.files?.[0], side);
  };

  const dragProps = (side: "source" | "target") => ({
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(side); },
    onDragLeave: () => setOver(null),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(null);
      void pick(event.dataTransfer.files?.[0], side);
    },
  });

  const trySample = useCallback(async () => {
    setStatus({ text: strings.statusReading });
    try {
      const [s, t] = await Promise.all([
        fetch("/images/sample-source.jpg"),
        fetch("/images/sample-target.jpg"),
      ]);
      // An answer that is not a real image is not a sample: say so instead of
      // handing a broken file to the detector.
      for (const response of [s, t]) {
        const type = response.headers.get("content-type") || "";
        if (!response.ok || !type.startsWith("image/")) throw new Error("sample unavailable");
      }
      const [sb, tb] = await Promise.all([s.blob(), t.blob()]);
      await pick(new File([sb], "sample-source.jpg", { type: "image/jpeg" }), "source");
      await pick(new File([tb], "sample-target.jpg", { type: "image/jpeg" }), "target");
    } catch {
      setStatus({ text: strings.statusBadFile, tone: "error" });
      setPhase("error");
    }
  }, [pick, strings]);

  // Re-encode the result whenever the canvas or the chosen format changes.
  useEffect(() => {
    if (!result) { setResultUrl(null); return; }
    let url: string;
    try {
      url = result.toDataURL(format === "png" ? "image/png" : "image/jpeg", 0.92);
    } catch {
      url = result.toDataURL("image/png");
    }
    setResultUrl(url);
  }, [result, format]);

  const notReady = !source || !target;
  const missing = !source ? strings.needSource : strings.needTarget;

  const run = useCallback(async () => {
    if (notReady) {
      setStatus({ text: missing, tone: "error" });
      (!source ? sourceInput : targetInput).current?.focus();
      return;
    }
    setPhase("working");
    setSeam(100);
    setStatus({ text: strings.statusLoadingModels });
    try {
      await ensureModels();
      setStatus({ text: strings.statusWorking });
      const manualSet = manual
        ? makeAnchorSet(target!.img, [
            [(manualPts.lx / 100) * target!.img.naturalWidth, (manualPts.ly / 100) * target!.img.naturalHeight],
            [(manualPts.rx / 100) * target!.img.naturalWidth, (manualPts.ry / 100) * target!.img.naturalHeight],
            [(manualPts.nx / 100) * target!.img.naturalWidth, (manualPts.ny / 100) * target!.img.naturalHeight],
          ])
        : null;
      const canvas = await swapFaces(source!.img, target!.img, manualSet);
      if (!canvas) {
        setStatus({ text: strings.statusNoFace, tone: "error" });
        setPhase("error");
        return;
      }
      setResult(canvas);
      setStatus({ text: strings.statusDone });
      setPhase("done");
    } catch (error) {
      // A model-load failure is not "no face found": say the models are the
      // problem, so a download hiccup never reads as a verdict on the photo.
      const message = error instanceof Error && error.message === "decode"
        ? strings.statusBadFile
        : error instanceof Error && error.message === "face models unavailable"
          ? strings.statusModelsUnavailable
          : strings.statusError;
      setStatus({ text: message, tone: "error" });
      setPhase("error");
    }
  }, [missing, manual, manualPts, notReady, source, strings, target]);

  const wells = (
    <>
      <div {...dragProps("source")}>
        <Dropzone over={over === "source"} file={<input ref={sourceInput} type="file" accept={ACCEPT} data-tool-input="source" aria-label={strings.sourceLabel} onChange={onInput("source")} />} choose={strings.chooseFile}>
          {source ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={source.url} alt={strings.sourcePreviewAlt} className="fs-well-photo" />
          ) : (
            <>
              <span className="fs-crop" aria-hidden="true"><span className="fs-crop-tick" style={{ top: 0, left: 0 }} /><span className="fs-crop-tick" style={{ top: 0, right: 0 }} /><span className="fs-crop-tick" style={{ bottom: 0, left: 0 }} /><span className="fs-crop-tick" style={{ bottom: 0, right: 0 }} /></span>
              <strong>{strings.sourceTitle}</strong>
              <span>{strings.sourceHint}</span>
              <span className="fs-drop-or">{strings.dropOr}</span>
            </>
          )}
        </Dropzone>
      </div>
      <div {...dragProps("target")}>
        <Dropzone over={over === "target"} file={<input ref={targetInput} type="file" accept={ACCEPT} data-tool-input="target" aria-label={strings.targetLabel} onChange={onInput("target")} />} choose={strings.chooseFile}>
          {target ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={target.url} alt={strings.targetPreviewAlt} className="fs-well-photo" />
          ) : (
            <>
              <span className="fs-crop" aria-hidden="true"><span className="fs-crop-tick" style={{ top: 0, left: 0 }} /><span className="fs-crop-tick" style={{ top: 0, right: 0 }} /><span className="fs-crop-tick" style={{ bottom: 0, left: 0 }} /><span className="fs-crop-tick" style={{ bottom: 0, right: 0 }} /></span>
              <strong>{strings.targetTitle}</strong>
              <span>{strings.targetHint}</span>
              <span className="fs-drop-or">{strings.dropOr}</span>
            </>
          )}
        </Dropzone>
      </div>
    </>
  );

  const resultPart = result && resultUrl ? (
    <div className="fs-result" data-tool-output data-state="done">
      <figure className="fs-media">
        <div className="fs-compare">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={target!.url} alt="" aria-hidden="true" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={resultUrl} alt={strings.resultAlt} style={{ clipPath: `inset(0 ${100 - seam}% 0 0)` }} />
          <span className="fs-tag">{strings.editedTag}</span>
        </div>
        <figcaption className="fs-compare-caption">
          <label htmlFor="fs-seam">{strings.compareLabel}</label>
          <input id="fs-seam" type="range" min={0} max={100} value={seam} onChange={(e) => setSeam(Number(e.target.value))} />
          <output htmlFor="fs-seam">{seam}%</output>
        </figcaption>
      </figure>
      <p className="fs-download">
        <a className="fs-download-link" href={resultUrl} download={`face-swap-edited.${format === "png" ? "png" : "jpg"}`}>{strings.download}</a>
      </p>
    </div>
  ) : phase === "error" ? (
    <div className="fs-result fs-result-error" data-tool-output data-state="error">
      <p className="fs-status-text">{status?.text ?? strings.statusError}</p>
      <p className="fs-status-hint">{strings.statusNoFaceDetail}</p>
    </div>
  ) : null;

  return (
    <div data-capability="photo-face-swap" data-operation="face-swap">
      <ToolFrame
      id="tool"
      label={label}
      input={wells}
      result={resultPart}
      state={busy ? "working" : phase === "done" ? "success" : phase === "error" ? "error" : "idle"}
      error={phase === "error" ? "swap_failed" : undefined}
      options={
        <>
          <p>
            <label htmlFor="output-format">{strings.formatLabel}</label>
            <select id="output-format" value={format} onChange={(e) => setFormat(e.target.value as "png" | "jpeg")}>
              <option value="png">PNG</option>
              <option value="jpeg">JPEG</option>
            </select>
          </p>
          <p className="fs-manual-toggle">
            <input id="fs-manual" type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} />
            <label htmlFor="fs-manual">{strings.manualToggle}</label>
          </p>
          {manual ? (
            <fieldset className="fs-manual-points">
              <legend>{strings.manualHint}</legend>
              <label htmlFor="fs-lx">{strings.leftEyeLabel}</label>
              <span><input id="fs-lx" type="number" min={0} max={100} value={manualPts.lx} onChange={(e) => setManualPts({ ...manualPts, lx: Number(e.target.value) })} aria-label={strings.leftEyeLabel} /> , <input aria-label={`${strings.leftEyeLabel} y`} type="number" min={0} max={100} value={manualPts.ly} onChange={(e) => setManualPts({ ...manualPts, ly: Number(e.target.value) })} /></span>
              <label htmlFor="fs-rx">{strings.rightEyeLabel}</label>
              <span><input id="fs-rx" type="number" min={0} max={100} value={manualPts.rx} onChange={(e) => setManualPts({ ...manualPts, rx: Number(e.target.value) })} aria-label={strings.rightEyeLabel} /> , <input aria-label={`${strings.rightEyeLabel} y`} type="number" min={0} max={100} value={manualPts.ry} onChange={(e) => setManualPts({ ...manualPts, ry: Number(e.target.value) })} /></span>
              <label htmlFor="fs-nx">{strings.noseLabel}</label>
              <span><input id="fs-nx" type="number" min={0} max={100} value={manualPts.nx} onChange={(e) => setManualPts({ ...manualPts, nx: Number(e.target.value) })} aria-label={strings.noseLabel} /> , <input aria-label={`${strings.noseLabel} y`} type="number" min={0} max={100} value={manualPts.ny} onChange={(e) => setManualPts({ ...manualPts, ny: Number(e.target.value) })} /></span>
            </fieldset>
          ) : null}
        </>
      }
      optionsLabel={strings.moreOptions}
    >
      <div className="ss-action fs-run">
        <PrimaryAction
          hint={missing}
          data-jtbd-action="swap-face"
          aria-disabled={notReady ? "true" : undefined}
          aria-busy={busy ? "true" : undefined}
          data-manual-frames={manual ? "" : undefined}
          onClick={() => void run()}
        >
          {busy ? strings.primaryWorking : notReady ? strings.primaryNotReady : strings.primaryReady}
        </PrimaryAction>
        <button type="button" className="ss-link" onClick={() => void trySample()} disabled={busy}>{strings.trySample}</button>
      </div>
      <p className="fs-status" data-tool-status role="status" aria-live="polite" data-tone={status.tone}>{status.text}</p>
    </ToolFrame>
    </div>
  );
}
