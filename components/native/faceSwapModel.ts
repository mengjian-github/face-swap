// The face engine: face-api.js's Tiny Face Detector + 68-point landmarks, with
// the weights the site's loader serves from /models/faceapi (CDN fallback).
// Models are downloaded lazily, once, on the first swap (the first paint of the
// page carries nothing), so `ensureModels()` is safe to call from any handler.
import { TinyFaceDetectorOptions, nets } from "face-api.js";
import { ensureModels } from "@/lib/faceapi-load";
export { ensureModels };

export type AnchorSet = {
  /** The two inner eye centres and the nose tip, in pixel space. */
  points: Array<[number, number]>;
  /** The face box, for the feather mask. */
  box: { x: number; y: number; width: number; height: number };
  /** The 68 landmarks, kept for the jaw mask. */
  full: Array<[number, number]>;
};

async function findFace(canvas: HTMLCanvasElement): Promise<AnchorSet | null> {
  await ensureModels();
  // A stricter pass first; a looser, smaller pass picks up portraits the strict
  // one misses. Only a miss on BOTH counts as "no face".
  for (const options of [
    new TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.4 }),
    new TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.3 }),
  ]) {
    const detections = await nets.tinyFaceDetector.detect(canvas, options);
    if (!detections.length) continue;
    const detection = detections[0];
    const detected = await nets.faceLandmark68Net.detectLandmarks(canvas, options);
    const landmarksList = Array.isArray(detected) ? detected[0] : detected;
    if (!landmarksList) continue;
  const eye = (positions: Array<{ x: number; y: number }>) => {
    let x = 0;
    let y = 0;
    positions.forEach((p) => {
      x += p.x;
      y += p.y;
    });
    return [x / positions.length, y / positions.length] as [number, number];
  };
  const leftEye = eye(landmarksList.getLeftEye() as any);
  const rightEye = eye(landmarksList.getRightEye() as any);
  // getNose() returns Point objects ({x, y}), not tuples — read the fields.
  const nosePoint = landmarksList.getNose()[3];
  const nose: [number, number] = [nosePoint.x, nosePoint.y];
  const box = detection.box;
  const full: Array<[number, number]> = landmarksList.positions.map((p: { x: number; y: number }) => [p.x, p.y]);
  return {
    points: [leftEye, rightEye, nose],
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    full,
  };
  }
  return null;
}

/**
 * Warp the source face onto the target photo: a 3-point similarity transform
 * (both eyes plus the nose) fitted on the target, then the source pixels are
 * laid into the target through a feathered jaw mask and colour-matched.
 * Returns null when either photo yields no face.
 */
export async function swapFaces(
  source: HTMLImageElement,
  target: HTMLImageElement,
  /** Manual mode: anchors the visitor set on the target, bypassing detection there. */
  manualTarget?: AnchorSet | null
): Promise<HTMLCanvasElement | null> {
  const size = (image: HTMLImageElement) => {
    const canvas = document.createElement("canvas");
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas;
  };
  const sourceCanvas = size(source);
  const targetCanvas = size(target);
  const [from, onto] = await Promise.all([
    findFace(sourceCanvas),
    // Manual mode: the visitor's own anchors replace detection on the target.
    manualTarget ?? findFace(targetCanvas),
  ]);
  if (!from || !onto) {
    console.info("[face-swap] no anchors found", {
      sourceDetected: !!from,
      targetDetected: !!onto,
      sourceSize: [sourceCanvas.width, sourceCanvas.height],
      targetSize: [targetCanvas.width, targetCanvas.height],
    });
    return null;
  }

  const warp = document.createElement("canvas");
  warp.width = targetCanvas.width;
  warp.height = targetCanvas.height;
  const warpCtx = warp.getContext("2d")!;
  // Similarity fit on the three anchors: least-squares scale + rotation + offset.
  const [s0, s1, s2] = from.points;
  const [t0, t1, t2] = onto.points;
  const scx = (s0[0] + s1[0] + s2[0]) / 3;
  const scy = (s0[1] + s1[1] + s2[1]) / 3;
  const tcx = (t0[0] + t1[0] + t2[0]) / 3;
  const tcy = (t0[1] + t1[1] + t2[1]) / 3;
  const sr = [[s0[0] - scx, s0[1] - scy], [s1[0] - scx, s1[1] - scy], [s2[0] - scx, s2[1] - scy]];
  const tr = [[t0[0] - tcx, t0[1] - tcy], [t1[0] - tcx, t1[1] - tcy], [t2[0] - tcx, t2[1] - tcy]];
  const dot = (a: number[][], b: number[][]) =>
    a.reduce((sum, point, index) => sum + point[0] * b[index][0] + point[1] * b[index][1], 0);
  const lenSq = (a: number[][]) => dot(a, a);
  const scale = Math.sqrt(lenSq(tr) / Math.max(lenSq(sr), 1e-6));
  // Least-squares similarity rotation from the centered anchor vectors:
  // angle = atan2(Σ(sx·ty − sy·tx), Σ(sx·tx + sy·ty)).
  const angle =
    Math.atan2(
      sr.reduce((sum, [sx, sy], i) => sum + sx * tr[i][1] - sy * tr[i][0], 0),
      dot(sr, tr)
    );
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;

  warpCtx.setTransform(cos, sin, -sin, cos, tcx, tcy);
  warpCtx.translate(-scx, -scy);
  warpCtx.drawImage(sourceCanvas, 0, 0);
  warpCtx.setTransform(1, 0, 0, 1, 0, 0);

  // Feathered mask: the jaw polygon of the target, grown outward and blurred.
  // Without the full landmark set (manual frames) a box around the anchors stands in.
  const mask = document.createElement("canvas");
  mask.width = targetCanvas.width;
  mask.height = targetCanvas.height;
  const maskCtx = mask.getContext("2d")!;
  maskCtx.filter = "blur(" + Math.max(6, Math.round(onto.box.width * 0.14)) + "px)";
  maskCtx.fillStyle = "#fff";
  if (onto.full.length >= 17) {
    const jaw = onto.full.slice(1, 17);
    const jawPoints = [...jaw, [jaw[jaw.length - 1][0], jaw[jaw.length - 1][1] + 4]];
    maskCtx.beginPath();
    maskCtx.moveTo(jawPoints[0][0], jawPoints[0][1]);
    jawPoints.slice(1).forEach(([x, y]) => maskCtx.lineTo(x, y));
    maskCtx.closePath();
    maskCtx.fill();
  } else {
    const half = onto.box.width / 2;
    maskCtx.beginPath();
    maskCtx.ellipse(
      onto.box.x + half,
      onto.box.y + onto.box.height / 2,
      half,
      onto.box.height / 2.4,
      0,
      0,
      Math.PI * 2
    );
    maskCtx.fill();
  }
  maskCtx.filter = "none";

  // Colour match: shift the warp's mean toward the region under the mask.
  const sample = document.createElement("canvas");
  sample.width = 64;
  sample.height = 64;
  const sampleCtx = sample.getContext("2d")!;
  sampleCtx.drawImage(targetCanvas, onto.box.x, onto.box.y, onto.box.width, onto.box.height, 0, 0, 64, 64);
  const targetMean = meanColour(sampleCtx.getImageData(0, 0, 64, 64));
  const sourceMean = meanColour(warpCtx.getImageData(0, 0, warp.width, warp.height));
  const shift = document.createElement("canvas");
  shift.width = warp.width;
  shift.height = warp.height;
  const shiftCtx = shift.getContext("2d")!;
  shiftCtx.drawImage(warp, 0, 0);
  const shiftData = shiftCtx.getImageData(0, 0, shift.width, shift.height);
  const delta = targetMean.map((value, index) => value - sourceMean[index]);
  for (let i = 0; i < shiftData.data.length; i += 4) {
    shiftData.data[i] = clamp(shiftData.data[i] + delta[0]);
    shiftData.data[i + 1] = clamp(shiftData.data[i + 1] + delta[1]);
    shiftData.data[i + 2] = clamp(shiftData.data[i + 2] + delta[2]);
  }
  shiftCtx.putImageData(shiftData, 0, 0);

  // Blend the colour-shifted face through the feathered mask on an offscreen
  // layer, then lay that masked layer over the target — never the raw mask.
  const layer = document.createElement("canvas");
  layer.width = targetCanvas.width;
  layer.height = targetCanvas.height;
  const layerCtx = layer.getContext("2d")!;
  layerCtx.drawImage(shift, 0, 0);
  layerCtx.globalCompositeOperation = "destination-in";
  layerCtx.drawImage(mask, 0, 0);
  layerCtx.globalCompositeOperation = "source-over";

  const out = document.createElement("canvas");
  out.width = targetCanvas.width;
  out.height = targetCanvas.height;
  const outCtx = out.getContext("2d")!;
  outCtx.drawImage(targetCanvas, 0, 0);
  outCtx.drawImage(layer, 0, 0);
  return out;
}

function meanColour(data: ImageData): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < data.data.length; i += 4) {
    if (data.data[i + 3] < 128) continue;
    r += data.data[i];
    g += data.data[i + 1];
    b += data.data[i + 2];
    n++;
  }
  return [r / Math.max(n, 1), g / Math.max(n, 1), b / Math.max(n, 1)];
}

function clamp(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)));
}
