// Test-only OpenAI settings, shared by playwright.config.ts (which hands them to
// the server it starts), the fake API in ./fake-openai.ts, and the specs.
export const FAKE_OPENAI_PORT = 4010;
export const FAKE_OPENAI_URL = `http://127.0.0.1:${FAKE_OPENAI_PORT}`;
/** Overrides any real OPENAI_API_KEY in server/.env for the e2e server. */
export const TEST_OPENAI_API_KEY = "e2e-test-openai-key";
/** What the fake puts in front of a draft to "polish" it. */
export const POLISHED_PREFIX = "Polished: ";
/** What the fake starts a ticket "summary" with; it then counts the entries it was sent. */
export const SUMMARY_PREFIX = "- Summary of ";
/**
 * A prompt containing this anywhere (a draft, or a ticket's email when
 * summarizing) makes the fake answer 500, so the server answers 502.
 */
export const FAKE_MODEL_FAIL_MARKER = "[[fail-model]]";
/**
 * Fails only the first request of a prompt. Classification asks once per
 * attempt (no AI SDK retry), so its pg-boss retry succeeds.
 */
export const FAKE_MODEL_FAIL_FIRST_MARKER = "[[fail-first]]";
/** Makes the fake take FAKE_MODEL_SLOW_MS to answer, so a spec can act mid-call. */
export const FAKE_MODEL_SLOW_MARKER = "[[slow]]";
export const FAKE_MODEL_SLOW_MS = 1500;
/**
 * Put in a new ticket's email to have the fake classify it as `category`
 * (server/src/classify-ticket.ts). Without one the fake answers
 * UNCLASSIFIED_ANSWER, so the ticket stays uncategorized: every other spec's
 * tickets arrive as before.
 */
export const classifyAs = (category: string) => `[[category:${category}]]`;
/** What the fake answers an unmarked classification: no category, so none is stored. */
export const UNCLASSIFIED_ANSWER = "unsure";
