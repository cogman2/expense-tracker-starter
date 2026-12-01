import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render } from "@testing-library/react";
import { comesBefore } from "./testUtils";

afterEach(cleanup);

describe("comesBefore", () => {
  test("orders an element ahead of one nested deeper in a later sibling", () => {
    // The case happy-dom's compareDocumentPosition gets backwards.
    const { container } = render(
      <div>
        <ol>
          <li>reply</li>
        </ol>
        <form>
          <textarea />
        </form>
      </div>,
    );
    const list = container.querySelector("ol")!;
    const textarea = container.querySelector("textarea")!;

    expect(comesBefore(list, textarea)).toBe(true);
    expect(comesBefore(textarea, list)).toBe(false);
  });

  test("puts an ancestor before its descendants, and an element not before itself", () => {
    const { container } = render(
      <section>
        <p>text</p>
      </section>,
    );
    const section = container.querySelector("section")!;
    const p = container.querySelector("p")!;

    expect(comesBefore(section, p)).toBe(true);
    expect(comesBefore(p, section)).toBe(false);
    expect(comesBefore(p, p)).toBe(false);
  });

  test("refuses an element that is not in the document, rather than answering", () => {
    const { container } = render(<p>attached</p>);
    const detached = document.createElement("div");

    expect(() => comesBefore(container.querySelector("p")!, detached)).toThrow(
      "both elements must be in the document",
    );
  });
});
