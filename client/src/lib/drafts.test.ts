import { afterEach, describe, expect, test } from "bun:test";
import { clearDraft, loadDraft, replyDraftKey, saveDraft } from "./drafts";

const key = replyDraftKey("u1", 42);
afterEach(() => sessionStorage.clear());

describe("reply drafts", () => {
  test("a key is per user and per ticket", () => {
    expect(new Set([key, replyDraftKey("u2", 42), replyDraftKey("u1", 43)]).size).toBe(3);
  });

  test("save, load and clear round-trip", () => {
    expect(loadDraft(key)).toBe("");
    saveDraft(key, "Half a reply");
    expect(loadDraft(key)).toBe("Half a reply");
    clearDraft(key);
    expect(loadDraft(key)).toBe("");
  });

  test("saving only whitespace removes the draft", () => {
    saveDraft(key, "Something");
    saveDraft(key, "  \n ");
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  test("storage that throws neither breaks loading nor saving", () => {
    // A real draft first, so "" below can only come from the caught error.
    saveDraft(key, "kept before storage broke");
    // Some browsers throw on merely touching sessionStorage (blocked storage).
    const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage")!;
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("denied", "SecurityError");
      },
    });
    try {
      expect(loadDraft(key)).toBe("");
      expect(() => saveDraft(key, "text")).not.toThrow();
      expect(() => saveDraft(key, "")).not.toThrow();
      expect(() => clearDraft(key)).not.toThrow();
    } finally {
      Object.defineProperty(globalThis, "sessionStorage", original);
    }
    expect(loadDraft(key)).toBe("kept before storage broke");
  });
});
