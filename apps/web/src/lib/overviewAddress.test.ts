import { describe, it, expect } from "vitest";
import { allProjects, overviewQuery, readOverviewAddress, stepBack } from "./overviewAddress";

describe("readOverviewAddress", () => {
  it("reads all projects when there is no project", () => {
    expect(readOverviewAddress(new URLSearchParams())).toEqual({ distance: "projects", projectKey: null });
  });

  it("reads all projects when the project is empty", () => {
    expect(readOverviewAddress(new URLSearchParams("project="))).toEqual({ distance: "projects", projectKey: null });
  });

  it("reads one project from its key", () => {
    expect(readOverviewAddress(new URLSearchParams("project=DOCS"))).toEqual({ distance: "project", projectKey: "DOCS" });
  });
});

describe("overviewQuery", () => {
  it("gives all projects no query", () => {
    expect(overviewQuery(allProjects)).toBe("");
  });

  it("names one project by its key", () => {
    expect(overviewQuery({ distance: "project", projectKey: "DOCS" })).toBe("?project=DOCS");
  });

  it("gives no query when a project distance has no key", () => {
    expect(overviewQuery({ distance: "project", projectKey: null })).toBe("");
  });

  it("reads back the address it builds", () => {
    const address = { distance: "project" as const, projectKey: "A&B" };
    const url = new URL(`/overview${overviewQuery(address)}`, "http://localhost");

    expect(readOverviewAddress(url.searchParams)).toEqual(address);
  });
});

describe("stepBack", () => {
  it("steps from one project out to all projects", () => {
    expect(stepBack({ distance: "project", projectKey: "DOCS" })).toEqual(allProjects);
  });

  it("stays at all projects", () => {
    expect(stepBack(allProjects)).toEqual(allProjects);
  });
});
