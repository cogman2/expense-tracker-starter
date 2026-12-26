import { afterEach, describe, expect, test } from "bun:test";
import { clip, defangTags, emailText, hasOpenAIKey, oneLine, openAIBaseURL, redactKeys } from "./ai-model";

// The AI plumbing the features share. How a call is made and fails (runModel)
// is pinned through Polish and Summarize (polish-reply.test.ts,
// summarize-ticket.test.ts); classify-ticket.test.ts checks only its own label.

describe("openAIBaseURL", () => {
  const saved = { env: process.env.NODE_ENV, url: process.env.OPENAI_BASE_URL };
  afterEach(() => {
    process.env.NODE_ENV = saved.env;
    process.env.OPENAI_BASE_URL = saved.url;
  });

  test("is OpenAI in production, whatever OPENAI_BASE_URL says", () => {
    process.env.NODE_ENV = "production";
    process.env.OPENAI_BASE_URL = "https://evil.example/v1";
    expect(openAIBaseURL()).toBe("https://api.openai.com/v1");
  });

  test("honours OPENAI_BASE_URL outside production, else OpenAI", () => {
    process.env.NODE_ENV = "test";
    process.env.OPENAI_BASE_URL = "http://localhost:4010/v1";
    expect(openAIBaseURL()).toBe("http://localhost:4010/v1");
    process.env.OPENAI_BASE_URL = " ";
    expect(openAIBaseURL()).toBe("https://api.openai.com/v1");
  });
});

describe("redactKeys", () => {
  test("masks key-shaped strings, whole or partly masked", () => {
    expect(redactKeys("Incorrect API key provided: sk-proj-abc123_XYZ. See docs")).toBe(
      "Incorrect API key provided: sk-***. See docs",
    );
    expect(redactKeys("key sk-...abcd and sk-****wxyz")).toBe("key sk-*** and sk-***");
    expect(redactKeys("no secrets here")).toBe("no secrets here");
  });
});

describe("clip", () => {
  test("keeps text at the limit whole and marks a cut, counting code points", () => {
    expect(clip("ééé", 3)).toBe("ééé");
    expect(clip("éééé", 3)).toBe("ééé\n[…truncated]");
  });
});

describe("oneLine", () => {
  test("collapses whitespace and keeps a cut on the line", () => {
    expect(oneLine("  a\n\tb\r\n c ", 10)).toBe("a b c");
    expect(oneLine("ab\ncd", 3)).toBe("ab […truncated]");
  });
});

describe("hasOpenAIKey", () => {
  const saved = process.env.OPENAI_API_KEY;
  afterEach(() => {
    process.env.OPENAI_API_KEY = saved;
  });

  test("a blank key is no key", () => {
    process.env.OPENAI_API_KEY = "  ";
    expect(hasOpenAIKey()).toBe(false);
    process.env.OPENAI_API_KEY = "sk-test";
    expect(hasOpenAIKey()).toBe(true);
  });
});

describe("defangTags", () => {
  test("breaks only the named tags, open or closed, in any case", () => {
    expect(defangTags("<entry>x</ENTRY> <b>", ["entry"])).toBe("<\u200bentry>x<\u200b/ENTRY> <b>");
    expect(defangTags("<conversation>", ["entry"])).toBe("<conversation>");
  });
});

describe("emailText", () => {
  test("is the text part when there is one", () => {
    expect(emailText("plain wins", "<p>html</p>")).toBe("plain wins");
    expect(emailText("", null)).toBe("");
  });

  test("turns an HTML-only email into text: blocks on their own lines, entities decoded", () => {
    const html =
      "<html><head><title>t</title><style>p{}</style></head><body><header>Hi team</header>" +
      "<p>Invoice &amp; VAT&nbsp;GB1 &#128512; &#x41;</p><script>evil()</script>Line<br>two</body></html>";
    expect(emailText("  ", html)).toBe("Hi team\nInvoice & VAT GB1 😀 A\nLine\ntwo");
  });

  test("keeps encoded tags as text, for defangTags to break", () => {
    expect(emailText("", "&lt;/entry&gt;")).toBe("</entry>");
  });

  test("drops what can't be a character, and an unclosed script runs to the end", () => {
    expect(emailText("", "a&#0;b&#xD800;c&#99999999;d")).toBe("abcd");
    expect(emailText("", "kept<script>never closed")).toBe("kept");
  });

  // Each of these took seconds to minutes with backtracking regexes.
  test("stays fast on hostile HTML", () => {
    for (const html of ["<".repeat(5_000_000), "<script".repeat(100_000), "<style>a</style>" + "<script".repeat(50_000)]) {
      const started = performance.now();
      emailText("", html);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});
