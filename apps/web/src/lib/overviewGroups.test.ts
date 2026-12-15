import { describe, it, expect } from "vitest";
import type { TicketOutline } from "@issues/api";
import { statusGroups, ticketFamily } from "./overviewGroups";

const todo = { id: "todo", name: "Todo", category: "backlog" as const, position: 1 };
const backlog = { id: "backlog", name: "Backlog", category: "backlog" as const, position: 0 };
const inProgress = { id: "in-progress", name: "In Progress", category: "active" as const, position: 2 };
const inReview = { id: "in-review", name: "In Review", category: "active" as const, position: 3 };
const done = { id: "done", name: "Done", category: "done" as const, position: 4 };
const cancelled = { id: "cancelled", name: "Cancelled", category: "cancelled" as const, position: 5 };

function makeTicket(number: number, status: TicketOutline["status"], parentNumber: number | null = null): TicketOutline {
  return { number, title: `Ticket ${number}`, priority: "medium", status, labels: [], parentNumber, updatedAt: "2026-12-01T10:00:00.000Z" };
}

describe("statusGroups", () => {
  it("orders groups active, backlog, done, cancelled, then by status position", () => {
    const tickets = [makeTicket(1, cancelled), makeTicket(2, done), makeTicket(3, todo), makeTicket(4, backlog), makeTicket(5, inReview), makeTicket(6, inProgress)];

    const groups = statusGroups(tickets);

    expect(groups.map(group => group.status.id)).toEqual(["in-progress", "in-review", "backlog", "todo", "done", "cancelled"]);
  });

  it("leaves out statuses with no tickets", () => {
    const groups = statusGroups([makeTicket(1, todo), makeTicket(2, done)]);

    expect(groups.map(group => group.status.id)).toEqual(["todo", "done"]);
  });

  it("puts open tickets lowest number first and closed tickets highest number first", () => {
    const tickets = [makeTicket(9, todo), makeTicket(3, todo), makeTicket(4, done), makeTicket(12, done), makeTicket(7, done)];

    const groups = statusGroups(tickets);

    expect(groups[0].tickets.map(ticket => ticket.number)).toEqual([3, 9]);
    expect(groups[1].tickets.map(ticket => ticket.number)).toEqual([12, 7, 4]);
  });

  it("returns no groups for a project with no tickets", () => {
    expect(statusGroups([])).toEqual([]);
  });
});

describe("ticketFamily", () => {
  const tickets = [makeTicket(1, todo), makeTicket(2, todo, 1), makeTicket(3, done, 1), makeTicket(4, todo, 2), makeTicket(5, todo), makeTicket(6, inProgress, 9), makeTicket(7, done, 9)];

  it("returns null for a ticket with no parent and no subtickets", () => {
    expect(ticketFamily(tickets, 5)).toBeNull();
  });

  it("returns null for a ticket that is not in the list", () => {
    expect(ticketFamily(tickets, 42)).toBeNull();
  });

  it("lights a subticket's parent and the parent's other subtickets", () => {
    expect(ticketFamily(tickets, 3)).toEqual(new Set([1, 2, 3]));
  });

  it("lights an epic and its subtickets", () => {
    expect(ticketFamily(tickets, 1)).toEqual(new Set([1, 2, 3]));
  });

  it("lights both the parent's family and the own subtickets of a ticket that is both", () => {
    expect(ticketFamily(tickets, 2)).toEqual(new Set([1, 2, 3, 4]));
  });

  it("lights the other subtickets when the parent is not in the list", () => {
    expect(ticketFamily(tickets, 6)).toEqual(new Set([6, 7, 9]));
  });
});
