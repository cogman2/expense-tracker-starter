// Guards for the scripts in this folder that do something only safe on a
// throwaway database: reset-test-db.ts (truncates everything) and seed.ts
// (may create an admin with the well-known default password).

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** The database name and host in a Postgres URL, or null if it isn't one. */
export function parseDatabaseUrl(url: string): { name: string; host: string } | null {
  try {
    const parsed = new URL(url);
    return { name: parsed.pathname.replace(/^\//, "").replace(/\/$/, ""), host: parsed.hostname };
  } catch {
    return null;
  }
}

/** Whether the database lives on this machine. */
export function isLocalDatabase(url: string): boolean {
  const db = parseDatabaseUrl(url);
  return db !== null && LOCAL_HOSTS.has(db.host);
}

/**
 * Whether the URL names a dedicated local test database: "test" as a whole
 * word of the name (helpdesk_test, test, test_db; not "latest" or "contest"),
 * on this machine, so a remote database that happens to be called *test* is
 * never truncated either.
 */
export function isLocalTestDatabase(url: string): boolean {
  const db = parseDatabaseUrl(url);
  return db !== null && isLocalDatabase(url) && /(^|[_-])test($|[_-])/i.test(db.name);
}
