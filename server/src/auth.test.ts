import { describe, expect, test } from "bun:test";
import { MIN_AUTH_SECRET_LENGTH, authSecretFrom } from "./auth";

// Unset or short, Better Auth would fall back to its public default secret
// outside NODE_ENV=production; the server refuses to start instead.
describe("authSecretFrom", () => {
  test("refuses a missing, blank or short secret", () => {
    for (const value of [undefined, "", "   ", "x".repeat(MIN_AUTH_SECRET_LENGTH - 1)]) {
      expect(() => authSecretFrom(value), JSON.stringify(value)).toThrow(
        `BETTER_AUTH_SECRET must be set to at least ${MIN_AUTH_SECRET_LENGTH} random characters`,
      );
    }
  });

  test("accepts a secret of the minimum length or longer, trimmed", () => {
    const secret = "s".repeat(MIN_AUTH_SECRET_LENGTH);
    expect(authSecretFrom(secret)).toBe(secret);
    expect(authSecretFrom(`  ${secret}x  `)).toBe(`${secret}x`);
  });

  test("a short secret padded with spaces is still too short", () => {
    expect(() => authSecretFrom(` ${"x".repeat(MIN_AUTH_SECRET_LENGTH - 1)} `)).toThrow();
  });
});
