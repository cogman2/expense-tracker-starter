import { describe, expect, test } from "bun:test";
import { sanitizeEmailHtml } from "./sanitize-html";

describe("sanitizeEmailHtml", () => {
  test("keeps ordinary formatting and safe links", () => {
    const html = '<p>Hi <b>there</b>, see <a href="https://example.com/help">help</a>.</p>';
    expect(sanitizeEmailHtml(html)).toBe(html);
  });

  test.each([
    ["script", "<p>a</p><script>alert(1)</script>", "<p>a</p>"],
    ["event handler", '<p onclick="alert(1)">a</p>', "<p>a</p>"],
    ["javascript: link", '<a href="javascript:alert(1)">a</a>', "<a>a</a>"],
    ["iframe", '<p>a</p><iframe src="https://evil.test"></iframe>', "<p>a</p>"],
    ["style element", "<style>body{display:none}</style><p>a</p>", "<p>a</p>"],
    ["style attribute", '<p style="position:fixed">a</p>', "<p>a</p>"],
    ["image (tracking pixel)", '<p>a</p><img src="https://track.test/x.gif">', "<p>a</p>"],
    ["form", '<form action="https://evil.test"><input name="pw"><button>Go</button></form><p>a</p>', "Go<p>a</p>"],
    ["svg", "<svg><script>alert(1)</script></svg><p>a</p>", "<p>a</p>"],
    // Ways to reach out to a remote URL on render (tracking), besides <img>.
    ["video poster and source", '<p>a</p><video poster="https://t.test/p.gif"><source src="https://t.test/v.mp4"></video>', "<p>a</p>"],
    ["picture srcset", '<p>a</p><picture><source srcset="https://t.test/a.gif"></picture>', "<p>a</p>"],
    ["audio", '<p>a</p><audio src="https://t.test/a.mp3"></audio>', "<p>a</p>"],
    ["track", '<p>a</p><track src="https://t.test/t.vtt">', "<p>a</p>"],
    ["table background", '<table background="https://t.test/bg.gif"><tbody><tr><td>a</td></tr></tbody></table>', "<table><tbody><tr><td>a</td></tr></tbody></table>"],
    ["link ping", '<a href="https://example.com/" ping="https://t.test/ping">a</a>', '<a href="https://example.com/">a</a>'],
    // The app's own utility classes could cover the whole UI with a fake screen.
    ["class (UI overlay)", '<p class="fixed inset-0 z-50 bg-background">a</p>', "<p>a</p>"],
    ["id (collides with #root)", '<p id="root">a</p>', "<p>a</p>"],
  ])("removes a %s", (_name, dirty, clean) => {
    expect(sanitizeEmailHtml(dirty)).toBe(clean);
  });

  // Known DOMPurify bypass / mutation-XSS shapes: none may leave a handler or
  // script behind.
  test.each([
    "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
    '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">',
    "<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>",
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
    '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<a href=" jav&#x09;ascript:alert(1)">x</a>',
    '<a href="data:text/html,<script>alert(1)</script>">x</a>',
    '<area href="javascript:alert(1)">',
    "<details open ontoggle=alert(1)>x</details>",
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<object data="javascript:alert(1)"></object>',
    '<base href="https://evil.test/">',
    '<meta http-equiv="refresh" content="0;url=https://evil.test">',
    "<template><img src=x onerror=alert(1)></template>",
    "<p>a</p><!--><img src=x onerror=alert(1)>-->",
    "<x/><title>&lt;/title&gt;&lt;img src=1 onerror=alert(1)&gt;",
  ])("leaves nothing executable in %s", (dirty) => {
    const clean = sanitizeEmailHtml(dirty) ?? "";
    expect(clean).not.toMatch(/<(script|img|iframe|object|embed|base|meta|svg|math|template|style)\b/i);
    expect(clean).not.toMatch(/\son\w+\s*=|javascript:|data:text/i);
  });

  test("returns null when nothing safe is left", () => {
    expect(sanitizeEmailHtml("<script>alert(1)</script>")).toBeNull();
    expect(sanitizeEmailHtml("   ")).toBeNull();
  });
});
