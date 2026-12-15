import { describe, it, expect } from "vitest";
import { render } from "vitest-browser-svelte";
import { makeHomeProject, makeLockedProject } from "$lib/test-utils/fixtures";
import ProjectLedger from "./ProjectLedger.svelte";

const projects = [makeHomeProject({ id: "1", key: "DOCS", name: "Contributor Docs" }), makeLockedProject({ id: "2", key: "OPS", name: "Release Infrastructure" })];

describe("ProjectLedger", () => {
  it("shows a locked project as a row that does not open", async () => {
    const screen = await render(ProjectLedger, { projects, query: "", sort: "recent" });
    await expect.element(screen.getByRole("link", { name: /Contributor Docs/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Release Infrastructure/ }).elements()).toHaveLength(0);
    await expect.element(screen.getByText("Release Infrastructure")).toBeInTheDocument();
  });
});
