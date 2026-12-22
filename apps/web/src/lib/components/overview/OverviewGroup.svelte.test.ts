import { describe, it, expect } from "vitest";
import { createRawSnippet } from "svelte";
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

  it("keeps the details of a pointed cell inside the group when the titles are long", async () => {
    const longTitle = "A ticket title that is far too long to fit beside its key on a phone";
    const tickets = [
      { ...makeTicket(1), title: longTitle },
      { ...makeTicket(2, 1), title: longTitle },
    ];

    const screen = await render(OverviewGroup, { group: { status: todo, tickets }, projectKey: "DOCS", pointedTicket: tickets[1], pointedParent: tickets[0] });
    screen.container.style.width = "360px";

    const head = screen.container.querySelector(".group-head");
    expect(head?.getBoundingClientRect().width).toBeLessThanOrEqual(360);
  });

  it("fades the cells without the highlighted label", async () => {
    const bug = { id: "bug", name: "Bug", colour: "#ff0000" };
    const tickets = [{ ...makeTicket(1), labels: [bug] }, makeTicket(2)];

    const screen = await render(OverviewGroup, { group: { status: todo, tickets }, projectKey: "DOCS", highlightLabel: "Bug" });

    await expect.element(screen.getByRole("link", { name: /DOCS-1,/ })).not.toHaveAttribute("data-fade");
    await expect.element(screen.getByRole("link", { name: /DOCS-2,/ })).toHaveAttribute("data-fade", "true");
  });

  it("draws open tickets as rows and closed tickets as lines at the tickets distance", async () => {
    const done = { id: "done", name: "Done", category: "done" as const, position: 0 };
    const closedTickets = [
      { ...makeTicket(1), status: done },
      { ...makeTicket(2), status: done },
    ];

    const openScreen = await render(OverviewGroup, { group: { status: todo, tickets: [makeTicket(3), makeTicket(4)] }, projectKey: "DOCS", distance: "tickets", canEdit: true });
    expect(openScreen.container.querySelectorAll("[data-status-ticket] button")).toHaveLength(2);

    const closedScreen = await render(OverviewGroup, { group: { status: done, tickets: closedTickets }, projectKey: "DOCS", distance: "tickets", canEdit: true });
    expect(closedScreen.container.querySelectorAll("button")).toHaveLength(0);
    expect(closedScreen.container.querySelectorAll("a")).toHaveLength(2);
  });

  it("draws the other tickets around the open ticket as lines, and leaves other groups as cells", async () => {
    const openTicket = createRawSnippet(() => ({ render: () => "<article data-testid='open-ticket'></article>" }));

    const holdingScreen = await render(OverviewGroup, {
      group: { status: todo, tickets: [makeTicket(1), makeTicket(2), makeTicket(3)] },
      projectKey: "DOCS",
      distance: "ticket",
      openTicketNumber: 2,
      openTicket,
    });
    await expect.element(holdingScreen.getByTestId("open-ticket")).toBeInTheDocument();
    expect(holdingScreen.container.querySelectorAll("a")).toHaveLength(2);
    expect(holdingScreen.container.querySelectorAll("a[aria-label]")).toHaveLength(0);
    for (const link of holdingScreen.container.querySelectorAll("a")) expect(link.getAttribute("href")).toMatch(/ticket=[13]/);

    const otherScreen = await render(OverviewGroup, { group: { status: todo, tickets: [makeTicket(4), makeTicket(5)] }, projectKey: "DOCS", distance: "ticket", openTicketNumber: 2, openTicket });
    await expect.element(otherScreen.getByRole("link", { name: /DOCS-4,/ })).toBeVisible();
    expect(otherScreen.container.querySelector("[data-testid='open-ticket']")).toBeNull();
  });
});
