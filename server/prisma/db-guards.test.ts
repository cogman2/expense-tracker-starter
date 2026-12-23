import { describe, expect, test } from "bun:test";
import { isLocalDatabase, isLocalTestDatabase, parseDatabaseUrl } from "./db-guards";

const pg = (host: string, name: string) => `postgresql://u:p@${host}:5432/${name}`;

describe("isLocalTestDatabase", () => {
  test("accepts a local database with test as a word of its name", () => {
    for (const name of ["helpdesk_test", "test", "test_db", "helpdesk-test", "HELPDESK_TEST"]) {
      expect(isLocalTestDatabase(pg("localhost", name)), name).toBe(true);
    }
    expect(isLocalTestDatabase(pg("127.0.0.1", "helpdesk_test"))).toBe(true);
    expect(isLocalTestDatabase(pg("[::1]", "helpdesk_test"))).toBe(true);
  });

  test("refuses names that only contain test inside another word", () => {
    for (const name of ["latest", "contest", "attestation", "helpdesk", "testing"]) {
      expect(isLocalTestDatabase(pg("localhost", name)), name).toBe(false);
    }
  });

  test("refuses a remote database, even one named test", () => {
    expect(isLocalTestDatabase(pg("db.prod.example.com", "helpdesk_test"))).toBe(false);
    expect(isLocalTestDatabase(pg("10.0.0.5", "test"))).toBe(false);
  });

  test("refuses an empty or malformed URL", () => {
    expect(isLocalTestDatabase("")).toBe(false);
    expect(isLocalTestDatabase("not a url")).toBe(false);
  });
});

describe("isLocalDatabase", () => {
  test("is true only for this machine", () => {
    expect(isLocalDatabase(pg("localhost", "helpdesk"))).toBe(true);
    expect(isLocalDatabase(pg("db.example.com", "helpdesk"))).toBe(false);
    expect(isLocalDatabase("")).toBe(false);
  });
});

describe("parseDatabaseUrl", () => {
  test("reads the name and host", () => {
    expect(parseDatabaseUrl(pg("localhost", "helpdesk_test"))).toEqual({
      name: "helpdesk_test",
      host: "localhost",
    });
    expect(parseDatabaseUrl("nope")).toBeNull();
  });
});
