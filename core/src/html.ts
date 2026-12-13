// The one policy for untrusted email HTML. The server applies it before storing
// an inbound email's html, and the client applies it again before rendering.
// Plain data on purpose: core stays DOM-free, so each side passes this to its
// own DOMPurify instance (jsdom on the server, the browser's DOM in the client).

/** DOMPurify options for inbound email HTML. A fresh object each call, so no caller can mutate the shared policy. */
export function emailHtmlPurifyConfig() {
  return {
    // Plain HTML only: no SVG or MathML, which have their own script vectors.
    USE_PROFILES: { html: true },
    // Beyond DOMPurify's defaults (script, iframe, on* handlers, javascript: URLs):
    // - style, form controls: could restyle or phish inside the agent UI;
    // - img and media: load remote URLs the moment the ticket opens, which tells
    //   the sender it was read and from where (tracking pixels).
    FORBID_TAGS: [
      "style",
      "form",
      "input",
      "button",
      "textarea",
      "select",
      "img",
      "video",
      "audio",
      "source",
      "picture",
      "track",
    ],
    FORBID_ATTR: [
      // style/class: the app's own utility classes (`fixed inset-0 z-50`) or
      // inline CSS would let an email cover the whole UI with a fake screen.
      "style",
      "class",
      // id: collides with the app's own ids (#root, useId labels).
      "id",
      // More ways to fetch a remote URL on render, or on click.
      "background",
      "poster",
      "srcset",
      "ping",
    ],
  };
}
