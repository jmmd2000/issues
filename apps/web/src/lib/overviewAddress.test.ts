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
    expect(readOverviewAddress(new URLSearchParams("project=DOCS&label=Bug"))).toEqual({ distance: "project", projectKey: "DOCS", label: "Bug" });
    expect(readOverviewAddress(new URLSearchParams("label=Bug"))).toEqual(allProjects);
  });

  it("reads one project from its key", () => {
    expect(readOverviewAddress(new URLSearchParams("project=DOCS"))).toEqual({ distance: "project", projectKey: "DOCS", label: null });
  });

  it("reads the tickets distance only when a project is open", () => {
    expect(readOverviewAddress(new URLSearchParams("project=DOCS&distance=tickets"))).toEqual({ distance: "tickets", projectKey: "DOCS", label: null });
    expect(readOverviewAddress(new URLSearchParams("distance=tickets"))).toEqual(allProjects);
  });

  it("reads an unknown distance as the project distance", () => {
    expect(readOverviewAddress(new URLSearchParams("project=DOCS&distance=far")).distance).toBe("project");
  });
});

describe("overviewQuery", () => {
  it("gives all projects no query", () => {
    expect(overviewQuery(allProjects)).toBe("");
  });

  it("names one project by its key", () => {
    expect(overviewQuery({ distance: "project", projectKey: "DOCS", label: null })).toBe("?project=DOCS");
  });

  it("gives no query when a project distance has no key", () => {
    expect(overviewQuery({ distance: "project", projectKey: null, label: null })).toBe("");
  });

  it("reads back the address it builds", () => {
    const address = { distance: "project" as const, projectKey: "A&B", label: "Needs review" };
    const url = new URL(`/overview${overviewQuery(address)}`, "http://localhost");

    expect(readOverviewAddress(url.searchParams)).toEqual(address);
  });

  it("reads back the tickets distance it builds", () => {
    const address = { distance: "tickets" as const, projectKey: "DOCS", label: "Bug" };
    const url = new URL(`/overview${overviewQuery(address)}`, "http://localhost");

    expect(readOverviewAddress(url.searchParams)).toEqual(address);
  });
});

describe("stepBack", () => {
  it("steps from the tickets distance to the project and keeps the label", () => {
    expect(stepBack({ distance: "tickets", projectKey: "DOCS", label: "Bug" })).toEqual({ distance: "project", projectKey: "DOCS", label: "Bug" });
  });

  it("steps from the tickets distance out to all projects in two steps", () => {
    expect(stepBack(stepBack({ distance: "tickets", projectKey: "DOCS", label: "Bug" }))).toEqual(allProjects);
  });

  it("steps from one project out to all projects", () => {
    expect(stepBack({ distance: "project", projectKey: "DOCS", label: null })).toEqual(allProjects);
  });

  it("clears the label when stepping out to all projects", () => {
    expect(stepBack({ distance: "project", projectKey: "DOCS", label: "Bug" })).toEqual(allProjects);
  });

  it("stays at all projects", () => {
    expect(stepBack(allProjects)).toEqual(allProjects);
  });
});

describe("toggleLabel", () => {
  const docs = { distance: "project" as const, projectKey: "DOCS", label: null };

  it("chooses a label, switches to another and clears the chosen one", () => {
    const chosen = toggleLabel(docs, "Bug");
    expect(chosen.label).toBe("Bug");
    expect(toggleLabel(chosen, "Feature").label).toBe("Feature");
    expect(toggleLabel(chosen, "Bug").label).toBeNull();
  });
});
