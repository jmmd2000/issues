import { describe, it, expect } from "vitest";
import { render } from "vitest-browser-svelte";
import { makeHomeProject, makeLockedProject } from "$lib/test-utils/fixtures";
import OverviewBand from "./OverviewBand.svelte";

const inProgress = { name: "In Progress", category: "active" as const };

describe("OverviewBand", () => {
  it("names two tickets in play and counts the rest", async () => {
    const project = makeHomeProject({
      key: "DOCS",
      statusCounts: { backlog: 0, active: 3, done: 0, cancelled: 0 },
      ticketsInPlay: [
        { number: 1, title: "First", status: inProgress },
        { number: 2, title: "Second", status: inProgress },
        { number: 3, title: "Third", status: inProgress },
      ],
    });

    const screen = await render(OverviewBand, { project });

    await expect.element(screen.getByText("DOCS-2")).toBeInTheDocument();
    expect(screen.getByText("DOCS-3").elements()).toHaveLength(0);
    await expect.element(screen.getByText("and 1 more in play")).toBeInTheDocument();
  });

  it("links a closed band to its project's address on the overview", async () => {
    const project = makeHomeProject({ key: "DOCS" });

    const screen = await render(OverviewBand, { project });

    await expect.element(screen.getByRole("link")).toHaveAttribute("href", "/overview?project=DOCS");
  });

  it("links an open band back to all projects and leaves out the tickets in play", async () => {
    const project = makeHomeProject({
      key: "DOCS",
      statusCounts: { backlog: 0, active: 1, done: 0, cancelled: 0 },
      ticketsInPlay: [{ number: 1, title: "First", status: inProgress }],
    });

    const screen = await render(OverviewBand, { project, open: true });

    await expect.element(screen.getByRole("link")).toHaveAttribute("href", "/overview");
    await expect.element(screen.getByRole("link")).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("DOCS-1").elements()).toHaveLength(0);
  });

  it("shows a locked project's name and open count only", async () => {
    const project = makeLockedProject({ key: "OPS", name: "Release Infrastructure", openCount: 4 });

    const screen = await render(OverviewBand, { project });

    await expect.element(screen.getByText("Release Infrastructure")).toBeInTheDocument();
    await expect.element(screen.getByText("open", { exact: false })).toHaveTextContent("4 open");
    expect(screen.getByText("OPS").elements()).toHaveLength(0);
    expect(screen.getByRole("img").elements()).toHaveLength(0);
    expect(screen.getByRole("link").elements()).toHaveLength(0);
  });
});
