// The pg-boss wiring of background classification (./auto-classify.ts). What
// a job decides is pinned in classify-ticket.test.ts; that a job really is
// queued, retried and saved against Postgres, in e2e/ticket-classification.spec.ts.
// Nothing here connects to a database: pg-boss's send is spied on, and the
// worker is registered on a stand-in.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { PgBoss } from "pg-boss";
import { TicketCategory } from "core";
import {
  CLASSIFY_QUEUE,
  classifyRetryDelaySeconds,
  enqueueClassification,
  runClassificationJob,
  startClassificationWorker,
} from "./auto-classify";
import { captureErrorLog } from "./ai-test-helpers";
import type { ClassifyJobDeps } from "./classify-ticket";
import type { Prisma } from "./generated/prisma/client";
import { STOP_TIMEOUT_MS, boss, stopJobs } from "./jobs";

const errorLog = captureErrorLog();
const saved = { key: process.env.OPENAI_API_KEY, delay: process.env.CLASSIFY_RETRY_DELAY_SECONDS };
afterEach(() => {
  process.env.OPENAI_API_KEY = saved.key;
  process.env.CLASSIFY_RETRY_DELAY_SECONDS = saved.delay;
});

const JOB = { ticketId: 12, messageId: "first@example.com" };
/** A stand-in for Prisma's transaction client; fromPrisma only wraps it. */
const tx = { $queryRawUnsafe: async () => [] } as unknown as Prisma.TransactionClient;

describe("enqueueClassification", () => {
  let send: ReturnType<typeof spyOn>;
  beforeEach(() => {
    send = spyOn(boss, "send").mockResolvedValue("job-id");
  });
  afterEach(() => send.mockRestore());

  test("queues the job in the transaction it is given", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    await enqueueClassification(tx, JOB);
    expect(send).toHaveBeenCalledTimes(1);
    const [queue, data, options] = send.mock.calls[0]!;
    expect([queue, data]).toEqual([CLASSIFY_QUEUE, JOB]);
    expect(typeof (options as { db: { executeSql: unknown } }).db.executeSql).toBe("function");
  });

  // One module-level warning per process, so both cases share this test.
  // The warning is said once per process, so the queue and the worker share
  // this test: a job queued before the key went away completes without a
  // model call or a retry, rather than failing silently.
  test("without OPENAI_API_KEY queues nothing, runs a queued job as not configured, and says so once", async () => {
    process.env.OPENAI_API_KEY = " ";
    await enqueueClassification(tx, JOB);
    await enqueueClassification(tx, JOB);
    expect(send).not.toHaveBeenCalled();

    const touched: string[] = [];
    const deps: ClassifyJobDeps = {
      load: async () => (touched.push("load"), null),
      classify: async () => (touched.push("classify"), null),
      save: async () => (touched.push("save"), false),
    };
    expect(await runClassificationJob(JOB, undefined, deps)).toBe("not configured");
    expect(touched).toEqual([]);
    expect(errorLog()).toBe("[classify] OPENAI_API_KEY is not set: new tickets are not classified");
  });
});

describe("runClassificationJob", () => {
  test("with a key runs the job, handing its stop signal to the model call", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    const signal = new AbortController().signal;
    const given: (AbortSignal | undefined)[] = [];
    const deps: ClassifyJobDeps = {
      load: async () => ({
        subject: "s",
        category: null,
        updatedAt: new Date(0),
        firstMessage: { messageId: JOB.messageId, bodyText: "b", bodyHtml: null },
      }),
      classify: async (_input, s) => (given.push(s), TicketCategory.general_question),
      save: async () => true,
    };
    expect(await runClassificationJob(JOB, signal, deps)).toBe("classified");
    expect(given).toEqual([signal]);
  });
});

describe("stopJobs", () => {
  // Short enough to finish before a host kills the process (Docker: 10 s);
  // a job mid-call has its signal aborted, so it doesn't need longer.
  test("stops gracefully within STOP_TIMEOUT_MS, 5 s", async () => {
    const stop = spyOn(boss, "stop").mockResolvedValue(undefined);
    try {
      await stopJobs();
      expect(stop).toHaveBeenCalledWith({ graceful: true, timeout: STOP_TIMEOUT_MS });
      expect(STOP_TIMEOUT_MS).toBe(5_000);
    } finally {
      stop.mockRestore();
    }
  });
});

describe("startClassificationWorker", () => {
  /** Registers the worker on a stand-in for pg-boss and returns what it was asked. */
  async function register() {
    const calls: Record<string, unknown[][]> = { createQueue: [], updateQueue: [], work: [] };
    const fake = Object.fromEntries(
      Object.keys(calls).map((name) => [name, async (...args: unknown[]) => void calls[name]!.push(args)]),
    ) as unknown as PgBoss;
    await startClassificationWorker(fake);
    return calls;
  }

  test("sets up the queue's retries and expiry, on a new queue and an existing one", async () => {
    delete process.env.CLASSIFY_RETRY_DELAY_SECONDS;
    const calls = await register();
    const retries = { retryLimit: 2, retryDelay: 30, retryBackoff: true, expireInSeconds: 60 };
    expect(calls.createQueue).toEqual([[CLASSIFY_QUEUE, { ...retries, notify: true }]]);
    expect(calls.updateQueue).toEqual([[CLASSIFY_QUEUE, retries]]);
  });

  // burstWhenBatchFull: without it a worker waits for its next poll (30 s
  // while NOTIFY is on) after every job, and a backlog crawls.
  test("runs two jobs at a time and fetches the next as soon as one is done", async () => {
    const calls = await register();
    expect(calls.work).toHaveLength(1);
    const [queue, options, handler] = calls.work[0]!;
    expect(queue).toBe(CLASSIFY_QUEUE);
    expect(options).toEqual({
      localConcurrency: 2,
      burstWhenBatchFull: true,
      notifyPollingIntervalSeconds: 5,
      pollingIntervalSeconds: 0.5,
    });
    expect(typeof handler).toBe("function");
  });
});

describe("classifyRetryDelaySeconds", () => {
  test("is CLASSIFY_RETRY_DELAY_SECONDS when it is a whole number of at least 1, else 30", () => {
    const cases: [string | undefined, number][] = [
      [undefined, 30],
      ["1", 1],
      ["45", 45],
      ["0", 30],
      ["-5", 30],
      ["1.5", 30],
      ["soon", 30],
      ["", 30],
    ];
    for (const [value, expected] of cases) {
      if (value === undefined) delete process.env.CLASSIFY_RETRY_DELAY_SECONDS;
      else process.env.CLASSIFY_RETRY_DELAY_SECONDS = value;
      expect(classifyRetryDelaySeconds(), String(value)).toBe(expected);
    }
  });
});
