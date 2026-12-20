// A stand-in for OpenAI's Responses API (POST /v1/responses), so the e2e suite
// can polish replies without a key, a network or a bill. playwright.config.ts
// starts it and points the server at it with OPENAI_BASE_URL; it also sets
// OPENAI_API_KEY to TEST_OPENAI_API_KEY, which overrides any real key in
// server/.env, so a test run can never call the real API.
//
// It answers deterministically, so specs can assert the exact result:
// - a draft containing POLISH_FAIL_MARKER gets a 500, which the server turns
//   into a 502 ("could not polish the reply, try again");
// - any other draft comes back as `${POLISHED_PREFIX}${draft}`.
//
// Run it with `bun e2e/fake-openai.ts`; GET /health answers once it is up.
import { createServer } from "node:http";
import {
  FAKE_OPENAI_PORT,
  POLISHED_PREFIX,
  POLISH_FAIL_MARKER,
  TEST_OPENAI_API_KEY,
} from "./openai-env";

/** The agent's draft, from the prompt server/src/polish-reply.ts lays out. */
function draftFrom(body: unknown): string {
  const input = (body as { input?: { content?: unknown }[] }).input ?? [];
  const text = input
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .map((part: { text?: string }) => part.text ?? "")
    .join("\n");
  return /<draft>\n([\s\S]*)\n<\/draft>/.exec(text)?.[1] ?? "";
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
    const draft = draftFrom(JSON.parse(raw));
    if (draft.includes(POLISH_FAIL_MARKER)) {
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
          content: [{ type: "output_text", text: `${POLISHED_PREFIX}${draft}`, annotations: [] }],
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
