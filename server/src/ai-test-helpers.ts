// Test-only helpers shared by the AI features' specs (polish-reply.test.ts,
// summarize-ticket.test.ts). Not imported by the server itself.
import { afterAll, afterEach, beforeEach, spyOn } from "bun:test";
import { MockLanguageModelV4 } from "ai/test";
import { AI_MODEL_ID } from "./ai-model";
import { HttpError } from "./http-error";

/** A model stand-in that answers `text`, finished. */
export function answering(text: string) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 5, text: 5, reasoning: undefined },
      },
      warnings: [],
    }),
  });
}

/** The HttpError `promise` rejects with; fails the test if it resolves or throws anything else. */
export async function refusal(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
  throw new Error("expected an HttpError");
}

/**
 * Silences console.error for each test of the file that calls it, and returns
 * a reader for what was logged. The AI features log why a call failed; this
 * keeps that out of the test output and lets tests check it. Restored after
 * each test, so it can't leak into other files.
 */
export function captureErrorLog(): () => string {
  let spy: ReturnType<typeof spyOn>;
  beforeEach(() => {
    spy = spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => spy.mockRestore());
  return () => spy.mock.calls.map((args: unknown[]) => args.join(" ")).join("\n");
}

/** One request the fake Responses API received. */
export interface SeenRequest {
  path: string;
  auth: string | null;
  body: { model: string; input: unknown[]; store?: boolean; max_output_tokens?: number };
}

/**
 * A local stand-in for OpenAI's Responses API (POST /v1/responses) that the
 * real AI SDK provider is pointed at through OPENAI_BASE_URL, with
 * OPENAI_API_KEY "test-key". It answers `answer`; set `status` to make it fail,
 * or `incomplete` to answer half of it marked as cut off at the token limit.
 * Call it inside a describe: it resets between tests and stops after them.
 */
export function fakeResponsesApi(answer: string) {
  const api = { seen: [] as SeenRequest[], status: 200, incomplete: false };
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      api.seen.push({
        path: new URL(req.url).pathname,
        auth: req.headers.get("authorization"),
        body: (await req.json()) as SeenRequest["body"],
      });
      if (api.status !== 200) return Response.json({ error: { message: "boom" } }, { status: api.status });
      const status = api.incomplete ? "incomplete" : "completed";
      const text = api.incomplete ? answer.slice(0, Math.ceil(answer.length / 2)) : answer;
      return Response.json({
        id: "resp_1",
        object: "response",
        created_at: 1,
        model: AI_MODEL_ID,
        status,
        ...(api.incomplete ? { incomplete_details: { reason: "max_output_tokens" } } : {}),
        output: [
          {
            type: "message",
            id: "msg_1",
            role: "assistant",
            status,
            content: [{ type: "output_text", text, annotations: [] }],
          },
        ],
        usage: { input_tokens: 5, output_tokens: 4, total_tokens: 9 },
      });
    },
  });
  const saved = { key: process.env.OPENAI_API_KEY, url: process.env.OPENAI_BASE_URL };

  beforeEach(() => {
    api.seen = [];
    api.status = 200;
    api.incomplete = false;
    process.env.OPENAI_API_KEY = "test-key";
    process.env.OPENAI_BASE_URL = `http://localhost:${server.port}/v1`;
  });
  afterEach(() => {
    process.env.OPENAI_API_KEY = saved.key;
    process.env.OPENAI_BASE_URL = saved.url;
  });
  afterAll(() => server.stop(true));
  return api;
}
