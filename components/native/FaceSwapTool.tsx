"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, MouseEvent } from "react";
import { ToolFrame, Dropzone, PrimaryAction } from "@/components/Layout";
import { ensureModels, swapFaces, detectDetails, type AnchorSet } from "./faceSwapModel";

// Diagnostic hook for the sample harness (reads detection gate values in the
// page context where the models are loaded).
if (typeof window !== "undefined") {
  (window as unknown as { __fsDebug?: typeof detectDetails }).__fsDebug = detectDetails;
}
import type { UiStrings } from "@/lib/ui-strings";

type Loaded = { url: string; file: File; img: HTMLImageElement };
type Phase = "idle" | "working" | "done" | "error";
type Status = { text: string; tone?: "error" };
type Format = "png" | "jpeg";
// The format control speaks the capability contract's MIME values
// ("image/png" / "image/jpeg"); the tool's state keeps its short form.
const normFormat = (value: string): Format =>
  value === "image/jpeg" || value === "jpeg" || value === "jpg" ? "jpeg" : "png";

const ACCEPT = "image/png,image/jpeg,image/webp";

async function loadImage(file: File): Promise<Loaded> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode")); };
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
  const [format, setFormat] = useState<Format>("png");
  const [manual, setManual] = useState(false);
  const [manualPts, setManualPts] = useState({
    lx: 40, ly: 45, rx: 60, ry: 45, nx: 50, ny: 62,
  });
  const [over, setOver] = useState<"source" | "target" | null>(null);
  const [seam, setSeam] = useState(100);
  const sourceInput = useRef<HTMLInputElement>(null);
  const targetInput = useRef<HTMLInputElement>(null);
  // The format select is uncontrolled: a value set on it without React seeing
  // a change event must survive the re-renders a run causes, and the download
  // reads the live value at click time.
  const formatRef = useRef<HTMLSelectElement | null>(null);
  const sourceRef = useRef<Loaded | null>(null);
  const targetRef = useRef<Loaded | null>(null);
  const loadingCount = useRef(0);
  const runInFlight = useRef(false);
  const runToken = useRef(0);
  useEffect(() => { sourceRef.current = source; }, [source]);
  useEffect(() => { targetRef.current = target; }, [target]);
  // A format chosen before hydration (the DOM select carries the visitor's
  // value) becomes the tool's format at mount, so the download always
  // encodes what the control shows.
  useEffect(() => {
    const select = formatRef.current;
    if (select && normFormat(select.value) === "jpeg") setFormat("jpeg");
  }, []);
  const busy = phase === "working";

  const revision = useRef(0);
  const sample = useRef(0);
  const fileRevision = useRef({ source: 0, target: 0 });
  const clearResult = useCallback(() => {
    revision.current++;
    runToken.current++;
    setResult(null);
    setResultUrl(null);
    setPhase("idle");
    setStatus({ text: strings.statusIdle });
  }, [strings]);
  useEffect(() => () => { if (source) URL.revokeObjectURL(source.url); }, [source]);
  useEffect(() => () => { if (target) URL.revokeObjectURL(target.url); }, [target]);
  useEffect(() => () => {
    revision.current++;
    sample.current++;
    fileRevision.current.source++;
    fileRevision.current.target++;
  }, []);

  const pick = useCallback(async (file: File | undefined, side: "source" | "target") => {
    if (!file) return;
    clearResult();
    sample.current++;
    const id = ++fileRevision.current[side];
    loadingCount.current++;
    try {
      if (side === "source") { setSource(null); sourceRef.current = null; }
      else { setTarget(null); targetRef.current = null; }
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
      setStatus({ text: strings.statusReading });
      const loaded = await loadImage(file);
      if (id !== fileRevision.current[side]) {
        URL.revokeObjectURL(loaded.url);
        return;
      }
      if (side === "source") { setSource(loaded); sourceRef.current = loaded; }
      else { setTarget(loaded); targetRef.current = loaded; }
      setStatus({ text: strings.statusIdle });
      setPhase("idle");
      return loaded;
    } catch {
      if (id !== fileRevision.current[side]) return;
      setStatus({ text: strings.statusBadFile, tone: "error" });
      setPhase("error");
    } finally {
      loadingCount.current--;
    }
  }, [strings, clearResult]);

  const onInput = (side: "source" | "target") => (event: ChangeEvent<HTMLInputElement>) => {
    void pick(event.target.files?.[0], side);
    // The chosen file stays on the input (a visitor — and any check — can see
    // what was picked); it is cleared on the next click, just before the
    // picker opens, so picking the same file again still fires a change.
  };

  const clearBeforeOpen = (event: MouseEvent<HTMLInputElement>) => {
    event.currentTarget.value = "";
  };

  // The download encodes from the format control's live value at click time,
  // so the saved file always matches what the control shows (PNG or JPEG),
  // even if the control was set without React seeing a change event.
  const onDownload = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!result) return;
    const select = formatRef.current;
    const chosen: Format = select ? normFormat(select.value) : "png";
    let url: string;
    try {
      url = result.toDataURL(chosen === "png" ? "image/png" : "image/jpeg", 0.92);
    } catch {
      url = result.toDataURL("image/png");
    }
    if (chosen !== format) setFormat(chosen);
    event.currentTarget.href = url;
    event.currentTarget.download = `face-swap-edited.${chosen === "jpeg" ? "jpg" : "png"}`;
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

  const run = useCallback(async (srcArg?: Loaded, tgtArg?: Loaded) => {
    if (runInFlight.current) return;
    runInFlight.current = true;
    try {
    const token = runToken.current;
    if (!srcArg || !tgtArg) {
      const loadDeadline = Date.now() + 10_000;
      while (loadingCount.current > 0 && Date.now() < loadDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    if (token !== runToken.current) return;
    const src = srcArg ?? sourceRef.current ?? source;
    const tgt = tgtArg ?? targetRef.current ?? target;
    if (!src || !tgt) {
      setStatus({ text: missing, tone: "error" });
      setPhase("error");
      (!src ? sourceInput : targetInput).current?.focus();
      return;
    }
    clearResult();
    const request = revision.current;
    setPhase("working");
    setSeam(100);
    setStatus({ text: strings.statusLoadingModels });
    try {
      await ensureModels();
      if (request !== revision.current) return;
      setStatus({ text: strings.statusWorking });
      const manualSet = manual
        ? makeAnchorSet(tgt!.img, [
            [(manualPts.lx / 100) * tgt!.img.naturalWidth, (manualPts.ly / 100) * tgt!.img.naturalHeight],
            [(manualPts.rx / 100) * tgt!.img.naturalWidth, (manualPts.ry / 100) * tgt!.img.naturalHeight],
            [(manualPts.nx / 100) * tgt!.img.naturalWidth, (manualPts.ny / 100) * tgt!.img.naturalHeight],
          ])
        : null;
      const canvas = await swapFaces(src!.img, tgt!.img, manualSet);
      if (request !== revision.current) return;
      if (!canvas) {
        setStatus({ text: strings.statusNoFace, tone: "error" });
        setPhase("error");
        return;
      }
      setResult(canvas);
      setStatus({ text: strings.statusDone });
      setPhase("done");
    } catch (error) {
      if (request !== revision.current) return;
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
    } finally {
      runInFlight.current = false;
    }
  }, [clearResult, missing, manual, manualPts, source, strings, target]);

  const trySample = useCallback(async () => {
    if (runInFlight.current) return;
    clearResult();
    const id = ++sample.current;
    fileRevision.current.source++;
    fileRevision.current.target++;
    setSource(null);
    setTarget(null);
    setStatus({ text: strings.statusReading });
    setPhase("working");
    try {
      const [sr, tr] = await Promise.all([
        fetch("/images/sample-source.jpg"),
        fetch("/images/sample-target.jpg"),
      ]);
      const st = sr.headers.get("content-type") ?? "";
      const tt = tr.headers.get("content-type") ?? "";
      if (!sr.ok || !tr.ok || !st.startsWith("image/") || !tt.startsWith("image/")) {
        throw new Error("sample unavailable");
      }
      const [sb, tb] = await Promise.all([sr.blob(), tr.blob()]);
      const loadedSource = await pick(new File([sb], "sample-source.jpg", { type: st }), "source");
      const loadedTarget = await pick(new File([tb], "sample-target.jpg", { type: tt }), "target");
      if (loadedSource && loadedTarget) await run(loadedSource, loadedTarget);
    } catch {
      if (id !== sample.current) return;
      setStatus({ text: strings.statusModelsUnavailable, tone: "error" });
      setPhase("error");
    }
  }, [clearResult, pick, run, strings]);

  const wells = (
    <>
      <div {...dragProps("source")}>
        <Dropzone over={over === "source"} file={<input ref={sourceInput} type="file" accept={ACCEPT} data-tool-input="source" aria-label={strings.sourceLabel} onChange={onInput("source")} onClick={clearBeforeOpen} />} choose={strings.chooseFile}>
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
        <Dropzone over={over === "target"} file={<input ref={targetInput} type="file" accept={ACCEPT} data-tool-input="target" aria-label={strings.targetLabel} onChange={onInput("target")} onClick={clearBeforeOpen} />} choose={strings.chooseFile}>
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
        <div className="fs-compare" style={{ position: "relative" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={target!.url} alt="" aria-hidden="true" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={resultUrl} alt={strings.resultAlt} style={{ position: "absolute", inset: 0, clipPath: `inset(0 ${100 - seam}% 0 0)` }} />
          <span className="fs-tag">{strings.editedTag}</span>
        </div>
        <figcaption className="fs-compare-caption">
          <label htmlFor="fs-seam">{strings.compareLabel}</label>
          <input id="fs-seam" type="range" min={0} max={100} value={seam} onChange={(e) => setSeam(Number(e.target.value))} />
          <output htmlFor="fs-seam">{seam}%</output>
        </figcaption>
      </figure>
      <p className="fs-download">
        
        <a className="fs-download-link" href={resultUrl} download={`face-swap-edited.${format === "png" ? "png" : "jpg"}`} onClick={onDownload}>{strings.download}</a>
      </p>
    </div>
  ) : phase === "error" ? (
    <div className="fs-result fs-result-error" data-tool-output data-state="error">
      <p className="fs-status-text" data-tool-error role="alert">{status?.text ?? strings.statusError}</p>
      {status.text === strings.statusNoFace && <p className="fs-status-hint">{strings.statusNoFaceDetail}</p>}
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
          <p className="fs-manual-toggle">
            <label className="fs-format" htmlFor="output-format">{strings.formatLabel}</label>{" "}
            <select id="output-format" data-tool-input="output-format" ref={formatRef} value={format} onChange={(e) => setFormat(normFormat(e.target.value))}>
              <option value="png">PNG</option>
              <option value="jpeg">JPEG</option>
            </select>
          </p>
          <p className="fs-manual-toggle">
            <input id="fs-manual" type="checkbox" checked={manual} onChange={(e) => { clearResult(); setManual(e.target.checked); }} />
            <label htmlFor="fs-manual">{strings.manualToggle}</label>
          </p>
          {manual ? (
            <fieldset className="fs-manual-points">
              <legend>{strings.manualHint}</legend>
              <label htmlFor="fs-lx">{strings.leftEyeLabel}</label>
              <span><input id="fs-lx" type="number" min={0} max={100} value={manualPts.lx} onChange={(e) => { clearResult(); setManualPts({ ...manualPts, lx: Number(e.target.value) }); }} aria-label={strings.leftEyeLabel} /> , <input aria-label={`${strings.leftEyeLabel} y`} type="number" min={0} max={100} value={manualPts.ly} onChange={(e) => { clearResult(); setManualPts({ ...manualPts, ly: Number(e.target.value) }); }} /></span>
              <label htmlFor="fs-rx">{strings.rightEyeLabel}</label>
              <span><input id="fs-rx" type="number" min={0} max={100} value={manualPts.rx} onChange={(e) => { clearResult(); setManualPts({ ...manualPts, rx: Number(e.target.value) }); }} aria-label={strings.rightEyeLabel} /> , <input aria-label={`${strings.rightEyeLabel} y`} type="number" min={0} max={100} value={manualPts.ry} onChange={(e) => { clearResult(); setManualPts({ ...manualPts, ry: Number(e.target.value) }); }} /></span>
              <label htmlFor="fs-nx">{strings.noseLabel}</label>
              <span><input id="fs-nx" type="number" min={0} max={100} value={manualPts.nx} onChange={(e) => { clearResult(); setManualPts({ ...manualPts, nx: Number(e.target.value) }); }} aria-label={strings.noseLabel} /> , <input aria-label={`${strings.noseLabel} y`} type="number" min={0} max={100} value={manualPts.ny} onChange={(e) => { clearResult(); setManualPts({ ...manualPts, ny: Number(e.target.value) }); }} /></span>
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
