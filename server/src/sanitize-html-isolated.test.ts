import { afterEach, beforeEach, describe, expect, spyOn, test, type Mock } from "bun:test";
import {
  createIsolatedSanitizer,
  SANITIZE_TIME_LIMIT_MS,
  sanitizeEmailHtmlIsolated,
} from "./sanitize-html-isolated";
import { answer } from "./sanitize-html-worker";

// The worker loads jsdom on its first job; give those tests room for that.
const SLOW = 15_000;
const BOMB = "<div>".repeat(150_000); // unbounded, jsdom needs minutes for this
const testWorker = (name: string) => new URL(`./test-workers/${name}.ts`, import.meta.url).href;

/** Resolves with the value and how long it took. */
async function timed<T>(promise: Promise<T>): Promise<[T, number]> {
  const started = performance.now();
  const value = await promise;
  return [value, performance.now() - started];
}

// Every dropped part is logged; keep the output quiet and let tests read it.
let warn: Mock<typeof console.warn>;
beforeEach(() => {
  warn = spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());
const warned = () => warn.mock.calls.map((args) => args.join(" ")).join("\n");

describe("sanitizeEmailHtmlIsolated", () => {
  test("drops a nesting bomb within the time limit without blocking the event loop; the next email gets a fresh worker", async () => {
    await sanitizeEmailHtmlIsolated("<p>warm</p>"); // a ready worker, so only the bomb is timed

    let ticks = 0;
    const ticker = setInterval(() => ticks++, 50);
    // Sent together: the second waits in the queue, then gets its own full limit.
    const bomb = timed(sanitizeEmailHtmlIsolated(BOMB));
    const next = sanitizeEmailHtmlIsolated("<p>next</p>");
    const [result, elapsed] = await bomb;
    clearInterval(ticker);

    expect(result).toBeNull();
    expect(elapsed).toBeLessThan(SANITIZE_TIME_LIMIT_MS + 1_000);
    // The main thread kept running timers the whole time.
    expect(ticks).toBeGreaterThan(SANITIZE_TIME_LIMIT_MS / 50 / 2);
    expect(warned()).toContain(`longer than ${SANITIZE_TIME_LIMIT_MS}ms`);
    expect(await next).toBe("<p>next</p>");
  }, SLOW);

  test("answers concurrent jobs each with its own sanitized result", async () => {
    const results = await Promise.all(
      ["<b>1</b>", "<i>2<script>x</script></i>", "<script>3</script>", "<p>4</p>"].map(
        sanitizeEmailHtmlIsolated,
      ),
    );
    expect(results).toEqual(["<b>1</b>", "<i>2</i>", null, "<p>4</p>"]);
  }, SLOW);
});

describe("createIsolatedSanitizer", () => {
  test("sanitizes a part of exactly the size cap; one character more is dropped", async () => {
    const sanitize = createIsolatedSanitizer({ maxLength: 10 });
    expect(await sanitize("<b>123</b>")).toBe("<b>123</b>"); // 10 characters
    expect(await sanitize("<b>1234</b>")).toBeNull(); // 11
    expect(warned()).toContain("over the size cap");
  }, SLOW);

  test("past maxPending waiting parts, drops the next at once, and takes more once they finish", async () => {
    const sanitize = createIsolatedSanitizer({ maxPending: 2 });
    const first = sanitize("<b>1</b>");
    const second = sanitize("<b>2</b>");
    const [third, elapsed] = await timed(sanitize("<b>3</b>"));
    expect(third).toBeNull();
    expect(elapsed).toBeLessThan(100);
    expect(warned()).toContain("2 parts already waiting");

    expect(await Promise.all([first, second])).toEqual(["<b>1</b>", "<b>2</b>"]);
    expect(await sanitize("<b>4</b>")).toBe("<b>4</b>");
  }, SLOW);

  test("gives up on a worker that never becomes ready, and tries a new one next time", async () => {
    const sanitize = createIsolatedSanitizer({ workerUrl: testWorker("never-ready"), startLimitMs: 300 });
    const [first, elapsed] = await timed(sanitize("<p>a</p>"));
    expect(first).toBeNull();
    expect(elapsed).toBeLessThan(1_500);
    expect(warned()).toContain("did not start in time");

    // Not stuck on the dead start: the next job starts (and times out) afresh.
    expect(await sanitize("<p>b</p>")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  test("resolves to null when the worker fails to load", async () => {
    const sanitize = createIsolatedSanitizer({ workerUrl: testWorker("fails-to-load"), startLimitMs: 5_000 });
    const [result, elapsed] = await timed(sanitize("<p>a</p>"));
    expect(result).toBeNull();
    expect(elapsed).toBeLessThan(5_000); // the error, not the start limit, ended it
  });

  test("resolves to null when the worker answers with an error, and keeps serving", async () => {
    const sanitize = createIsolatedSanitizer({ workerUrl: testWorker("rejects-jobs") });
    expect(await sanitize("<p>a</p>")).toBeNull();
    expect(warned()).toContain("boom");
    expect(await sanitize("<p>b</p>")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  test("resolves to null when the worker crashes mid-job, within the time limit", async () => {
    const sanitize = createIsolatedSanitizer({ workerUrl: testWorker("crashes-on-job"), timeLimitMs: 500 });
    const [result, elapsed] = await timed(sanitize("<p>a</p>"));
    expect(result).toBeNull();
    expect(elapsed).toBeLessThan(1_500);
    // And the next job still gets an answer.
    expect(await sanitize("<p>b</p>")).toBeNull();
  });
});

describe("the sanitizer worker's answer()", () => {
  test("answer() reports a sanitizer that throws instead of crashing the worker", () => {
    const throwing = () => {
      throw new Error("parser exploded");
    };
    expect(answer({ id: 3, html: "<p>a</p>" }, throwing)).toEqual({
      id: 3,
      ok: false,
      error: "Error: parser exploded",
    });
    expect(answer({ id: 4, html: "<p>a</p>" }, () => null)).toEqual({ id: 4, ok: true, html: null });
  });
});
