import { describe, it, expect } from "vitest";
import { allProjects, type OverviewAddress } from "./overviewAddress";
import { isOverviewStep, morphingTicket } from "./overviewMorph";

const project: OverviewAddress = { distance: "project", projectKey: "DOCS", label: null, ticketNumber: null };
const tickets: OverviewAddress = { ...project, distance: "tickets" };
const ticket = (ticketNumber: number): OverviewAddress => ({ ...project, distance: "ticket", ticketNumber });

describe("isOverviewStep", () => {
  it("is a step when the distance, the project or the ticket changes", () => {
    expect(isOverviewStep(allProjects, project)).toBe(true);
    expect(isOverviewStep(project, { ...project, projectKey: "OPS" })).toBe(true);
    expect(isOverviewStep(ticket(3), ticket(4))).toBe(true);
  });

  it("is no step when only the label changes", () => {
    expect(isOverviewStep(tickets, { ...tickets, label: "Bug" })).toBe(false);
  });
});

describe("morphingTicket", () => {
  it("picks the ticket that opens, then the one that closes", () => {
    expect(morphingTicket(tickets, ticket(3))).toEqual({ projectKey: "DOCS", ticketNumber: 3 });
    expect(morphingTicket(ticket(3), tickets)).toEqual({ projectKey: "DOCS", ticketNumber: 3 });
    expect(morphingTicket(ticket(3), ticket(4))).toEqual({ projectKey: "DOCS", ticketNumber: 4 });
  });

  it("gives no ticket when none opens or closes", () => {
    expect(morphingTicket(allProjects, project)).toBeNull();
    expect(morphingTicket(project, tickets)).toBeNull();
  });
});
