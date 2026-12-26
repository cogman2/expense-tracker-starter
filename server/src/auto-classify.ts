// Classifies each new ticket in the background (./classify-ticket.ts) as a
// pg-boss job (./jobs.ts). inbound.ts queues the job in the transaction that
// creates the ticket, so the two are stored, or rolled back, together; the
// worker runs it once the webhook has answered, so OpenAI's speed (or outage)
// never reaches it. Jobs survive restarts, and a failed model call is retried.
import { fromPrisma, type PgBoss } from "pg-boss";
import { hasOpenAIKey } from "./ai-model";
import {
  classifyTicket,
  classifyTicketJob,
  type ClassifyJobData,
  type ClassifyJobDeps,
  type ClassifyJobOutcome,
} from "./classify-ticket";
import { prisma } from "./db";
import type { Prisma } from "./generated/prisma/client";
import { boss } from "./jobs";

export const CLASSIFY_QUEUE = "classify-ticket";

/** The job's reads and writes, against the app's database. */
const prismaDeps: ClassifyJobDeps = {
  async load(ticketId) {
    const ticket = await prisma.ticket.findUnique({
      where: { id: ticketId },
      select: {
        subject: true,
        category: true,
        updatedAt: true,
        messages: {
          orderBy: { receivedAt: "asc" },
          take: 1,
          select: { messageId: true, bodyText: true, bodyHtml: true },
        },
      },
    });
    if (!ticket) return null;
    const { messages, ...rest } = ticket;
    return { ...rest, firstMessage: messages[0] ?? null };
  },
  classify: (input, signal) => classifyTicket(input, undefined, signal),
  async save(ticketId, category, loadedAt) {
    // Only if nobody touched the ticket during the call: an agent who set a
    // category, or set one and cleared it again, wins. (Any other change in
    // those seconds, an assignment or a status, leaves it for an agent too.)
    const { count } = await prisma.ticket.updateMany({
      where: { id: ticketId, category: null, updatedAt: loadedAt },
      data: { category },
    });
    return count === 1;
  },
};

/**
 * Seconds before the first retry of a failed classification (later ones back
 * off from it): CLASSIFY_RETRY_DELAY_SECONDS, a whole number of at least 1, or
 * 30. The e2e suite sets 1, so it can watch a retry without waiting 30 s.
 */
export function classifyRetryDelaySeconds(): number {
  const value = Number(process.env.CLASSIFY_RETRY_DELAY_SECONDS);
  return Number.isInteger(value) && value >= 1 ? value : 30;
}

/** Creates the queue and starts its worker; passed to startJobs in src/index.ts. */
export async function startClassificationWorker(boss: PgBoss): Promise<void> {
  const options = {
    // A failed model call is retried twice, about 30 s then 60 s later by
    // default. The model call is cut off at 30 s, so a job still active after
    // 60 s belongs to a server that died mid-call: pg-boss then retries it.
    retryLimit: 2,
    retryDelay: classifyRetryDelaySeconds(),
    retryBackoff: true,
    expireInSeconds: 60,
  };
  // createQueue leaves an existing queue as it was: updateQueue applies these
  // options to it too, so a change here takes effect on the next start.
  await boss.createQueue(CLASSIFY_QUEUE, { ...options, notify: true });
  await boss.updateQueue(CLASSIFY_QUEUE, options);
  await boss.work<ClassifyJobData>(
    CLASSIFY_QUEUE,
    {
      // At most 2 model calls at once per server process.
      localConcurrency: 2,
      // An idle worker is woken by NOTIFY as a job is queued. A worker that
      // just finished one fetches again at once (burst), or a backlog would
      // drain one job per poll. The 5 s poll is the backstop, e.g. for a
      // retry coming due, which sends no NOTIFY; 0.5 s if NOTIFY is down.
      burstWhenBatchFull: true,
      notifyPollingIntervalSeconds: 5,
      pollingIntervalSeconds: 0.5,
    },
    // job.signal is aborted when the server stops (or the job expires), which
    // ends a model call still running, so shutdown never waits on OpenAI.
    async ([job]) => runClassificationJob(job!.data, job!.signal),
  );
}

let warnedOff = false;
/** Says once per process that classification is off because the key is missing. */
function warnNotConfigured() {
  if (warnedOff) return;
  warnedOff = true;
  console.error("[classify] OPENAI_API_KEY is not set: new tickets are not classified");
}

/**
 * One job, as the worker runs it. A job queued while the server had a key but
 * run after it lost it (a deploy without one) is completed as "not configured",
 * said once in the log, rather than retried into a silent failure.
 */
export async function runClassificationJob(
  data: ClassifyJobData,
  signal?: AbortSignal,
  deps: ClassifyJobDeps = prismaDeps,
): Promise<ClassifyJobOutcome | "not configured"> {
  if (!hasOpenAIKey()) {
    warnNotConfigured();
    return "not configured";
  }
  return classifyTicketJob(data, deps, signal);
}

/**
 * Queues a new ticket for classification inside `tx`, the transaction that
 * creates it. With no OPENAI_API_KEY nothing is queued (said once in the
 * log): tickets arrive uncategorized, as before.
 */
export async function enqueueClassification(tx: Prisma.TransactionClient, data: ClassifyJobData): Promise<void> {
  if (!hasOpenAIKey()) return warnNotConfigured();
  await boss.send(CLASSIFY_QUEUE, data, { db: fromPrisma(tx) });
}
