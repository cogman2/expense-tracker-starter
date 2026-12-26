// Classifies each new ticket in the background (./classify-ticket.ts), wired to
// the database. routes/webhooks.ts calls enqueueClassification after it has
// answered the email provider, so OpenAI's speed (or outage) never reaches the
// webhook.
import { hasOpenAIKey } from "./ai-model";
import { prisma } from "./db";
import { classifyTicket, createClassificationQueue } from "./classify-ticket";

const queue = createClassificationQueue({
  concurrency: 2,
  // A waiting ticket is one number in memory, so this only stops a runaway
  // flood; cost follows the email that arrives, not this cap.
  maxPending: 1000,
  async run(ticketId) {
    const ticket = await prisma.ticket.findUnique({
      where: { id: ticketId },
      select: {
        subject: true,
        category: true,
        updatedAt: true,
        messages: { orderBy: { receivedAt: "asc" }, take: 1, select: { bodyText: true, bodyHtml: true } },
      },
    });
    // Gone, or already categorized by an agent: nothing to do (and no call to pay for).
    if (!ticket || ticket.category !== null) return;
    const first = ticket.messages[0];
    const category = await classifyTicket({
      ticketId,
      subject: ticket.subject,
      bodyText: first?.bodyText ?? "",
      bodyHtml: first?.bodyHtml ?? null,
    });
    // Only if nobody touched the ticket during the call: an agent who set a
    // category, or set one and cleared it again, wins. (Any other change in
    // those seconds, an assignment or a status, leaves it for an agent too.)
    await prisma.ticket.updateMany({
      where: { id: ticketId, category: null, updatedAt: ticket.updatedAt },
      data: { category },
    });
  },
});

let warnedOff = false;

/**
 * Queues a new ticket for classification. Never throws and never waits. With
 * no OPENAI_API_KEY nothing is queued (said once in the log): tickets arrive
 * uncategorized, as before.
 */
export function enqueueClassification(ticketId: number): void {
  if (!hasOpenAIKey()) {
    if (!warnedOff) {
      warnedOff = true;
      console.error("[classify] OPENAI_API_KEY is not set: new tickets are not classified");
    }
    return;
  }
  queue.add(ticketId);
}
