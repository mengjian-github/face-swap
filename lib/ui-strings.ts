// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.

/** Every string the site's code uses, in the primary language. */
const primary: Record<string, string> = {
  // The face swap tool.
  toolLabel: "Photo face swap tool",
  sourceTitle: "Source face",
  sourceHint: "The photo with the face you want to use",
  targetTitle: "Target photo",
  targetHint: "The photo where the face goes",
  sourceLabel: "Source face photo",
  targetLabel: "Target photo",
  chooseFile: "Choose file",
  dropOr: "or drop a photo here",
  trySample: "Try a sample",
  needSource: "Add the source face photo",
  needTarget: "Add the target photo",
  primaryNotReady: "Add both photos",
  primaryReady: "Swap faces",
  primaryWorking: "Swapping faces…",
  statusIdle: "Two photos, one click. Nothing is uploaded — the swap runs on your device.",
  statusReading: "Opening your photo…",
  statusLoadingModels: "Loading the face model…",
  statusWorking: "Warping and blending…",
  statusDone: "Edited photo ready to download.",
  statusNoFace: "No face found",
  statusNoFaceDetail: "No face found. Try a photo where the face is clearer and facing the camera, or set the frames manually.",
  statusBadFile: "That file is not an image we can read. Try a JPG, PNG or WebP photo.",
  statusError: "The swap could not finish. Your photos are still here — press Swap faces to try again.",
  statusModelsUnavailable: "The face models could not be loaded. Check your connection and press Swap faces to try again.",
  sourcePreviewAlt: "Your source face photo",
  targetPreviewAlt: "Your target photo",
  resultAlt: "Your edited photo, with the source face swapped in",
  editedTag: "Edited",
  compareLabel: "Compare with the original",
  download: "Download edited photo",
  formatLabel: "Output format",
  moreOptions: "More options",
  manualToggle: "Set frames manually",
  manualHint: "Point at the face on the target photo: the two eyes and the nose tip, as percentages of the photo.",
  leftEyeLabel: "Left eye (x, y)",
  rightEyeLabel: "Right eye (x, y)",
  noseLabel: "Nose tip (x, y)",
  sampleSourceAlt: "Built-in sample photo: a portrait whose face is used as the source",
  sampleTargetAlt: "Built-in sample photo: the portrait the face is swapped into",
  sampleSourceCaption: "The built-in sample source photo: the face to take.",
  sampleTargetCaption: "The built-in sample target photo: the face that gets replaced.",
  // Header and footer chrome.
  home: "Home",
  skipToContent: "Skip to the face swap tool",
  openMenu: "Open menu",
  closeMenu: "Close menu",
  // Contact form.
  contactName: "Your name",
  contactEmail: "Your email",
  contactMessage: "Your message",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactOk: "Message sent. We reply to the email you gave.",
  contactError: "The message could not be sent. Please try again.",
  contactFieldRequired: "Please fill in your email and your message.",
  contactFieldInvalid: "Please give a valid email address.",
};

export type UiStrings = Record<string, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Record<string, string>> = {};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own };
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
