// The pure rules of inbound email handling: no database, no HTTP, so they are
// unit-tested directly (inbound-rules.test.ts).

// "[Ticket #42]" anywhere in the subject, as outbound replies will write it.
const TICKET_TOKEN = /\[Ticket #(\d+)\]/i;

/** The ticket number in a subject's `[Ticket #N]` token, or null if none. */
export function parseTicketToken(subject: string): number | null {
  const match = TICKET_TOKEN.exec(subject);
  if (!match) return null;
  const id = Number(match[1]);
  // Ticket ids are Postgres INTs; anything larger cannot exist.
  return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}

/** Whether the support address is among the recipients (case-insensitive). */
export function isForSupport(to: string[], supportAddress: string): boolean {
  const wanted = supportAddress.trim().toLowerCase();
  return wanted !== "" && to.some((address) => address.toLowerCase() === wanted);
}

/**
 * The configured support address, or null when there is none. Blank or
 * whitespace-only counts as none: it would otherwise pass a truthiness check and
 * then match no recipient, silently ignoring every email.
 */
export function supportAddressFrom(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const address = env.SUPPORT_EMAIL_ADDRESS?.trim().toLowerCase();
  return address ? address : null;
}

// Prisma errors that mean this email's data can never be stored (a value too
// long or out of range for its column, an invalid value), so retrying it can
// never succeed. Anything else (the database down, a deadlock) may pass later.
const PERMANENT_PRISMA_CODES = new Set(["P2000", "P2006", "P2007", "P2011", "P2020"]);

/**
 * How the webhook answers a failed ingest: 422 when the email can never be
 * stored, so the provider stops retrying it, and 500 when a retry may work.
 */
export function ingestFailureStatus(err: unknown): 422 | 500 {
  if (!(err instanceof Error)) return 500;
  // By name and code rather than instanceof, so this stays free of the
  // generated client (and so unit-testable without a database).
  if (err.name === "PrismaClientValidationError") return 422;
  const code = (err as { code?: unknown }).code;
  if (err.name === "PrismaClientKnownRequestError" && typeof code === "string") {
    return PERMANENT_PRISMA_CODES.has(code) ? 422 : 500;
  }
  return 500;
}

/**
 * A log line for a failed ingest that names the error without its message,
 * which for a Prisma error can quote the email's content (customer PII).
 */
export function ingestFailureSummary(err: unknown): string {
  if (!(err instanceof Error)) return typeof err;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" ? `${err.name} ${code}` : err.name;
}
