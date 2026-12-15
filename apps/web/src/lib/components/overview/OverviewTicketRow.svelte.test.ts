import { describe, it, expect } from "vitest";
import { render } from "vitest-browser-svelte";
import type { TicketOutline } from "@issues/api";
import OverviewTicketRow from "./OverviewTicketRow.svelte";
import { makeStatus } from "$lib/test-utils/fixtures";

const todo = makeStatus({ id: "todo", name: "Todo", category: "backlog", position: 0 });
const ticket: TicketOutline = {
  number: 1,
  title: "Ticket 1",
  priority: "medium",
  status: { id: todo.id, name: todo.name, category: todo.category, position: todo.position },
  labels: [],
  parentNumber: null,
  updatedAt: "2026-12-01T10:00:00.000Z",
};

describe("OverviewTicketRow", () => {
  it("gives a viewer who may not edit no way to change the status", async () => {
    const screen = await render(OverviewTicketRow, { ticket, projectKey: "DOCS", href: "/overview?project=DOCS&ticket=1", statuses: [todo], canEdit: false });

    expect(screen.container.querySelector("button")).toBeNull();
  });

  it("gives an editor a status picker", async () => {
    const screen = await render(OverviewTicketRow, { ticket, projectKey: "DOCS", href: "/overview?project=DOCS&ticket=1", statuses: [todo], canEdit: true });

    await expect.element(screen.getByRole("button", { name: /DOCS-1/ })).toBeVisible();
  });
});
