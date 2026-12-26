// Cleans an inbound email's HTML with DOMPurify on jsdom. Synchronous and
// unbounded: jsdom's parser is roughly quadratic in nesting depth (20k nested
// <div>s take ~11s), so request handlers must not call this directly. They use
// sanitizeEmailHtmlIsolated (sanitize-html-isolated.ts), which runs it in a
// worker under a time limit. The client sanitizes again when it renders.
import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";
import { emailHtmlPurifyConfig } from "core";

const purify = createDOMPurify(new JSDOM("").window);

/** The email's HTML with everything dangerous removed, or null if nothing is left. */
export function sanitizeEmailHtml(html: string): string | null {
  const clean = purify.sanitize(html, emailHtmlPurifyConfig());
  return clean.trim() === "" ? null : clean;
}
