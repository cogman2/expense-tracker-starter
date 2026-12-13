import { expect, test } from "@playwright/test";
import { Role, type UserRole } from "core";
import { SERVER_URL, adminCookie } from "./api-helpers";
import { ADMIN, AGENT, loginAndWaitForHome } from "./auth-helpers";
import { uid } from "./inbound-helpers";

const PASSWORD = "password123";

async function createThrowawayUser(role: UserRole, cookie: string) {
  const tag = uid();
  const email = `${role}-${tag}@example.com`;
  const res = await fetch(`${SERVER_URL}/api/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ name: `Throwaway ${tag}`, email, password: PASSWORD, role }),
  });
  expect(res.status).toBe(201);
  const { user } = (await res.json()) as { user: { id: string; name: string } };
  return { id: user.id, name: user.name, email };
}

// Covers client/src/RequireAdmin.tsx (the client-side authorization guard for
// the admin-only /users section). Server-side enforcement lives in
// server/src/require-auth.ts and is exercised separately in api-auth.spec.ts.
test.describe("Authorization (RequireAdmin)", () => {
  test("admin can load /users", async ({ page }) => {
    await loginAndWaitForHome(page, ADMIN.email, ADMIN.password);

    await page.goto("/users");

    await expect(page).toHaveURL("/users");
    await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
  });

  test("agent visiting /users is redirected to /", async ({ page }) => {
    await loginAndWaitForHome(page, AGENT.email, AGENT.password);

    await page.goto("/users");

    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("heading", { name: "Helpdesk" }),
    ).toBeVisible();
  });

  test("unauthenticated visit to /users redirects to /login", async ({
    page,
  }) => {
    await page.goto("/users");

    await expect(page).toHaveURL("/login");
  });

  test("an agent who signs in after being redirected from /users still cannot reach it", async ({
    page,
  }) => {
    // Direct, deep-link style navigation straight to the admin route.
    await page.goto("/users");
    await expect(page).toHaveURL("/login");

    await page.getByLabel("Email").fill(AGENT.email);
    await page.getByLabel("Password").fill(AGENT.password);
    await page.getByRole("button", { name: "Sign in" }).click();

    // LoginPage always navigates to "/" on success (it doesn't preserve the
    // originally requested URL), and RequireAdmin then confirms the agent
    // still can't reach /users directly.
    await expect(page).toHaveURL("/");

    await page.goto("/users");
    await expect(page).toHaveURL("/");
  });

  test("an admin demoted while signed in is sent home, without the Users link, on their next admin request", async ({
    page,
  }) => {
    const cookie = await adminCookie();
    const user = await createThrowawayUser(Role.admin, cookie);
    await loginAndWaitForHome(page, user.email, PASSWORD);
    const usersLink = page.getByRole("link", { name: "Users" });
    await expect(usersLink).toBeVisible();

    // Demote behind the open tab's back; no reload or refocus.
    const res = await fetch(`${SERVER_URL}/api/users/${user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ name: user.name, email: user.email, role: Role.agent }),
    });
    expect(res.status).toBe(200);

    // The stale session still shows the link; the 403 should trigger a refetch.
    await usersLink.click();

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { name: "Helpdesk" })).toBeVisible();
    await expect(usersLink).toHaveCount(0);
    await expect(page.getByText("Create user")).toHaveCount(0);
    await expect(page.getByText("Could not load users.")).toHaveCount(0);
  });

  test("a user whose session is revoked is sent to /login on their next API request", async ({
    page,
  }) => {
    const cookie = await adminCookie();
    const user = await createThrowawayUser(Role.agent, cookie);
    await loginAndWaitForHome(page, user.email, PASSWORD);

    // Deleting a user revokes all their sessions.
    const res = await fetch(`${SERVER_URL}/api/users/${user.id}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    expect(res.ok).toBe(true);

    // Client-side navigation: fetches /api/tickets and gets a 401.
    await page.getByRole("link", { name: "Tickets" }).click();

    await expect(page).toHaveURL("/login");
  });
});
