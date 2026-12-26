// Starts fine, then answers every job with an error.
import type { SanitizeRequest, SanitizeResponse } from "../sanitize-html-worker";
declare const self: Worker;
self.onmessage = (event: MessageEvent<SanitizeRequest>) => {
  self.postMessage({ id: event.data.id, ok: false, error: "boom" } satisfies SanitizeResponse);
};
self.postMessage({ ready: true });
