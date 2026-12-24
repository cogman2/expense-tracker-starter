import { describe, expect, test } from "bun:test";
import { canDeleteUser, Role } from "./users";

describe("canDeleteUser", () => {
  test("agents can be deleted", () => {
    expect(canDeleteUser({ role: Role.agent })).toBe(true);
  });

  test("admins cannot be deleted", () => {
    expect(canDeleteUser({ role: Role.admin })).toBe(false);
  });
});
