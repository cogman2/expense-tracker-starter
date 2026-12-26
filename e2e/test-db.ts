import path from "node:path";
import dotenv from "dotenv";

// Load server/.env (gitignored) so DATABASE_URL / TEST_DATABASE_URL are
// available when Playwright runs from the repo root. dotenv does not override
// variables already present in the environment (e.g. injected by CI), so an
// explicit override always wins.
dotenv.config({ path: path.resolve(process.cwd(), "server/.env") });

/**
 * Connection string for the isolated end-to-end test database.
 *
 * Prefers an explicit `TEST_DATABASE_URL`; otherwise derives one from
 * `DATABASE_URL` by appending a `_test` suffix to the database name — so the
 * e2e suite never touches the development/production database.
 */
export function resolveTestDatabaseUrl(): string {
  const explicit = process.env.TEST_DATABASE_URL?.trim();
  if (explicit) return explicit;

  const base = process.env.DATABASE_URL?.trim();
  if (!base) {
    throw new Error(
      "Neither TEST_DATABASE_URL nor DATABASE_URL is set. Add them to server/.env " +
        "(see server/.env.example).",
    );
  }

  const url = new URL(base);
  const name = url.pathname.replace(/^\//, "").replace(/\/$/, "");
  url.pathname = `/${name}_test`;
  return url.toString();
}

export const TEST_DATABASE_URL = resolveTestDatabaseUrl();

/**
 * Safety guard for destructive operations (the suite truncates the database):
 * it must be on this machine and have "test" as a word of its name (the same
 * rule as server/prisma/db-guards.ts), so the real database, or a remote one
 * that happens to be called *test*, can never be wiped by mistake.
 */
export function assertIsTestDatabase(url: string): void {
  const { hostname, pathname } = new URL(url);
  const dbName = pathname.replace(/^\//, "");
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);
  if (!local || !/(^|[_-])test($|[_-])/i.test(dbName)) {
    throw new Error(
      `Refusing to use "${dbName}" on ${hostname} as the test database — it must be a ` +
        `local database with "test" as a word of its name (e.g. helpdesk_test). ` +
        `Point TEST_DATABASE_URL at a dedicated database.`,
    );
  }
}

/** Redact the password when logging a connection string. */
export function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = "***";
    return u.toString();
  } catch {
    return url;
  }
}
