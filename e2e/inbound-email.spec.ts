import { expect, test } from "@playwright/test";
import { INBOUND_MAX_RECIPIENTS, MESSAGE_ID_MAX_LENGTH } from "core";
import { buildEmail, createTicket, post, uid } from "./inbound-helpers";
import { TEST_SUPPORT_EMAIL } from "./webhook-env";

// Covers POST /api/webhooks/inbound-email (server/src/routes/webhooks.ts) at the
// HTTP level: what the response says. What gets stored — and most threading,
// duplicate and reopen behavior — is asserted against the database in
// e2e/inbound-storage.spec.ts; the secret, malformed and oversized bodies in
// e2e/error-responses.spec.ts.
//
// NOTE on tooling: like the other API specs (see e2e/user-editing.spec.ts),
// these use the runtime's native `fetch()` rather than Playwright's `request`
// fixture, which is unreliable under `bun run test:e2e`.

test.describe("inbound email webhook: validation and limits", () => {
  // One case is enough here: it proves the route answers with the schema's own
  // message. The rules themselves are unit-tested in core/src/schemas/tickets.test.ts.
  test("rejects a body without messageId with 400 and the schema message", async () => {
    const { messageId: _omitted, ...withoutId } = buildEmail();
    const res = await post(withoutId);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "messageId is required" });
  });

  test("rejects a messageId over the Message-ID limit with 400 and the exact message", async () => {
    const res = await post(buildEmail({ messageId: "m".repeat(MESSAGE_ID_MAX_LENGTH + 1) }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: `messageId must be at most ${MESSAGE_ID_MAX_LENGTH} characters`,
    });
  });

  test("rejects more recipients than allowed with 400 and the exact message", async () => {
    const to = Array.from({ length: INBOUND_MAX_RECIPIENTS + 1 }, (_, i) => `r${i}-${uid()}@example.com`);
    const res = await post(buildEmail({ to }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: `to must list at most ${INBOUND_MAX_RECIPIENTS} addresses`,
    });
  });

  test("rejects a non-boolean senderAuthenticated with 400", async () => {
    const res = await post(buildEmail({ senderAuthenticated: "yes" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "senderAuthenticated must be true or false" });
  });

  test("accepts a body over the global 100 KB limit (route allows 5 MB)", async () => {
    const res = await post(buildEmail({ text: "x".repeat(300 * 1024) }));
    expect(res.status).toBe(201);
    expect(((await res.json()) as { outcome: string }).outcome).toBe("created");
  });
});

test.describe("inbound email webhook: threading", () => {
  test("a [Ticket #N] email from a different sender creates a new ticket", async () => {
    const { ticketId } = await createTicket();
    const res = await post(buildEmail({ subject: `Re: hi [Ticket #${ticketId}]` }));
    expect(res.status).toBe(201);
    const json = (await res.json()) as { ticketId: number; outcome: string };
    expect(json.outcome).toBe("created");
    expect(json.ticketId).not.toBe(ticketId);
  });

  test("an In-Reply-To reply from a different address creates a new ticket", async () => {
    const { email, ticketId } = await createTicket();
    const res = await post(buildEmail({ inReplyTo: `<${email.messageId}>` }));
    expect(res.status).toBe(201);
    const json = (await res.json()) as { ticketId: number; outcome: string };
    expect(json.outcome).toBe("created");
    expect(json.ticketId).not.toBe(ticketId);
  });

  test("a References reply from a different address creates a new ticket", async () => {
    const { email, ticketId } = await createTicket();
    const res = await post(buildEmail({ references: [`<${email.messageId}>`] }));
    expect(res.status).toBe(201);
    const json = (await res.json()) as { ticketId: number; outcome: string };
    expect(json.outcome).toBe("created");
    expect(json.ticketId).not.toBe(ticketId);
  });

  test("a reply via References only is appended", async () => {
    const { email, ticketId } = await createTicket();
    const res = await post(
      buildEmail({
        from: email.from,
        references: [`<unrelated-${uid()}@mail.test>`, `<${email.messageId}>`],
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ticketId, outcome: "appended" });
  });
});

test.describe("inbound email webhook: recipients", () => {
  // A mail client may upper-case the support address, and real mail is often
  // sent to several people: support in either form must still make a ticket.
  test("support in mixed case among several recipients is accepted", async () => {
    const res = await post(
      buildEmail({ to: ["someone-else@example.com", TEST_SUPPORT_EMAIL.toUpperCase()] }),
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as { outcome: string }).outcome).toBe("created");
  });
});
