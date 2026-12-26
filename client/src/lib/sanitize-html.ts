// The client's half of email HTML safety. The server cleans bodyHtml on ingest,
// but every string bound for dangerouslySetInnerHTML goes through here anyway:
// rows stored before ingest sanitizing existed, or a server bug, must not
// become XSS.
import DOMPurify, { type DOMPurify as Purifier } from "dompurify";
import { emailHtmlPurifyConfig } from "core";

/**
 * A sanitizer for email HTML built on the given DOMPurify instance. The app uses
 * the browser's; tests pass one bound to jsdom, because DOMPurify does not
 * sanitize correctly under happy-dom.
 */
export function createEmailSanitizer(purify: Purifier) {
  // Links in an email leave the app in a new tab, and can't reach back to it
  // through window.opener.
  purify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A" && node.hasAttribute("href")) {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
  });

  /** The email's HTML with everything dangerous removed, or null if nothing visible is left. */
  return function sanitizeEmailHtml(html: string): string | null {
    const clean = purify.sanitize(html, emailHtmlPurifyConfig());
    return clean.trim() === "" ? null : clean;
  };
}

export const sanitizeEmailHtml = createEmailSanitizer(DOMPurify);
