/**
 * The roles a staff account can hold. The single source of truth for both the
 * client's role picker and the server's column: server/src/schemas.ts asserts at
 * compile time that this matches Prisma's Role enum.
 */
export const ROLES = ["admin", "agent"] as const;

export type UserRole = (typeof ROLES)[number];

/**
 * The roles by name, so code that means one particular role says `Role.admin`
 * rather than repeating the string. The `satisfies` clause keeps it exhaustive
 * and exact: a role added to ROLES fails to compile here until it is listed.
 */
export const Role = {
  admin: "admin",
  agent: "agent",
} as const satisfies { [R in UserRole]: R };

/**
 * Whether a user may be soft-deleted. Admin accounts never can — which also
 * rules out an admin deleting themselves. The server enforces this on
 * DELETE /api/users/:id; the client uses it only to hide the delete button.
 */
export function canDeleteUser(user: { role: UserRole }): boolean {
  return user.role !== Role.admin;
}
