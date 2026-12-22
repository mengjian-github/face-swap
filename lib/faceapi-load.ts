// Loads face-api.js's two runtime models from this site's own origin, with a CDN
// fallback if a copy here is missing or malformed. Called once: the promise is
// cached so the first Swap pays the download and every later one is instant.
//
// face-api.js appends the shard's own suffix to the manifest's `path`, and looks
// for `<model>-weights_manifest.json` and `<model>-shard1(.bin)`. The copy in
// public/models/faceapi is named without `.bin`, which is one of the two names
// it accepts.

let loaded: Promise<void> | null = null;

const LOCAL = "/models/faceapi/";
// jsDelivr's copy of the published npm package, pinned by version.
const CDN = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model/";

type ManifestEntry = { path?: string };
/** The shard paths a manifest declares, without the file's own `.bin` suffix. */
function shardPaths(manifest: ManifestEntry[]): string[] {
  return manifest
    .flatMap((entry) => (entry.path ? [entry.path] : []))
    .map((path) => path.replace(/\.bin$/, ""));
}

/**
 * One model, tried in order: the site's own copy, then the CDN. Returns the base
 * that loadSucceeded, or null when neither answers with real weight bytes.
 */
async function tryModel(bases: string[], model: string): Promise<string | null> {
  for (const base of bases) {
    try {
      const manifestUrl = `${base}${model}-weights_manifest.json`;
      const response = await fetch(manifestUrl, { cache: "force-cache" });
      if (!response.ok) continue;
      const manifest = (await response.json()) as ManifestEntry[];
      if (!Array.isArray(manifest) || manifest.length === 0) continue;
      // The manifest is only as good as the shards it names: one of them has to
      // answer with bytes here before the model is loaded from this base.
      let reachable = false;
      for (const shard of shardPaths(manifest)) {
        const head = await fetch(`${base}${shard}`, { method: "HEAD", cache: "force-cache" }).catch(() => null);
        if (head && head.ok) {
          reachable = true;
          break;
        }
      }
      if (!reachable) continue;
      // face-api.js derives its own URLs from the manifest's `path`, so the
      // manifest has to be readable by it as well as by this check.
      await faceApiReady(base);
      return base;
    } catch {
      /* try the next base */
    }
  }
  return null;
}

let faceApiPromise: Promise<typeof import("face-api.js")> | null = null;
function faceApi() {
  faceApiPromise ??= import("face-api.js");
  return faceApiPromise;
}

async function faceApiReady(base: string): Promise<void> {
  const faceapi = await faceApi();
  await faceapi.nets.tinyFaceDetector.loadFromUri(base);
  await faceapi.nets.faceLandmark68Net.loadFromUri(base);
}

/**
 * Load both models once. A failure here is a model-load failure, not "no face
 * found": callers must tell the two apart.
 */
export function ensureModels(): Promise<void> {
  loaded ??= (async () => {
    const bases = [LOCAL, CDN];
    const detector = await tryModel(bases, "tiny_face_detector_model");
    const landmarks = detector ? await tryModel([detector], "face_landmark_68_model") : null;
    if (!detector || !landmarks) throw new Error("face models unavailable");
    await faceApiReady(detector);
  })();
  // A failed load must not stay failed for the session's lifetime: the next
  // press retries from the top.
  loaded.catch(() => {
    loaded = null;
  });
  return loaded;
}
