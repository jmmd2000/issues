import { describe, it, expect } from "vitest";
import { render } from "vitest-browser-svelte";
import type { TicketOutline } from "@issues/api";
import OverviewGroup from "./OverviewGroup.svelte";

const todo = { id: "todo", name: "Todo", category: "backlog" as const, position: 0 };

function makeTicket(number: number, parentNumber: number | null = null): TicketOutline {
  return { number, title: `Ticket ${number}`, priority: "medium", status: todo, labels: [], parentNumber, updatedAt: "2026-12-01T10:00:00.000Z" };
}

describe("OverviewGroup", () => {
  it("fades the cells outside the lit tickets and keeps the lit ones at full strength", async () => {
    const tickets = [makeTicket(1), makeTicket(2, 1), makeTicket(3)];

    const screen = await render(OverviewGroup, {
      group: { status: todo, tickets },
      projectKey: "DOCS",
      pointedTicket: tickets[1],
      pointedParent: tickets[0],
      litNumbers: new Set([1, 2]),
    });

    await expect.element(screen.getByRole("link", { name: /DOCS-3,/ })).toHaveAttribute("data-fade", "true");
    await expect.element(screen.getByRole("link", { name: /DOCS-1,/ })).not.toHaveAttribute("data-fade");
    await expect.element(screen.getByRole("link", { name: /DOCS-2,/ })).not.toHaveAttribute("data-fade");
  });

  it("fades nothing when no tickets are lit", async () => {
    const tickets = [makeTicket(1), makeTicket(2)];

    const screen = await render(OverviewGroup, { group: { status: todo, tickets }, projectKey: "DOCS", pointedTicket: tickets[0], litNumbers: null });

    await expect.element(screen.getByRole("link", { name: /DOCS-2,/ })).not.toHaveAttribute("data-fade");
  });

  it("fades the cells without the highlighted label", async () => {
    const bug = { id: "bug", name: "Bug", colour: "#ff0000" };
    const tickets = [{ ...makeTicket(1), labels: [bug] }, makeTicket(2)];

    const screen = await render(OverviewGroup, { group: { status: todo, tickets }, projectKey: "DOCS", highlightLabel: "Bug" });

    await expect.element(screen.getByRole("link", { name: /DOCS-1,/ })).not.toHaveAttribute("data-fade");
    await expect.element(screen.getByRole("link", { name: /DOCS-2,/ })).toHaveAttribute("data-fade", "true");
  });
});
