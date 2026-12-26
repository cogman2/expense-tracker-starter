import { APICallError, RetryError, generateText, type LanguageModel } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { HttpError } from "./http-error";

// What the AI features (./polish-reply.ts, ./summarize-ticket.ts) share: which
// model, where it is called, how untrusted text is fenced in the prompt, and
// how a call is made and fails.

/** The model every AI feature uses. */
export const AI_MODEL_ID = "gpt-5.4-nano";

/**
 * Where the model is called. Pinned in production, so a stray OPENAI_BASE_URL
 * can't send the key and customer emails elsewhere; elsewhere the variable is
 * honoured (the e2e suite points it at e2e/fake-openai.ts), else OpenAI.
 */
export function openAIBaseURL(): string {
  const OPENAI = "https://api.openai.com/v1";
  if (process.env.NODE_ENV === "production") return OPENAI;
  return process.env.OPENAI_BASE_URL?.trim() || OPENAI;
}

/**
 * gpt-5.4-nano through the AI SDK, or a 503 with `notConfigured` while the
 * server has no OPENAI_API_KEY.
 */
export function openAIModel(notConfigured: string): LanguageModel {
  const apiKey = openAIKey();
  if (!apiKey) throw new HttpError(503, notConfigured);
  return createOpenAI({ apiKey, baseURL: openAIBaseURL() })(AI_MODEL_ID);
}

/** The server's OpenAI key, or undefined when none is set (blank counts as none). */
const openAIKey = () => process.env.OPENAI_API_KEY?.trim() || undefined;

/** Whether the AI features are configured: false while OPENAI_API_KEY is unset or blank. */
export const hasOpenAIKey = () => openAIKey() !== undefined;

/** Masks anything shaped like an API key (OpenAI's errors quote key fragments). */
export function redactKeys(text: string): string {
  // Ends on a key character, so a sentence's closing "." is kept.
  return text.replace(/sk-[\w*.-]*[\w*]/g, "sk-***");
}

/** The most of a ticket's subject any AI prompt includes. */
export const MAX_SUBJECT_CHARS = 300;

/** The first `max` characters (code points) of `text`, marked when cut. */
export function clip(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max).join("")}\n[…truncated]`;
}

/**
 * `text` on one line, clipped to `max`: for a subject or a name, which must
 * not start lines of their own in a prompt. Whitespace is collapsed again
 * after clipping, so clip's "[…truncated]" stays on the line too.
 */
export function oneLine(text: string, max: number): string {
  return clip(text.replace(/\s+/g, " ").trim(), max).replace(/\s+/g, " ");
}

/**
 * Breaks any of the prompt's own section tags (`<tag>`, `</tag>`, any case)
 * inside untrusted text with a zero-width space after the "<", so a
 * customer's email can't close its section and pose as another, or as
 * instructions.
 */
export function defangTags(text: string, tags: readonly string[]): string {
  const names = tags.map((tag) => tag.replace(/[^\w-]/g, "")).join("|");
  return text.replace(new RegExp(`<(\\/?)(${names})`, "gi"), "<​$1$2");
}

/**
 * How much of an HTML-only email is turned into text. The model sees at most a
 * few thousand characters of it anyway, and a cap keeps a hostile 5 MB part
 * from costing much to strip.
 */
const MAX_HTML_CHARS = 200_000;

/** Where the next `<tag` (or `</tag` when `closing`) starts at or after `from`, as a whole tag name; -1 if none. */
function findTag(lower: string, tag: string, from: number, closing = false): number {
  const needle = `${closing ? "</" : "<"}${tag}`;
  for (let i = lower.indexOf(needle, from); i !== -1; i = lower.indexOf(needle, i + 1)) {
    const next = lower[i + needle.length];
    if (next === undefined || next === ">" || next === "/" || /\s/.test(next)) return i;
  }
  return -1;
}

/**
 * `html` without each `<tag …>…</tag>` block named (`<head>`, not `<header>`),
 * found by a forward scan: each search starts where the last stopped, so no
 * input makes it slow. An unclosed block runs to the end.
 */
function withoutBlocks(html: string, tags: readonly string[]): string {
  const lower = html.toLowerCase();
  // The next opening of each tag; a search is redone only once the scan passes it.
  const next = new Map(tags.map((t) => [t, findTag(lower, t, 0)]));
  let out = "";
  let at = 0;
  for (;;) {
    let start = -1;
    let tag = "";
    for (const t of tags) {
      let i = next.get(t)!;
      if (i !== -1 && i < at) next.set(t, (i = findTag(lower, t, at)));
      if (i !== -1 && (start === -1 || i < start)) [start, tag] = [i, t];
    }
    if (start === -1) return out + html.slice(at);
    out += html.slice(at, start);
    const close = findTag(lower, tag, start, true);
    if (close === -1) return out;
    const end = lower.indexOf(">", close);
    if (end === -1) return out;
    at = end + 1;
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/**
 * An email's words for the model: its text part, or, when that is empty (an
 * HTML-only email), the HTML with its tags taken out. Only for the prompt;
 * defangTags still runs on the result, so decoded "&lt;/entry&gt;" is broken
 * like any other tag.
 */
export function emailText(bodyText: string, bodyHtml: string | null): string {
  if (bodyText.trim() || !bodyHtml) return bodyText;
  return withoutBlocks(bodyHtml.slice(0, MAX_HTML_CHARS), ["script", "style", "head"])
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6]|blockquote|header|footer|section|article|table|ul|ol)\s*>/gi, "\n")
    // [^<>], not [^>]: a "<" that never closes stops at the next "<", rather than
    // every one rescanning to the end (minutes on a few MB of "<").
    .replace(/<[^<>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? entity;
      const code = name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Logs why an AI call failed (for us) and returns the 502 to throw (for the agent). */
export function aiFailed(reason: string, message: string): HttpError {
  console.error(reason);
  return new HttpError(502, message);
}

/**
 * The HTTP status behind a failed call, if there was one. When the retries run
 * out the SDK throws a RetryError, so the status is on its last attempt.
 */
function failedStatus(err: unknown): number | undefined {
  const last = RetryError.isInstance(err) ? err.lastError : err;
  return APICallError.isInstance(last) ? last.statusCode : undefined;
}

/**
 * One call to the model: its text answer, or a 502 with `failure.message`.
 * The provider's error is logged, not sent, as it may name the account or the
 * key; `failure.label` says which feature failed in the log. An answer the
 * model didn't finish (it hit maxOutputTokens, or was filtered) is a failure
 * too: half a summary or half a reply would read as if it were whole.
 */
export async function runModel(options: {
  model: LanguageModel;
  instructions: string;
  prompt: string;
  /** The most the model may write, reasoning included: a cost ceiling per call. */
  maxOutputTokens: number;
  failure: { label: string; message: string };
  /**
   * How many times the AI SDK retries a failed call at once. Default 1, for an
   * agent waiting on a button; a background job that is retried later (by
   * pg-boss) passes 0.
   */
  maxRetries?: number;
  /** Ends the call early, e.g. when its job is stopped; it then fails like a timeout. */
  abortSignal?: AbortSignal;
}): Promise<string> {
  // The whole call, retries included, is cut off after 30 s, or sooner.
  const timeout = AbortSignal.timeout(30_000);
  let result: Awaited<ReturnType<typeof generateText>>;
  try {
    result = await generateText({
      model: options.model,
      instructions: options.instructions,
      prompt: options.prompt,
      maxRetries: options.maxRetries ?? 1,
      maxOutputTokens: options.maxOutputTokens,
      abortSignal: options.abortSignal ? AbortSignal.any([timeout, options.abortSignal]) : timeout,
      // Don't keep customer emails on the OpenAI account: the Responses API
      // stores responses unless told not to.
      providerOptions: { openai: { store: false } },
    });
  } catch (err) {
    // Status and message only: the whole error carries the request body (the
    // customer's emails) and the response headers (the OpenAI organization and
    // project ids, cookies).
    const status = failedStatus(err);
    const message = redactKeys(err instanceof Error ? err.message : String(err));
    throw aiFailed(`${options.failure.label} failed (${status ?? "no response"}): ${message}`, options.failure.message);
  }
  if (result.finishReason !== "stop") {
    throw aiFailed(
      `${options.failure.label} was not finished (finish reason: ${result.finishReason})`,
      options.failure.message,
    );
  }
  return result.text;
}
