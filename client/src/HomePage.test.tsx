import { afterEach, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { Role } from "core";
import {
  authClientMock,
  renderComponent,
  setSession,
  unmountAll,
} from "./testUtils";
import { respondWith, restoreHttp } from "./testHttp";

mock.module("./auth-client", authClientMock);

const { HomePage } = await import("./HomePage");

// HomePage calls useNavigate (for sign-out), so it needs a router around it.
const render = () =>
  renderComponent(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );

afterEach(async () => {
  await unmountAll();
  restoreHttp();
});

describe("HomePage server status", () => {
  test("renders the health payload when the request succeeds", async () => {
    setSession({ user: { role: Role.admin, name: "Admin" } });
    respondWith(200, {
      status: "ok",
      service: "helpdesk-server",
      timestamp: "2024-01-01T00:00:00.000Z",
    });

    const text = (await render()).textContent ?? "";

    expect(text).toContain("Server status:");
    expect(text).toContain("ok");
    expect(text).toContain("helpdesk-server");
    expect(text).toContain("2024-01-01T00:00:00.000Z");
    expect(text).not.toContain("Server error:");
  });

  test("renders an error instead of health data when the request fails", async () => {
    // The migration's behaviour change: under fetch this 500's JSON body was
    // rendered as if the server were healthy, because nothing checked res.ok.
    setSession({ user: { role: Role.admin, name: "Admin" } });
    respondWith(500, { status: "ok", service: "lying", timestamp: "" });

    const text = (await render()).textContent ?? "";

    expect(text).toContain("Server error:");
    expect(text).toContain("Request failed with status code 500");
    expect(text).not.toContain("Server status:");
    expect(text).not.toContain("lying");
  });
});

/** HomePage with stub pages behind its links, so a click can be followed. */
const renderWithRoutes = () =>
  renderComponent(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/tickets" element={<p>tickets page</p>} />
        <Route path="/users" element={<p>users page</p>} />
      </Routes>
    </MemoryRouter>,
  );

const navLink = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll("nav a")].find((a) => a.textContent === name) as
    | HTMLAnchorElement
    | undefined;

describe("HomePage navigation", () => {
  test("an admin gets a Users link that navigates to /users", async () => {
    setSession({ user: { role: Role.admin, name: "Admin" } });
    respondWith(200, { status: "ok", service: "helpdesk-server", timestamp: "" });

    const container = await renderWithRoutes();
    const link = navLink(container, "Users");
    expect(link).toBeDefined();
    await act(async () => link!.click());

    expect(container.textContent).toContain("users page");
  });

  test("an agent gets no Users link (the route would refuse them)", async () => {
    setSession({ user: { role: Role.agent, name: "Agent" } });
    respondWith(200, { status: "ok", service: "helpdesk-server", timestamp: "" });

    const container = await renderWithRoutes();

    expect(navLink(container, "Tickets")).toBeDefined();
    expect(navLink(container, "Users")).toBeUndefined();
  });

  test("the Tickets link navigates to /tickets", async () => {
    setSession({ user: { role: Role.agent, name: "Agent" } });
    respondWith(200, { status: "ok", service: "helpdesk-server", timestamp: "" });

    // A stub stands in for the real page: this checks the link's route, not
    // TicketsPage (covered by TicketsPage.test.tsx).
    const container = await renderWithRoutes();

    const link = navLink(container, "Tickets");
    expect(link).toBeDefined();
    await act(async () => link!.click());

    expect(container.textContent).toContain("tickets page");
  });
});
