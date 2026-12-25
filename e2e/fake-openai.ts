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
// - a polish prompt's draft comes back as `${POLISHED_PREFIX}${draft}`.
//
// Run it with `bun e2e/fake-openai.ts`; GET /health answers once it is up.
import { createServer } from "node:http";
import {
  FAKE_OPENAI_PORT,
  FAKE_MODEL_FAIL_MARKER,
  POLISHED_PREFIX,
  SUMMARY_PREFIX,
  TEST_OPENAI_API_KEY,
} from "./openai-env";

/** The prompt's text, from a Responses API request body. */
function promptOf(body: unknown): string {
  const input = (body as { input?: { content?: unknown }[] }).input ?? [];
  return input
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .map((part: { text?: string }) => part.text ?? "")
    .join("\n");
}

/** What the fake model "writes" for a prompt. */
function answerTo(prompt: string): string {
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
    if (prompt.includes(FAKE_MODEL_FAIL_MARKER)) {
      return send(500, { error: { message: "fake model failure" } });
    }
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
          content: [{ type: "output_text", text: answerTo(prompt), annotations: [] }],
        },
      ],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    });
  });
});

// Loopback only: nothing off this machine needs (or should reach) the fake.
server.listen(FAKE_OPENAI_PORT, "127.0.0.1", () => {
  console.log(`fake OpenAI listening on :${FAKE_OPENAI_PORT}`);
});
