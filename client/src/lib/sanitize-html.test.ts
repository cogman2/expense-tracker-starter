import { describe, expect, test } from "bun:test";
import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";
import { createEmailSanitizer } from "./sanitize-html";

// jsdom, not the happy-dom the other specs use: DOMPurify under happy-dom
// leaves <script> and on* handlers in place, so it would prove nothing here.
// The real browser is covered end to end by e2e/ticket-detail.spec.ts.
const sanitize = createEmailSanitizer(createDOMPurify(new JSDOM("").window));

describe("client sanitizeEmailHtml", () => {
  test("keeps ordinary formatting", () => {
    expect(sanitize("<p>Hi <b>there</b></p>")).toBe("<p>Hi <b>there</b></p>");
  });

  // What the policy removes is pinned once, in server/src/sanitize-html.test.ts:
  // same core config, same DOMPurify, same jsdom. Here it only matters that the
  // client passes that config in, and `class` is kept unless it does.
  test("applies the shared core policy", () => {
    expect(sanitize('<p class="fixed inset-0 z-50">a</p>')).toBe("<p>a</p>");
  });

  // Also shows the new-tab hook skips a link left without an href.
  test("drops a javascript: href but keeps the link text", () => {
    expect(sanitize('<a href="javascript:alert(1)">x</a>')).toBe("<a>x</a>");
  });

  test("opens real links in a new tab without access to the app", () => {
    expect(sanitize('<a href="https://example.com/help">help</a>')).toBe(
      '<a href="https://example.com/help" target="_blank" rel="noopener noreferrer">help</a>',
    );
  });

  test("returns null when nothing safe is left", () => {
    expect(sanitize("<script>alert(1)</script>")).toBeNull();
  });
});
