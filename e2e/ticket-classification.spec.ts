import { expect, test } from "@playwright/test";
import { TICKET_CATEGORY_LABELS, TicketCategory, type TicketDetailResponse } from "core";
import { SERVER_URL, agentCookie, patchTicket } from "./api-helpers";
import { AGENT, loginAndWaitForHome } from "./auth-helpers";
import { buildEmail, createTicket, post, uid } from "./inbound-helpers";
import { FAKE_MODEL_FAIL_MARKER, FAKE_OPENAI_URL, classifyAs } from "./openai-env";

// New tickets are classified by the model in the background, after the inbound
// webhook has answered (server/src/auto-classify.ts). The fake model
// (e2e/fake-openai.ts) answers from a classifyAs() marker in the email, and
// GET /answered tells us when it has seen a given token.

// The queue is shared by every spec's tickets (concurrency 2). The fake answers
// unmarked ones at once, so the backlog stays short, but a full run can still
// put ours behind a few: wait for the real outcome, with room to spare.
const POLL = { timeout: 15_000 };

async function categoryOf(ticketId: number, cookie: string): Promise<string | null> {
  const res = await fetch(`${SERVER_URL}/api/tickets/${ticketId}`, { headers: { Cookie: cookie } });
  expect(res.status).toBe(200);
  return ((await res.json()) as TicketDetailResponse).ticket.category;
}

async function modelAnswered(token: string): Promise<boolean> {
  const res = await fetch(`${FAKE_OPENAI_URL}/answered?text=${encodeURIComponent(token)}`);
  return ((await res.json()) as { answered: boolean }).answered;
}

/** A new ticket whose email carries a unique token plus any extra text. */
async function newTicket(extra: string) {
  const token = `tok-${uid()}`;
  const { email, ticketId } = await createTicket({ text: `Please help ${token} ${extra}` });
  return { email, ticketId, token };
}

/** Sync point: a fresh classifiable ticket whose category has been set by the model. */
async function waitForQueueToDrain(cookie: string) {
  const { ticketId } = await newTicket(classifyAs(TicketCategory.general_question));
  await expect.poll(() => categoryOf(ticketId, cookie), POLL).toBe(TicketCategory.general_question);
}

test.describe("background ticket classification", () => {
  test("a new ticket is classified after the webhook answers, and the category is shown", async ({
    page,
  }) => {
    const cookie = await agentCookie();
    const email = buildEmail({ text: `Refund me ${classifyAs(TicketCategory.refund_request)}` });
    const res = await post(email);
    expect(res.status).toBe(201);
    const { ticketId, outcome } = (await res.json()) as { ticketId: number; outcome: string };
    expect(outcome).toBe("created");

    await expect.poll(() => categoryOf(ticketId, cookie), POLL).toBe(TicketCategory.refund_request);

    await loginAndWaitForHome(page, AGENT.email, AGENT.password);
    await page.goto(`/tickets/${ticketId}`);
    await expect(page.getByLabel("Category")).toHaveValue(TicketCategory.refund_request);
    await expect(page.getByLabel("Category").locator("option:checked")).toHaveText(
      TICKET_CATEGORY_LABELS.refund_request,
    );
  });

  test("a ticket the model cannot classify stays uncategorized", async () => {
    const cookie = await agentCookie();
    const noMarker = await newTicket("no category marker here");
    const failing = await newTicket(`${FAKE_MODEL_FAIL_MARKER} ${classifyAs(TicketCategory.refund_request)}`);

    await expect.poll(() => modelAnswered(noMarker.token), POLL).toBe(true);
    await expect.poll(() => modelAnswered(failing.token), POLL).toBe(true);
    // Let the queue (including the one retry of a failed call) finish.
    await waitForQueueToDrain(cookie);

    expect(await categoryOf(noMarker.ticketId, cookie)).toBeNull();
    expect(await categoryOf(failing.ticketId, cookie)).toBeNull();
  });

  test("a category the agent sets is never overwritten by the model", async () => {
    const cookie = await agentCookie();
    const { ticketId } = await newTicket(classifyAs(TicketCategory.refund_request));

    // Whether the model ran before or after this, the agent's choice must be the end state.
    const patched = await patchTicket(ticketId, { category: TicketCategory.general_question }, cookie);
    expect(patched.status).toBe(200);

    await waitForQueueToDrain(cookie);
    expect(await categoryOf(ticketId, cookie)).toBe(TicketCategory.general_question);
  });

  test("an agent's change to a classified ticket sticks", async () => {
    const cookie = await agentCookie();
    const { ticketId } = await newTicket(classifyAs(TicketCategory.refund_request));
    await expect.poll(() => categoryOf(ticketId, cookie), POLL).toBe(TicketCategory.refund_request);

    const patched = await patchTicket(ticketId, { category: TicketCategory.general_question }, cookie);
    expect(patched.status).toBe(200);

    await waitForQueueToDrain(cookie);
    expect(await categoryOf(ticketId, cookie)).toBe(TicketCategory.general_question);
  });

  test("an email appended to a classified ticket is not classified and changes nothing", async () => {
    const cookie = await agentCookie();
    const { email, ticketId } = await newTicket(classifyAs(TicketCategory.refund_request));
    await expect.poll(() => categoryOf(ticketId, cookie), POLL).toBe(TicketCategory.refund_request);

    const appendedToken = `appended-${uid()}`;
    const res = await post(
      buildEmail({
        from: email.from,
        references: [`<${email.messageId}>`],
        text: `Follow-up ${appendedToken} ${classifyAs(TicketCategory.technical_question)}`,
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ticketId, outcome: "appended" });

    await waitForQueueToDrain(cookie);
    expect(await modelAnswered(appendedToken)).toBe(false);
    expect(await categoryOf(ticketId, cookie)).toBe(TicketCategory.refund_request);
  });
});
