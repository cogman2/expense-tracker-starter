import { describe, expect, test } from "bun:test";
import { emailHtmlPurifyConfig } from "./html";

describe("emailHtmlPurifyConfig", () => {
  test("returns a fresh config each call, so a caller cannot loosen the shared policy", () => {
    const first = emailHtmlPurifyConfig();
    first.FORBID_TAGS.length = 0;
    first.FORBID_ATTR.pop();
    first.USE_PROFILES.html = false;

    const next = emailHtmlPurifyConfig();
    expect(next).not.toBe(first);
    expect(next.FORBID_TAGS).toContain("img");
    expect(next.FORBID_ATTR).toContain("ping");
    expect(next.USE_PROFILES).toEqual({ html: true });
  });
});
