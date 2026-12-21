"use client";

// The contact form: the site's own code posts it to the site's own Worker,
// which stores it in the owner's database. The status line says whether the
// message was stored — a promise of an address to come is never a substitute.
import { useState, type FormEvent } from "react";
import { uiStringsFor } from "@/lib/ui-strings";

export function ContactForm({ language }: { language: string }) {
  const t = uiStringsFor(language);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim();
    const message = String(data.get("message") ?? "").trim();
    if (!email || !message) {
      setStatus(t.contactFieldRequired);
      return;
    }
    setBusy(true);
    setStatus(t.contactSending);
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: String(data.get("name") ?? "").trim(),
          email,
          message,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && json.ok) {
        setStatus(t.contactOk);
        form.reset();
      } else {
        setStatus(json.error || t.contactError);
      }
    } catch {
      setStatus(t.contactError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form data-shipsite-contact className="ss-form" onSubmit={onSubmit}>
      <div className="ss-field">
        <label className="ss-field-label" htmlFor="contact-name">
          {t.contactName}
        </label>
        <input id="contact-name" name="name" type="text" autoComplete="name" />
      </div>
      <div className="ss-field">
        <label className="ss-field-label" htmlFor="contact-email">
          {t.contactEmail}
        </label>
        <input id="contact-email" name="email" type="email" required autoComplete="email" />
      </div>
      <div className="ss-field">
        <label className="ss-field-label" htmlFor="contact-message">
          {t.contactMessage}
        </label>
        <textarea id="contact-message" name="message" rows={6} required />
      </div>
      <button className="ss-primary" type="submit" aria-busy={busy ? "true" : undefined} disabled={busy}>
        {busy ? t.contactSending : t.contactSend}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
}
