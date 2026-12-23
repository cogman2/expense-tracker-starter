import { describe, expect, test } from "bun:test";
import {
  ingestFailureStatus,
  ingestFailureSummary,
  isForSupport,
  parseTicketToken,
  supportAddressFrom,
} from "./inbound-rules";

describe("parseTicketToken", () => {
  test("reads the number from a [Ticket #N] token anywhere in the subject", () => {
    expect(parseTicketToken("Re: [Ticket #42] Can't log in")).toBe(42);
    expect(parseTicketToken("Can't log in [ticket #7]")).toBe(7);
  });

  test("returns null when there is no token", () => {
    expect(parseTicketToken("Can't log in")).toBeNull();
    expect(parseTicketToken("Ticket #42")).toBeNull();
  });

  test("rejects ids no ticket can have", () => {
    expect(parseTicketToken("[Ticket #0]")).toBeNull();
    expect(parseTicketToken("[Ticket #99999999999]")).toBeNull();
  });
});

describe("isForSupport", () => {
  test("matches the support address among the recipients, ignoring case", () => {
    expect(
      isForSupport(["sales@example.com", "support@example.com"], "Support@Example.com"),
    ).toBe(true);
  });

  test("is false when support is not a recipient", () => {
    expect(isForSupport(["sales@example.com"], "support@example.com")).toBe(false);
  });

  test("is false when no support address is configured", () => {
    expect(isForSupport(["support@example.com"], "")).toBe(false);
  });
});

describe("supportAddressFrom", () => {
  test("returns the configured address, trimmed and lowercased", () => {
    expect(supportAddressFrom({ SUPPORT_EMAIL_ADDRESS: " Support@Example.com " })).toBe(
      "support@example.com",
    );
  });

  test("treats unset, empty and whitespace-only as not configured", () => {
    expect(supportAddressFrom({})).toBeNull();
    expect(supportAddressFrom({ SUPPORT_EMAIL_ADDRESS: "" })).toBeNull();
    expect(supportAddressFrom({ SUPPORT_EMAIL_ADDRESS: "   " })).toBeNull();
  });
});

// Shaped like Prisma's errors (name, and code for known request errors).
const prismaError = (name: string, code?: string) =>
  Object.assign(new Error("Invalid value for column body_text: Hello, I'm Jane <jane@x.com>"), {
    name,
    ...(code ? { code } : {}),
  });

describe("ingestFailureStatus", () => {
  test("an email that can never be stored is a 422, so the provider stops retrying", () => {
    for (const code of ["P2000", "P2006", "P2007", "P2011", "P2020"]) {
      expect(ingestFailureStatus(prismaError("PrismaClientKnownRequestError", code)), code).toBe(422);
    }
    expect(ingestFailureStatus(prismaError("PrismaClientValidationError"))).toBe(422);
  });

  test("a failure a retry may fix is a 500", () => {
    expect(ingestFailureStatus(prismaError("PrismaClientKnownRequestError", "P2034"))).toBe(500);
    expect(ingestFailureStatus(prismaError("PrismaClientInitializationError"))).toBe(500);
    expect(ingestFailureStatus(new Error("connection reset"))).toBe(500);
    expect(ingestFailureStatus("weird")).toBe(500);
  });
});

describe("ingestFailureSummary", () => {
  test("names the error and its code, never its message", () => {
    const summary = ingestFailureSummary(prismaError("PrismaClientKnownRequestError", "P2000"));
    expect(summary).toBe("PrismaClientKnownRequestError P2000");
    expect(ingestFailureSummary(new TypeError("jane@x.com"))).toBe("TypeError");
  });
});
