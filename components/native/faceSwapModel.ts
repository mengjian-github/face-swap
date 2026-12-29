// The face engine: face-api.js's Tiny Face Detector + 68-point landmarks, with
// the weights the site's loader serves from /models/faceapi on this origin.
// Models are downloaded lazily, once, on the first swap (the first paint of the
// page carries nothing), so `ensureModels()` is safe to call from any handler.
import { TinyFaceDetectorOptions, detectSingleFace } from "face-api.js";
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

/**
 * The nose tip, derived robustly: some bundled face-api builds return fewer
 * nose points than the canonical nine (getNose()[3] then reads undefined),
 * so take the lowest nose point — anatomically the tip — and guard against
 * an empty list.
 */
function noseTip(landmarks: { getNose(): ReadonlyArray<{ x: number; y: number }> }): [number, number] | null {
  const nosePoints = landmarks.getNose();
  if (!nosePoints || nosePoints.length === 0) return null;
  const tip = nosePoints.reduce((a, b) => (b.y > a.y ? b : a));
  return [tip.x, tip.y];
}

/**
 * Mean absolute luminance gradient inside the detection box, normalised per
 * pixel. A real face is full of feature edges (eyes, nostrils, lips); a flat
 * synthetic patch — a solid rectangle on a colour field — is almost uniform,
 * so its gradient stays near zero. Used to reject such patches even when the
 * detector returns a confident box and plausible landmarks.
 */
function textureScore(canvas: HTMLCanvasElement, box: { x: number; y: number; width: number; height: number }): number {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(canvas.width - 1, Math.floor(box.x + box.width));
  const y1 = Math.min(canvas.height - 1, Math.floor(box.y + box.height));
  if (x1 - x0 < 4 || y1 - y0 < 4) return 0;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const { data } = ctx.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  const w = x1 - x0 + 1;
  const lum = (i: number): number => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  let sum = 0;
  let n = 0;
  for (let y = 1; y < y1 - y0; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const gx = Math.abs(lum(i + 4) - lum(i - 4));
      const gy = Math.abs(lum(i + 4 * w) - lum(i - 4 * w));
      sum += (gx + gy) / 2;
      n++;
    }
  }
  return n > 0 ? sum / n : 0;
}

async function findFace(canvas: HTMLCanvasElement): Promise<AnchorSet | null> {
  await ensureModels();
  // Use smaller detector inputs for tightly framed portraits. Larger
  // inputs preserve detail on more distant faces.
  for (const options of [
    new TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.45 }),
    new TinyFaceDetectorOptions({ inputSize: 128, scoreThreshold: 0.6 }),
    new TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.4 }),
    new TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.3 }),
  ]) {
    // Landmark inference uses a cropped face. The task maps the points
    // back into the coordinates of the original photo before alignment.
    const face = await detectSingleFace(canvas, options).withFaceLandmarks();
    if (!face) continue;
    const box = face.detection.box;
    const landmarks = face.unshiftedLandmarks.shiftBy(
      Math.max(0, Math.floor(box.x)), Math.max(0, Math.floor(box.y))
    );
    const eye = (points: ReadonlyArray<{ x: number; y: number }>): [number, number] => [
      points.reduce((sum, p) => sum + p.x, 0) / points.length,
      points.reduce((sum, p) => sum + p.y, 0) / points.length,
    ];
    const nose = noseTip(landmarks);
    if (!nose) continue;
    // A geometry check: real faces place the eyes side by side across the
    // box with the nose below and between them. Blank or abstract patches
    // (a white square on a colour field) get landmarks but not this
    // arrangement, so they read as no face instead of a broken swap.
    const leftEye = eye(landmarks.getLeftEye());
    const rightEye = eye(landmarks.getRightEye());
    const eyeDist = Math.hypot(rightEye[0] - leftEye[0], rightEye[1] - leftEye[1]);
    const noseOffset = [nose[0] - (leftEye[0] + rightEye[0]) / 2, nose[1] - (leftEye[1] + rightEye[1]) / 2];
    const plausible =
      eyeDist >= 0.06 * box.width && eyeDist <= 0.9 * box.width &&
      Math.abs(noseOffset[1]) >= 0.15 * eyeDist && Math.abs(noseOffset[1]) <= 2.5 * eyeDist &&
      Math.abs(noseOffset[0]) <= 1.2 * eyeDist;
    if (!plausible) continue;
    const texture = textureScore(canvas, box);
    if (texture < 0.35) continue;
    return {
      points: [leftEye, rightEye, [nose[0], nose[1]]],
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      full: landmarks.positions.map(p => [p.x, p.y]),
    };
  }
  return null;
}

/** Diagnostic: what each detector pass sees (raw detection + gate values). */
export async function detectDetails(canvas: HTMLCanvasElement): Promise<unknown[]> {
  await ensureModels();
  const out: unknown[] = [];
  for (const options of [
    new TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.05 }),
    new TinyFaceDetectorOptions({ inputSize: 128, scoreThreshold: 0.05 }),
    new TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.05 }),
    new TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.05 }),
  ]) {
    const face = await detectSingleFace(canvas, options).withFaceLandmarks();
    if (!face) { out.push({ inputSize: options.inputSize, detected: false }); continue; }
    const box = face.detection.box;
    const landmarks = face.unshiftedLandmarks.shiftBy(Math.max(0, Math.floor(box.x)), Math.max(0, Math.floor(box.y)));
    const eye = (points: ReadonlyArray<{ x: number; y: number }>): [number, number] => [
      points.reduce((sum, p) => sum + p.x, 0) / points.length,
      points.reduce((sum, p) => sum + p.y, 0) / points.length,
    ];
    const leftEye = eye(landmarks.getLeftEye());
    const rightEye = eye(landmarks.getRightEye());
    const nose = noseTip(landmarks);
    const eyeDist = Math.hypot(rightEye[0] - leftEye[0], rightEye[1] - leftEye[1]);
    const noseOffset = [nose ? nose[0] - (leftEye[0] + rightEye[0]) / 2 : NaN, nose ? nose[1] - (leftEye[1] + rightEye[1]) / 2 : NaN];
    out.push({
      inputSize: options.inputSize,
      score: face.detection.score.toFixed(3),
      box: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) },
      eyeDist: eyeDist.toFixed(1),
      eyeDistOverW: (eyeDist / box.width).toFixed(3),
      noseYoverEye: (noseOffset[1] / eyeDist).toFixed(3),
      noseXoverEye: (noseOffset[0] / eyeDist).toFixed(3),
      imgW: canvas.width, imgH: canvas.height,
      texture: textureScore(canvas, box).toFixed(2),
    });
  }
  return out;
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
  let sourceCanvas = size(source);
  const targetCanvas = size(target);
  const [initial, onto] = await Promise.all([
    findFace(sourceCanvas),
    // Manual mode: the visitor's own anchors replace detection on the target.
    manualTarget ?? findFace(targetCanvas),
  ]);
  let from = initial;
  // A very tight, one-sided crop can lose an eye. Try a reflected
  // extension at that edge only if the original face was detected.
  if (initial && !manualTarget) {
    const [left, right, nose] = initial.points;
    const gap = Math.hypot(right[0] - left[0], right[1] - left[1]);
    const w = sourceCanvas.width;
    const rightEdge = initial.box.x + initial.box.width >= w - 2 && nose[0] > w * 0.79;
    const leftEdge = initial.box.x <= 2 && nose[0] < w * 0.21;
    if ((leftEdge || rightEdge) && gap < initial.box.width * 0.25) {
      const extended = document.createElement("canvas");
      extended.width = 2 * w;
      extended.height = sourceCanvas.height;
      const context = extended.getContext("2d")!;
      context.drawImage(sourceCanvas, rightEdge ? 0 : w, 0);
      context.setTransform(-1, 0, 0, 1, rightEdge ? 2 * w : w, 0);
      context.drawImage(sourceCanvas, 0, 0);
      const match = await findFace(extended);
      if (match && Math.abs(match.points[2][0] - w) < 0.16 * w &&
          match.points[1][0] - match.points[0][0] > gap * 1.5) {
        sourceCanvas = extended;
        from = match;
      }
    }
  }
  if (!from || !onto) {
    console.info("[face-swap] no anchors found", {
      sourceDetected: !!from,
      targetDetected: !!onto,
      sourceSize: [sourceCanvas.width, sourceCanvas.height],
      targetSize: [targetCanvas.width, targetCanvas.height],
    });
    return null;
  }

  const distance = (points: AnchorSet["points"]) =>
    Math.hypot(points[0][0] - points[1][0], points[0][1] - points[1][1]);
  if (distance(from.points) < 2 || distance(onto.points) < 2) return null;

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
  maskCtx.filter = "blur(" + Math.max(2, Math.round(distance(onto.points) * 0.09)) + "px)";
  maskCtx.fillStyle = "#fff";
  if (onto.full.length >= 27) {
    const jaw = onto.full.slice(1, 16);
    const brow = onto.full.slice(17, 27).reverse().map(([x,y]) => [x, y - distance(onto.points) * 0.1]);
    const jawPoints = [...jaw, ...brow];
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

  // Leave the target's frame untouched even on a tightly cropped face.
  const rim = Math.max(2, Math.min(48, Math.round(distance(onto.points) * 0.09)));
  maskCtx.globalCompositeOperation = "destination-in";
  for (const [dx, dy] of [[mask.width, 0], [0, mask.height]]) {
    const fade = maskCtx.createLinearGradient(0, 0, dx, dy);
    const edge = Math.min(0.18, rim / (dx + dy));
    fade.addColorStop(edge / 3, "transparent");
    fade.addColorStop(edge, "#fff");
    fade.addColorStop(1 - edge, "#fff");
    fade.addColorStop(1 - edge / 3, "transparent");
    maskCtx.fillStyle = fade;
    maskCtx.fillRect(0, 0, mask.width, mask.height);
  }

  // Colour match: shift the warp's mean toward the region under the mask.
  const sample = document.createElement("canvas");
  sample.width = 64;
  sample.height = 64;
  const sampleCtx = sample.getContext("2d")!;
  const sx = Math.max(0, onto.box.x), sy = Math.max(0, onto.box.y);
  const sw = Math.min(targetCanvas.width, onto.box.x + onto.box.width) - sx;
  const sh = Math.min(targetCanvas.height, onto.box.y + onto.box.height) - sy;
  if (sw <= 0 || sh <= 0) return null;
  sampleCtx.drawImage(targetCanvas, sx, sy, sw, sh, 0, 0, 64, 64);
  const targetMean = meanColour(sampleCtx.getImageData(0, 0, 64, 64));
  sampleCtx.clearRect(0, 0, 64, 64);
  sampleCtx.drawImage(warp, sx, sy, sw, sh, 0, 0, 64, 64);
  const sourceMean = meanColour(sampleCtx.getImageData(0, 0, 64, 64));
  const gray = Math.max(...targetMean) - Math.min(...targetMean) < 2;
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
    if (gray) {
      const luma = shiftData.data[i] * 0.299 + shiftData.data[i + 1] * 0.587 + shiftData.data[i + 2] * 0.114;
      shiftData.data.fill(luma, i, i + 3);
    }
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
