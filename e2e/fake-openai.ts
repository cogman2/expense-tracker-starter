// A stand-in for OpenAI's Responses API (POST /v1/responses), so the e2e suite
// can polish replies and summarize tickets without a key, a network or a bill. playwright.config.ts
// starts it and points the server at it with OPENAI_BASE_URL; it also sets
// OPENAI_API_KEY to TEST_OPENAI_API_KEY, which overrides any real key in
// server/.env, so a test run can never call the real API.
//
// It answers deterministically, so specs can assert the exact result:
// - a prompt containing FAKE_MODEL_FAIL_MARKER anywhere gets a 500, which the
//   server turns into a 502;
// - a summary prompt (server/src/summarize-ticket.ts, it has a
//   <conversation>) is answered `${SUMMARY_PREFIX}<c> customer and <a> agent
//   entries`, counted from its JSON entries' "from" fields, so a spec can tell the whole
//   conversation was sent;
// - a classification prompt (server/src/classify-ticket.ts, it has an
//   <email>) is answered with the category its email names with
//   classifyAs(category); without one it is answered UNCLASSIFIED_ANSWER,
//   which is no category, so the ticket stays uncategorized, as every other
//   spec expects (FAKE_MODEL_FAIL_MARKER still gives a 500);
// - a polish prompt's draft comes back as `${POLISHED_PREFIX}${draft}`.
//
// FAKE_MODEL_FAIL_FIRST_MARKER fails only a prompt's first attempt, and
// FAKE_MODEL_SLOW_MARKER answers after FAKE_MODEL_SLOW_MS.
//
// Classification runs after the webhook has answered, so a spec can't wait on
// its response: GET /answered?text=<t> says whether, and how many times, a
// prompt containing <t> has been answered (or failed) yet, and
// GET /received?text=<t> how many such requests have arrived.
//
// Run it with `bun e2e/fake-openai.ts`; GET /health answers once it is up.
import { createServer } from "node:http";
import {
  FAKE_OPENAI_PORT,
  FAKE_MODEL_FAIL_FIRST_MARKER,
  FAKE_MODEL_FAIL_MARKER,
  FAKE_MODEL_SLOW_MARKER,
  FAKE_MODEL_SLOW_MS,
  POLISHED_PREFIX,
  SUMMARY_PREFIX,
  TEST_OPENAI_API_KEY,
  UNCLASSIFIED_ANSWER,
} from "./openai-env";

/** The prompt's text, from a Responses API request body. */
function promptOf(body: unknown): string {
  const input = (body as { input?: { content?: unknown }[] }).input ?? [];
  return input
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .map((part: { text?: string }) => part.text ?? "")
    .join("\n");
}

/** Prompts received and prompts answered so far (newest last, bounded), for GET /received and /answered. */
const received: string[] = [];
const answered: string[] = [];
function remember(list: string[], prompt: string) {
  list.push(prompt);
  if (list.length > 1000) list.shift();
}
const countOf = (list: string[], text: string) => (text === "" ? 0 : list.filter((p) => p.includes(text)).length);

/**
 * Whether to fail this request: FAKE_MODEL_FAIL_MARKER always does;
 * FAKE_MODEL_FAIL_FIRST_MARKER fails a prompt's first request only, so a
 * classification's first attempt fails (it makes no AI SDK retry) and its
 * pg-boss retry succeeds.
 */
function fails(prompt: string): boolean {
  if (prompt.includes(FAKE_MODEL_FAIL_MARKER)) return true;
  return prompt.includes(FAKE_MODEL_FAIL_FIRST_MARKER) && received.filter((p) => p === prompt).length <= 1;
}

/** What the fake model "writes" for a prompt; null is a 500. */
function answerTo(prompt: string): string | null {
  // Not a summary (<conversation>) or polish (<draft>) prompt whose email
  // happens to contain an <email> line.
  if (prompt.includes("\n<email>\n") && !/\n<(conversation|draft)>\n/.test(prompt)) {
    // Unmarked: an answer that is no category, at once. The server keeps the
    // ticket uncategorized without the retry (and its backoff) a 500 brings,
    // which would back the shared queue up behind every other spec's tickets.
    return /\[\[category:([a-z_]+)\]\]/.exec(prompt)?.[1] ?? UNCLASSIFIED_ANSWER;
  }
  if (prompt.includes("\n<conversation>\n")) {
    // Entries are JSON objects starting {"from":"customer"|"agent"; a quote typed
    // into an email is escaped (\"from\"), so it isn't counted.
    const count = (who: string) => prompt.split(`{"from":"${who}"`).length - 1;
    return `${SUMMARY_PREFIX}${count("customer")} customer and ${count("agent")} agent entries`;
  }
  // The agent's draft, from the prompt server/src/polish-reply.ts lays out.
  const draft = /<draft>\n([\s\S]*)\n<\/draft>/.exec(prompt)?.[1] ?? "";
  return `${POLISHED_PREFIX}${draft}`;
}

const server = createServer((req, res) => {
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };

  if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
  if (req.method === "GET" && req.url?.startsWith("/answered?")) {
    const count = countOf(answered, new URL(req.url, "http://fake").searchParams.get("text") ?? "");
    return send(200, { answered: count > 0, count });
  }
  if (req.method === "GET" && req.url?.startsWith("/received?")) {
    return send(200, { count: countOf(received, new URL(req.url, "http://fake").searchParams.get("text") ?? "") });
  }
  if (req.method !== "POST" || req.url !== "/v1/responses") {
    return send(404, { error: { message: "not faked" } });
  }
  if (req.headers.authorization !== `Bearer ${TEST_OPENAI_API_KEY}`) {
    return send(401, { error: { message: "wrong test key" } });
  }

  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const prompt = promptOf(JSON.parse(raw));
    remember(received, prompt);
    const text = fails(prompt) ? null : answerTo(prompt);
    // A slow answer leaves a spec time to act while the server waits on it.
    const delay = prompt.includes(FAKE_MODEL_SLOW_MARKER) ? FAKE_MODEL_SLOW_MS : 0;
    setTimeout(() => respond(prompt, text), delay);
  });

  function respond(prompt: string, text: string | null) {
    remember(answered, prompt);
    if (text === null) return send(500, { error: { message: "fake model failure" } });
    send(200, {
      id: "resp_fake",
      object: "response",
      created_at: Math.floor(Date.now() / 1000),
      model: "gpt-5.4-nano",
      status: "completed",
      output: [
        {
          type: "message",
          id: "msg_fake",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text, annotations: [] }],
        },
      ],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    });
  }
});

// Loopback only: nothing off this machine needs (or should reach) the fake.
server.listen(FAKE_OPENAI_PORT, "127.0.0.1", () => {
  console.log(`fake OpenAI listening on :${FAKE_OPENAI_PORT}`);
});
