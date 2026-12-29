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
    const { detection: { box } } = face;
    // A non-face image (colours, patterns, a flat photo) can still draw a
    // low-confidence detection. Only accept one that reads as a face: a real
    // score, both eyes on roughly one line, the nose between and below them,
    // and a box that fits the photo.
    const w = canvas.width;
    const h = canvas.height;
    const minDim = Math.min(w, h);
    if (face.detection.score < 0.5) continue;
    // The tiny detector's box routinely overshoots the photo edge, including
    // on close-up portraits, so the box only gets a sanity range and the
    // face is judged by its landmarks below, not by where its box sits.
    if (box.width < minDim * 0.04 || box.width > Math.max(w, h) * 3 ||
        box.height > h * 4) continue;
    const raw = face.landmarks.positions;
    const lEye = raw.slice(36, 42);
    const rEye = raw.slice(42, 48);
    const eyeMid = (pts: ReadonlyArray<{ x: number; y: number }>) => ({
      x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
      y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
    });
    const el = eyeMid(lEye);
    const er = eyeMid(rEye);
    const eyeGap = Math.hypot(er.x - el.x, er.y - el.y);
    if (eyeGap < minDim * 0.03 || eyeGap > Math.max(w, h) * 0.85) continue;
    if (Math.abs(er.y - el.y) > eyeGap * 0.6) continue;
    const noseRaw = face.landmarks.getNose()[3];
    const leftX = Math.min(el.x, er.x);
    const rightX = Math.max(el.x, er.x);
    if (noseRaw.x < leftX - eyeGap * 0.25 || noseRaw.x > rightX + eyeGap * 0.25) continue;
    if (noseRaw.y < Math.min(el.y, er.y) - eyeGap * 0.1) continue;
    // extractFaces clips the detected box at the canvas boundary. Translate
    // landmarks by the crop's actual top left, even for partial close-ups.
    const landmarks = face.unshiftedLandmarks.shiftBy(
      Math.max(0, Math.floor(box.x)), Math.max(0, Math.floor(box.y))
    );
    const eye = (points: ReadonlyArray<{ x: number; y: number }>): [number, number] => [
      points.reduce((sum, p) => sum + p.x, 0) / points.length,
      points.reduce((sum, p) => sum + p.y, 0) / points.length,
    ];
    const nose = landmarks.getNose()[3];
    return {
      points: [eye(landmarks.getLeftEye()), eye(landmarks.getRightEye()), [nose.x, nose.y]],
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      full: landmarks.positions.map(p => [p.x, p.y]),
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
