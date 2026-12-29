// The library reads each local weights_manifest and all its paths[].
// Keep one load per model, including when both photos are analysed together.
import { nets } from "face-api.js";

const LOCAL = "/models/faceapi";
function lazy(load: () => Promise<void>) {
  let pending: Promise<void> | undefined;
  return () => {
    pending ??= load().catch(() => {
      pending = undefined;
      throw new Error("face models unavailable");
    });
    return pending;
  };
}

const detector = lazy(() => nets.tinyFaceDetector.loadFromUri(LOCAL));
const landmarks = lazy(() => nets.faceLandmark68Net.loadFromUri(LOCAL));

export async function ensureModels(): Promise<void> {
  await Promise.all([detector(), landmarks()]);
}
