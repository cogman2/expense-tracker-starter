import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { QueryClient } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { Role, ticketListQuerySchema } from "core";
import { renderWithQuery } from "./testRender";
import { queryKeys } from "./lib/queryKeys";
import { createTestQueryClient } from "./testUtils";
import {
  fakeHttp,
  httpCalls,
  restoreHttp,
  type FakeResponse,
} from "./testHttp";
import { UsersPage } from "./UsersPage";
import type { CreateUserInput, UserRow } from "./lib/api";

// Per-test responses for the endpoints the page uses. The page runs against the
// real lib/api module — only the network underneath it is faked — so these specs
// cover getUsers/createUser/updateUser/apiErrorMessage wiring as well as the
// markup.
let onGet: () => FakeResponse;
let onPost: () => FakeResponse;
let onPatch: () => FakeResponse;
let onDelete: () => FakeResponse;

const rows: UserRow[] = [
  {
    id: "u1",
    name: "Ada Admin",
    email: "ada@example.com",
    role: Role.admin,
    createdAt: "2024-01-01T00:00:00.000Z",
  },
  {
    id: "u2",
    name: "Gene Agent",
    email: "gene@example.com",
    role: Role.agent,
    createdAt: "2024-02-02T00:00:00.000Z",
  },
];

const validInput: CreateUserInput = {
  name: "New Person",
  email: "new@example.com",
  password: "password123",
  role: Role.agent,
};

const postCalls = () => httpCalls().filter((c) => c.method === "post");
const getCalls = () => httpCalls().filter((c) => c.method === "get");
const patchCalls = () => httpCalls().filter((c) => c.method === "patch");
const deleteCalls = () => httpCalls().filter((c) => c.method === "delete");

// Skeletons are aria-hidden (components/ui/skeleton.tsx) so that they stay out
// of the accessibility tree — which also puts them out of reach of the role and
// text queries. Counting the data-slot is the one place these specs go around
// Testing Library rather than through it.
const skeletons = (container: HTMLElement) =>
  container.querySelectorAll('[data-slot="skeleton"]');

// Fills the create-user form the way a person would: typing into each field and
// picking the role, so react-hook-form's onChange validation runs for real.
async function fillForm(user: UserEvent, input: CreateUserInput) {
  // The create form's own visible labels — distinct from the row editor's
  // per-row ones, which is the point of scoping those.
  await user.type(screen.getByLabelText("Name"), input.name);
  await user.type(screen.getByLabelText("Email"), input.email);
  await user.type(screen.getByLabelText("Password"), input.password);
  await user.selectOptions(screen.getByLabelText("Role"), input.role);
}

const submit = (user: UserEvent) =>
  user.click(screen.getByRole("button", { name: "Create user" }));

// The skeleton renders a table of its own, so findByRole("table") would resolve
// on it the instant the page mounts. Waiting for a real cell first is what tells
// the two apart.
async function findLoadedTable(): Promise<HTMLElement> {
  await screen.findByRole("cell", { name: rows[0]!.name });
  return screen.getByRole("table");
}

beforeEach(() => {
  onGet = () => ({ status: 200, data: { users: [] } });
  onPost = () => ({ status: 201, data: { user: { id: "new", ...validInput } } });
  onPatch = () => ({ status: 200, data: { user: rows[0] } });
  onDelete = () => ({ status: 204 });
  fakeHttp((config) => {
    if (config.method === "post") return onPost();
    if (config.method === "patch") return onPatch();
    if (config.method === "delete") return onDelete();
    return onGet();
  });
});

afterEach(() => {
  cleanup();
  restoreHttp();
});

describe("users list", () => {
  test("shows skeleton rows while the request is in flight", async () => {
    onGet = () => ({ status: 200, pending: true });

    const { container } = renderWithQuery(<UsersPage />);

    expect(skeletons(container).length).toBeGreaterThan(0);
    expect(container.querySelector("section")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.queryByText("No users yet.")).not.toBeInTheDocument();
  });

  test("shows an empty state when there are no users", async () => {
    onGet = () => ({ status: 200, data: { users: [] } });

    const { container } = renderWithQuery(<UsersPage />);

    expect(await screen.findByText("No users yet.")).toBeInTheDocument();
    // The skeleton must clear, not linger behind the settled content.
    expect(skeletons(container)).toHaveLength(0);
  });

  test("renders a row per user", async () => {
    onGet = () => ({ status: 200, data: { users: rows } });

    const { container } = renderWithQuery(<UsersPage />);
    const table = await findLoadedTable();

    expect(skeletons(container)).toHaveLength(0);
    // Header row plus one per user.
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    for (const row of rows) {
      expect(
        within(table).getByRole("cell", { name: row.name }),
      ).toBeInTheDocument();
      expect(
        within(table).getByRole("cell", { name: row.email }),
      ).toBeInTheDocument();
      expect(
        within(table).getByRole("cell", { name: row.role }),
      ).toBeInTheDocument();
    }
  });

  test("declares identical columns while loading and once loaded", async () => {
    onGet = () => ({ status: 200, pending: true });
    const loading = renderWithQuery(<UsersPage />).container;
    const loadingColumns = loading.querySelector("colgroup")?.outerHTML;
    cleanup();

    onGet = () => ({ status: 200, data: { users: rows } });
    const loaded = renderWithQuery(<UsersPage />).container;
    await findLoadedTable();
    const loadedColumns = loaded.querySelector("colgroup")?.outerHTML;

    // The two tables share one COLUMNS definition; if someone edits one and not
    // the other, the columns resize as the skeleton gives way to data.
    expect(loadingColumns).toBeDefined();
    expect(loadedColumns).toBe(loadingColumns!);
    // table-fixed is what makes the declared widths bind instead of the browser
    // re-measuring from cell content.
    expect(loaded.querySelector("table")).toHaveClass("table-fixed");
  });

  test("shows an error message when the request is rejected", async () => {
    onGet = () => ({ status: 403, data: { error: "forbidden" } });

    renderWithQuery(<UsersPage />);

    expect(await screen.findByText("Could not load users.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

// Ticket data a user change can make stale: tickets show users by name, and a
// delete unassigns the user's tickets. Seeded so a test can see what a
// mutation invalidated.
const listKey = queryKeys.tickets.list(ticketListQuerySchema.parse({}));
const detailKey = queryKeys.tickets.detail(1);
const ticketKeys = [listKey, detailKey, queryKeys.tickets.assignees];

/** A test client holding cached ticket data. */
function seededClient(): QueryClient {
  const client = createTestQueryClient();
  // Nothing on this page observes ticket queries, and the test client's
  // gcTime: 0 would drop them at once; keep them so their state can be read.
  client.setQueryDefaults(queryKeys.tickets.all, { gcTime: Infinity });
  for (const key of ticketKeys) client.setQueryData(key, { cached: true });
  return client;
}

const invalidatedTicketKeysOf = (client: QueryClient) =>
  ticketKeys.filter((key) => client.getQueryState(key)?.isInvalidated);

describe("create user form", () => {
  test("submits the form values and refreshes the list", async () => {
    const user = userEvent.setup();
    renderWithQuery(<UsersPage />);
    await screen.findByText("No users yet.");
    expect(getCalls()).toHaveLength(1);

    await fillForm(user, validInput);
    onGet = () => ({ status: 200, data: { users: rows } });
    await submit(user);

    expect(postCalls()).toHaveLength(1);
    expect(JSON.parse(postCalls()[0]!.data as string)).toEqual(validInput);
    expect(
      await screen.findByText(`Created agent account for ${validInput.email}.`),
    ).toBeInTheDocument();
    // The list reloads in place — no page refresh (UsersPage.tsx:120).
    expect(getCalls()).toHaveLength(2);
    const table = await findLoadedTable();
    expect(within(table).getAllByRole("row")).toHaveLength(3);
  });

  test("a create refreshes the assignee picker, but no ticket list or detail", async () => {
    const user = userEvent.setup();
    const client = seededClient();
    renderWithQuery(<UsersPage />, client);
    await screen.findByText("No users yet.");

    await fillForm(user, validInput);
    await submit(user);

    await screen.findByText(`Created agent account for ${validInput.email}.`);
    // A new user is on no ticket yet; the picker must start offering them.
    expect(invalidatedTicketKeysOf(client)).toEqual([queryKeys.tickets.assignees]);
  });

  test("disables the submit button while the creation is in flight", async () => {
    const user = userEvent.setup();
    onPost = () => ({ status: 201, pending: true });

    renderWithQuery(<UsersPage />);
    await screen.findByText("No users yet.");
    await fillForm(user, validInput);
    await submit(user);

    const button = await screen.findByRole("button", { name: "Creating…" });
    expect(button).toBeDisabled();
  });

  test("surfaces the server's error message when creation fails", async () => {
    const user = userEvent.setup();
    const message = "a user with that email already exists";
    onPost = () => ({ status: 409, data: { error: message } });

    const client = seededClient();
    renderWithQuery(<UsersPage />, client);
    await screen.findByText("No users yet.");
    await fillForm(user, validInput);
    await submit(user);

    // Goes through the real apiErrorMessage against a real AxiosError.
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/Could not create/)).not.toBeInTheDocument();
    // A failed create must not claim success or reload the list.
    expect(screen.queryByText(/Created agent account/)).not.toBeInTheDocument();
    expect(getCalls()).toHaveLength(1);    expect(invalidatedTicketKeysOf(client)).toEqual([]);
  });

  test("falls back to a generic message when the failure carries no error body", async () => {
    const user = userEvent.setup();
    onPost = () => {
      throw new AxiosError("Network Error", AxiosError.ERR_NETWORK);
    };

    renderWithQuery(<UsersPage />);
    await screen.findByText("No users yet.");
    await fillForm(user, validInput);
    await submit(user);

    expect(
      await screen.findByText("Could not create the user. Please try again."),
    ).toBeInTheDocument();
  });
});

describe("edit user row", () => {
  // Every test here starts from a loaded, two-row table, with ticket data cached.
  let client: QueryClient;
  async function renderLoaded() {
    onGet = () => ({ status: 200, data: { users: rows } });
    const user = userEvent.setup();
    client = seededClient();
    renderWithQuery(<UsersPage />, client);
    await findLoadedTable();
    return user;
  }

  const openEditor = async (user: UserEvent, name: string) =>
    user.click(screen.getByRole("button", { name: `Edit ${name}` }));

  // The editor's fields are labelled per row ("Name for Ada Admin"), because a
  // bare "Name" would collide with the create form's field below the table.
  const field = (label: "Name" | "Email" | "Role", name = "Ada Admin") =>
    screen.getByLabelText(`${label} for ${name}`);
  const missingField = (label: "Name" | "Email" | "Role", name = "Ada Admin") =>
    screen.queryByLabelText(`${label} for ${name}`);

  test("opening a row replaces its cells with fields holding the current values", async () => {
    const user = await renderLoaded();

    await openEditor(user, "Ada Admin");

    expect(field("Name")).toHaveValue("Ada Admin");
    expect(field("Email")).toHaveValue("ada@example.com");
    expect(field("Role")).toHaveValue(Role.admin);
    // Only the one row opens: the other keeps its pencil and its text.
    expect(
      screen.getByRole("button", { name: "Edit Gene Agent" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("cell", { name: "gene@example.com" }),
    ).toBeInTheDocument();
    // No request yet — opening an editor is a local act.
    expect(patchCalls()).toHaveLength(0);
  });

  test("saving PATCHes the row and refreshes the list", async () => {
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");

    await user.clear(field("Name"));
    await user.type(field("Name"), "Ada Lovelace");
    await user.selectOptions(field("Role"), Role.agent);
    await user.click(screen.getByRole("button", { name: "Save Ada Admin" }));

    expect(patchCalls()).toHaveLength(1);
    expect(patchCalls()[0]!.url).toBe("/api/users/u1");
    expect(JSON.parse(patchCalls()[0]!.data as string)).toEqual({
      name: "Ada Lovelace",
      email: "ada@example.com",
      role: Role.agent,
    });
    expect(
      await screen.findByText("Saved changes to ada@example.com."),
    ).toBeInTheDocument();
    // The list reloads in place, as creation does — the PATCH response carries
    // no createdAt, so the row cannot just be patched in.
    expect(getCalls()).toHaveLength(2);
    // Editor closed.
    expect(missingField("Name")).not.toBeInTheDocument();
  });

  test("a save refreshes all ticket data, which shows users by name", async () => {
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");

    await user.clear(field("Name"));
    await user.type(field("Name"), "Ada Lovelace");
    await user.click(screen.getByRole("button", { name: "Save Ada Admin" }));

    await screen.findByText("Saved changes to ada@example.com.");
    expect(invalidatedTicketKeysOf(client)).toEqual(ticketKeys);
  });

  test("cancelling restores the row and sends nothing", async () => {
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");

    await user.clear(field("Name"));
    await user.type(field("Name"), "Discarded");
    await user.click(
      screen.getByRole("button", { name: "Cancel editing Ada Admin" }),
    );

    expect(patchCalls()).toHaveLength(0);
    expect(missingField("Name")).not.toBeInTheDocument();
    expect(
      await screen.findByRole("cell", { name: "Ada Admin" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Discarded")).not.toBeInTheDocument();
  });

  test("reopening a row after a cancelled edit shows the stored values again", async () => {
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");
    await user.clear(field("Name"));
    await user.type(field("Name"), "Discarded");
    await user.click(
      screen.getByRole("button", { name: "Cancel editing Ada Admin" }),
    );

    await openEditor(user, "Ada Admin");

    // The editor is keyed by row id, which is what resets its defaults.
    expect(field("Name")).toHaveValue("Ada Admin");
  });

  test("opening a different row loads that row's values", async () => {
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");

    await user.click(
      screen.getByRole("button", { name: "Cancel editing Ada Admin" }),
    );
    await openEditor(user, "Gene Agent");

    expect(field("Email", "Gene Agent")).toHaveValue("gene@example.com");
    expect(field("Role", "Gene Agent")).toHaveValue(Role.agent);
  });

  test("a rejected save surfaces the server's message and keeps the row open", async () => {
    const message = "a user with that email already exists";
    onPatch = () => ({ status: 409, data: { error: message } });
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");

    await user.clear(field("Email"));
    await user.type(field("Email"), "gene@example.com");
    await user.click(screen.getByRole("button", { name: "Save Ada Admin" }));

    // Goes through the real apiErrorMessage against a real AxiosError.
    expect(await screen.findByText(message)).toBeInTheDocument();
    // Still editing, so the admin can correct the value rather than retype it.
    expect(field("Email")).toBeInTheDocument();
    expect(screen.queryByText(/Saved changes/)).not.toBeInTheDocument();
    // A failed save must not refresh the list, or any ticket data.
    expect(getCalls()).toHaveLength(1);
    expect(invalidatedTicketKeysOf(client)).toEqual([]);
  });

  test("falls back to a generic message when the failure carries no error body", async () => {
    onPatch = () => {
      throw new AxiosError("Network Error", AxiosError.ERR_NETWORK);
    };
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");

    await user.click(screen.getByRole("button", { name: "Save Ada Admin" }));

    expect(
      await screen.findByText("Could not save the changes. Please try again."),
    ).toBeInTheDocument();
  });

  test("invalid input is rejected client-side, before any request", async () => {
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");

    await user.clear(field("Email"));
    await user.type(field("Email"), "not-an-email");
    await user.click(screen.getByRole("button", { name: "Save Ada Admin" }));

    // The message is the shared schema's, worded for the API (core/src/users.ts).
    expect(
      await screen.findByText("a valid email is required"),
    ).toBeInTheDocument();
    expect(patchCalls()).toHaveLength(0);
  });

  test("Escape still cancels when focus is on a button, not a field", async () => {
    // Found by driving the app: after a rejected save, focus sits on Save — the
    // moment a keyboard user is most likely to back out — so Escape cannot be
    // bound to the fields alone.
    onPatch = () => ({ status: 409, data: { error: "nope" } });
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");
    await user.click(screen.getByRole("button", { name: "Save Ada Admin" }));
    await screen.findByText("nope");

    await user.keyboard("{Escape}");

    expect(missingField("Name")).not.toBeInTheDocument();
  });

  test("Escape closes the editor and Enter saves it", async () => {
    const user = await renderLoaded();
    await openEditor(user, "Ada Admin");

    await user.keyboard("{Escape}");
    expect(missingField("Name")).not.toBeInTheDocument();
    expect(patchCalls()).toHaveLength(0);

    await openEditor(user, "Ada Admin");
    await user.type(field("Name"), "{Enter}");

    expect(patchCalls()).toHaveLength(1);
  });
});

describe("delete user", () => {
  let client: QueryClient;
  const invalidatedTicketKeys = () => invalidatedTicketKeysOf(client);

  async function renderLoaded() {
    onGet = () => ({ status: 200, data: { users: rows } });
    const user = userEvent.setup();
    client = seededClient();
    renderWithQuery(<UsersPage />, client);
    await findLoadedTable();
    return user;
  }

  const openDialog = async (user: UserEvent) => {
    await user.click(screen.getByRole("button", { name: "Delete Gene Agent" }));
    return screen.findByRole("alertdialog");
  };

  test("offers delete for agents but not for admins", async () => {
    await renderLoaded();

    expect(
      screen.getByRole("button", { name: "Delete Gene Agent" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Delete Ada Admin" }),
    ).not.toBeInTheDocument();
  });

  test("clicking delete asks for confirmation before sending anything", async () => {
    const user = await renderLoaded();

    const dialog = await openDialog(user);

    expect(within(dialog).getByText("Delete user?")).toBeInTheDocument();
    expect(within(dialog).getByText(/gene@example\.com/)).toBeInTheDocument();
    expect(deleteCalls()).toHaveLength(0);
  });

  test("cancelling closes the dialog and sends nothing", async () => {
    const user = await renderLoaded();
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(deleteCalls()).toHaveLength(0);
  });

  test("confirming DELETEs the user, closes the dialog and refreshes the list", async () => {
    const user = await renderLoaded();
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(deleteCalls()).toHaveLength(1);
    expect(deleteCalls()[0]!.url).toBe("/api/users/u2");
    expect(
      await screen.findByText("Deleted gene@example.com."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(getCalls()).toHaveLength(2);
  });

  test("a delete also refreshes ticket data, since the user's tickets are unassigned", async () => {
    const user = await renderLoaded();
    expect(invalidatedTicketKeys()).toEqual([]);
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await screen.findByText("Deleted gene@example.com.");
    expect(invalidatedTicketKeys()).toEqual(ticketKeys);
  });

  test("a rejected delete shows the server's message and keeps the dialog open", async () => {
    onDelete = () => ({
      status: 409,
      data: { error: "admin users cannot be deleted" },
    });
    const user = await renderLoaded();
    const dialog = await openDialog(user);

    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(
      await within(dialog).findByRole("alert"),
    ).toHaveTextContent("admin users cannot be deleted");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.queryByText(/^Deleted /)).not.toBeInTheDocument();
    // Nothing was deleted, so nothing was unassigned: ticket data stays fresh.
    expect(invalidatedTicketKeys()).toEqual([]);
  });
});
