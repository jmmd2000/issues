import { describe, it, expect } from "vitest";
import { allProjects, overviewQuery, readOverviewAddress, stepBack, toggleLabel } from "./overviewAddress";

describe("readOverviewAddress", () => {
  it("reads all projects when there is no project", () => {
    expect(readOverviewAddress(new URLSearchParams())).toEqual(allProjects);
  });

  it("reads all projects when the project is empty", () => {
    expect(readOverviewAddress(new URLSearchParams("project="))).toEqual(allProjects);
  });

  it("reads the label only when a project is open", () => {
    expect(readOverviewAddress(new URLSearchParams("project=DOCS&label=Bug"))).toEqual({ distance: "project", projectKey: "DOCS", label: "Bug", ticketNumber: null });
    expect(readOverviewAddress(new URLSearchParams("label=Bug"))).toEqual(allProjects);
  });

  it("reads one project from its key", () => {
    expect(readOverviewAddress(new URLSearchParams("project=DOCS"))).toEqual({ distance: "project", projectKey: "DOCS", label: null, ticketNumber: null });
  });

  it("reads the tickets distance only when a project is open", () => {
    expect(readOverviewAddress(new URLSearchParams("project=DOCS&distance=tickets"))).toEqual({ distance: "tickets", projectKey: "DOCS", label: null, ticketNumber: null });
    expect(readOverviewAddress(new URLSearchParams("distance=tickets"))).toEqual(allProjects);
  });

  it("reads an unknown distance as the project distance", () => {
    expect(readOverviewAddress(new URLSearchParams("project=DOCS&distance=far")).distance).toBe("project");
  });

  it("reads the ticket distance from a ticket number and keeps the label", () => {
    expect(readOverviewAddress(new URLSearchParams("project=DOCS&ticket=12&label=Bug"))).toEqual({ distance: "ticket", projectKey: "DOCS", label: "Bug", ticketNumber: 12 });
  });

  it("reads the ticket distance only when a project is open", () => {
    expect(readOverviewAddress(new URLSearchParams("ticket=12"))).toEqual(allProjects);
  });

  it.each(["abc", "0", "-1", "1.5", "", "1e3"])("ignores the ticket number %j", value => {
    const address = readOverviewAddress(new URLSearchParams({ project: "DOCS", distance: "tickets", ticket: value }));

    expect(address).toEqual({ distance: "tickets", projectKey: "DOCS", label: null, ticketNumber: null });
  });
});

describe("overviewQuery", () => {
  it("gives all projects no query", () => {
    expect(overviewQuery(allProjects)).toBe("");
  });

  it("names one project by its key", () => {
    expect(overviewQuery({ distance: "project", projectKey: "DOCS", label: null, ticketNumber: null })).toBe("?project=DOCS");
  });

  it("gives no query when a project distance has no key", () => {
    expect(overviewQuery({ distance: "project", projectKey: null, label: null, ticketNumber: null })).toBe("");
  });

  it("reads back the address it builds", () => {
    const address = { distance: "project" as const, projectKey: "A&B", label: "Needs review", ticketNumber: null };
    const url = new URL(`/overview${overviewQuery(address)}`, "http://localhost");

    expect(readOverviewAddress(url.searchParams)).toEqual(address);
  });

  it("reads back the tickets distance it builds", () => {
    const address = { distance: "tickets" as const, projectKey: "DOCS", label: "Bug", ticketNumber: null };
    const url = new URL(`/overview${overviewQuery(address)}`, "http://localhost");

    expect(readOverviewAddress(url.searchParams)).toEqual(address);
  });

  it("reads back the ticket distance it builds", () => {
    const address = { distance: "ticket" as const, projectKey: "DOCS", label: "Bug", ticketNumber: 7 };
    const url = new URL(`/overview${overviewQuery(address)}`, "http://localhost");

    expect(readOverviewAddress(url.searchParams)).toEqual(address);
  });
});

describe("stepBack", () => {
  it("steps from the ticket distance to the tickets distance, keeps the label and drops the ticket", () => {
    expect(stepBack({ distance: "ticket", projectKey: "DOCS", label: "Bug", ticketNumber: 7 })).toEqual({ distance: "tickets", projectKey: "DOCS", label: "Bug", ticketNumber: null });
  });

  it("steps from the ticket distance out to all projects in three steps", () => {
    expect(stepBack(stepBack(stepBack({ distance: "ticket", projectKey: "DOCS", label: "Bug", ticketNumber: 7 })))).toEqual(allProjects);
  });

  it("steps from the tickets distance to the project and keeps the label", () => {
    expect(stepBack({ distance: "tickets", projectKey: "DOCS", label: "Bug", ticketNumber: null })).toEqual({ distance: "project", projectKey: "DOCS", label: "Bug", ticketNumber: null });
  });

  it("steps from the tickets distance out to all projects in two steps", () => {
    expect(stepBack(stepBack({ distance: "tickets", projectKey: "DOCS", label: "Bug", ticketNumber: null }))).toEqual(allProjects);
  });

  it("steps from one project out to all projects", () => {
    expect(stepBack({ distance: "project", projectKey: "DOCS", label: null, ticketNumber: null })).toEqual(allProjects);
  });

  it("clears the label when stepping out to all projects", () => {
    expect(stepBack({ distance: "project", projectKey: "DOCS", label: "Bug", ticketNumber: null })).toEqual(allProjects);
  });

  it("stays at all projects", () => {
    expect(stepBack(allProjects)).toEqual(allProjects);
  });
});

describe("toggleLabel", () => {
  const docs = { distance: "project" as const, projectKey: "DOCS", label: null, ticketNumber: null };

  it("chooses a label, switches to another and clears the chosen one", () => {
    const chosen = toggleLabel(docs, "Bug");
    expect(chosen.label).toBe("Bug");
    expect(toggleLabel(chosen, "Feature").label).toBe("Feature");
    expect(toggleLabel(chosen, "Bug").label).toBeNull();
  });
});
