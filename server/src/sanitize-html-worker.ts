// Worker side of sanitize-html-isolated.ts: owns the jsdom instance, so a slow
// parse blocks only this thread, which the main thread can terminate.
import { sanitizeEmailHtml } from "./sanitize-html";

declare const self: Worker;

export type SanitizeRequest = { id: number; html: string };
export type SanitizeResponse =
  | { id: number; ok: true; html: string | null }
  | { id: number; ok: false; error: string };

/** The reply to one job: its result, or the error it threw, under the job's id. */
export function answer(
  { id, html }: SanitizeRequest,
  sanitize: (html: string) => string | null,
): SanitizeResponse {
  try {
    return { id, ok: true, html: sanitize(html) };
  } catch (err) {
    return { id, ok: false, error: String(err) };
  }
}

// Only when running as a worker, so tests can import answer() on the main thread.
if (!Bun.isMainThread) {
  self.onmessage = (event: MessageEvent<SanitizeRequest>) => {
    self.postMessage(answer(event.data, sanitizeEmailHtml));
  };
  // Loading jsdom takes a while; say when the first job can be timed fairly.
  self.postMessage({ ready: true });
}
