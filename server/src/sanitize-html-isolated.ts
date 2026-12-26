// Sanitizes email HTML off the main thread, with a size cap and a time limit,
// so one hostile email (e.g. "<div>" repeated a few hundred thousand times)
// cannot stall the server. jsdom's parse time grows roughly with the square of
// the nesting depth, so a size cap alone is not enough: 200 KB of nesting
// already takes over a minute.
//
// One long-lived worker handles jobs one at a time. A job that runs past the
// limit gets the worker terminated (the only way to stop a synchronous parse),
// and the next job starts a fresh one. Every failure resolves to null: the
// email is still stored, with its plain text only.
import type { SanitizeRequest, SanitizeResponse } from "./sanitize-html-worker";

/** Larger HTML parts are not sanitized or stored at all. */
export const MAX_EMAIL_HTML_LENGTH = 1_000_000;
/** How long one email's sanitizing may run once the worker is ready. */
export const SANITIZE_TIME_LIMIT_MS = 2_000;
/** How long a fresh worker may take to load jsdom. */
export const WORKER_START_LIMIT_MS = 15_000;
/**
 * The most HTML parts waiting or being sanitized at once. Jobs run one at a
 * time, and a hostile part costs its whole time limit plus a worker restart, so
 * a burst of them would delay every webhook call and hold their HTML in memory.
 * Past this many, an email is stored with its plain text only.
 */
export const MAX_PENDING_SANITIZE_JOBS = 20;

export interface IsolatedSanitizerOptions {
  /** The worker script; tests swap in ones that misbehave on purpose. */
  workerUrl?: string;
  maxLength?: number;
  timeLimitMs?: number;
  startLimitMs?: number;
  maxPending?: number;
}

/**
 * A sanitizer with its own worker and queue. The app uses the default instance,
 * sanitizeEmailHtmlIsolated; tests build their own with other limits or workers.
 */
export function createIsolatedSanitizer({
  workerUrl = new URL("./sanitize-html-worker.ts", import.meta.url).href,
  maxLength = MAX_EMAIL_HTML_LENGTH,
  timeLimitMs = SANITIZE_TIME_LIMIT_MS,
  startLimitMs = WORKER_START_LIMIT_MS,
  maxPending = MAX_PENDING_SANITIZE_JOBS,
}: IsolatedSanitizerOptions = {}) {
  let pending = 0;
  let worker: Worker | null = null;
  let ready: Promise<Worker> | null = null;
  let nextId = 1;
  // Jobs run one after another, so each one's time limit measures only itself.
  let queue: Promise<unknown> = Promise.resolve();

  function startWorker(): Promise<Worker> {
    if (ready) return ready;
    const w = new Worker(workerUrl);
    // A spare worker must not keep the process (or a test run) alive. Bun's
    // Worker has unref(); the DOM Worker type this project compiles against doesn't.
    (w as Worker & { unref(): void }).unref();
    worker = w;
    ready = new Promise<Worker>((resolve, reject) => {
      const timer = setTimeout(() => {
        stopWorker(w);
        reject(new Error("sanitizer worker did not start in time"));
      }, startLimitMs);
      const onMessage = (event: MessageEvent) => {
        if ((event.data as { ready?: boolean }).ready) {
          clearTimeout(timer);
          w.removeEventListener("message", onMessage);
          resolve(w);
        }
      };
      w.addEventListener("message", onMessage);
      // Before ready this fails the start; after it, a crash mid-job just
      // retires the worker, and the job ends at its time limit.
      w.addEventListener("error", (event) => {
        clearTimeout(timer);
        stopWorker(w);
        reject(event.error ?? new Error(event.message));
      });
    });
    return ready;
  }

  function stopWorker(w: Worker) {
    w.terminate();
    if (worker === w) {
      worker = null;
      ready = null;
    }
  }

  async function runJob(html: string): Promise<string | null> {
    const w = await startWorker();
    const id = nextId++;
    return new Promise<string | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        w.removeEventListener("message", onMessage);
        stopWorker(w);
        reject(new Error(`sanitizing took longer than ${timeLimitMs}ms`));
      }, timeLimitMs);
      const onMessage = (event: MessageEvent<SanitizeResponse>) => {
        if (event.data.id !== id) return;
        clearTimeout(timer);
        w.removeEventListener("message", onMessage);
        if (event.data.ok) resolve(event.data.html);
        else reject(new Error(event.data.error));
      };
      w.addEventListener("message", onMessage);
      w.postMessage({ id, html } satisfies SanitizeRequest);
    });
  }

  /**
   * The email's HTML, sanitized (see sanitize-html.ts), or null if there is
   * nothing safe left, or if it is too large or too slow to sanitize. Never throws.
   */
  return function sanitize(html: string): Promise<string | null> {
    if (html.length > maxLength) {
      console.warn(`[sanitize] html part of ${html.length} chars dropped: over the size cap`);
      return Promise.resolve(null);
    }
    if (pending >= maxPending) {
      console.warn(`[sanitize] html part dropped: ${pending} parts already waiting`);
      return Promise.resolve(null);
    }
    pending++;
    const job = queue
      .then(() =>
        runJob(html).catch((err: unknown) => {
          console.warn("[sanitize] html part dropped:", err instanceof Error ? err.message : err);
          return null;
        }),
      )
      .finally(() => {
        pending--;
      });
    queue = job;
    return job;
  };
}

/** The app's sanitizer for inbound email HTML: see createIsolatedSanitizer. */
export const sanitizeEmailHtmlIsolated = createIsolatedSanitizer();
