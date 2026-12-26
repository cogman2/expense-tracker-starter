// Background jobs, kept in Postgres by pg-boss: in the app's own database, in
// a schema of their own ("pgboss", created on first start; Prisma only manages
// "public"). Jobs survive restarts, failed ones are retried, and a job can be
// created in the same transaction as the rows it is about (fromPrisma), so the
// two are saved, or rolled back, together.
//
// This module only owns the instance; each job type registers its queue and
// worker through startJobs (src/index.ts), e.g. ./auto-classify.ts.
import { PgBoss } from "pg-boss";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set — see server/.env.example");
}

export const boss = new PgBoss({ connectionString, schema: "pgboss" });

// Required: without a listener, an error pg-boss emits would crash the process.
// The name and message only, which never carry job data.
boss.on("error", (err) => console.error(`[jobs] ${err.name}: ${err.message}`));

/** Sets up one job type once pg-boss has started: its queue and its worker. */
export type JobRegistration = (boss: PgBoss) => Promise<void>;

/**
 * Starts pg-boss (creating or migrating its schema) and every job type. Awaited
 * before the server listens, so a server that can't reach its queue doesn't
 * start taking email it couldn't queue work for.
 */
export async function startJobs(...registrations: JobRegistration[]): Promise<void> {
  await boss.start();
  for (const register of registrations) await register(boss);
}

/**
 * Stops the workers, giving a running job up to 5 s to finish. Each job's
 * signal is aborted on stop, which ends its model call at once, so a job
 * mid-call fails quickly and is retried after the restart; the short wait
 * fits inside what hosts allow before they kill the process (Docker: 10 s).
 */
export const STOP_TIMEOUT_MS = 5_000;

export function stopJobs(): Promise<void> {
  return boss.stop({ graceful: true, timeout: STOP_TIMEOUT_MS });
}
