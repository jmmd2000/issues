import { describe, it, expect, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { userEvent } from "vitest/browser";
import { createRawSnippet } from "svelte";
import { makeHomeProject } from "$lib/test-utils/fixtures";

vi.mock("$app/navigation", () => ({ goto: vi.fn() }));

import HomeHeader from "./HomeHeader.svelte";

const projects = [makeHomeProject({ id: "1", key: "DOCS", name: "Contributor Docs" })];

const extraControls = createRawSnippet(() => ({
  render: () => `<span data-testid="extra-controls">Distance</span>`,
}));

describe("HomeHeader", () => {
  it("shows the view toggle to a signed-in user", async () => {
    const screen = await render(HomeHeader, { projects, signedIn: true, view: "list" });
    await expect.element(screen.getByRole("radiogroup", { name: "View" })).toBeInTheDocument();
  });

  it("hides the view toggle from a signed-out visitor", async () => {
    const screen = await render(HomeHeader, { projects, signedIn: false, view: "list" });
    await expect.element(screen.getByRole("searchbox", { name: "Filter projects" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "View" }).elements()).toHaveLength(0);
  });

  it("renders the extra controls", async () => {
    const screen = await render(HomeHeader, { projects, signedIn: true, view: "overview", extraControls });
    await expect.element(screen.getByTestId("extra-controls")).toBeInTheDocument();
  });

  it("focuses the filter when the slash key is pressed", async () => {
    const screen = await render(HomeHeader, { projects, signedIn: true, view: "list" });
    await userEvent.keyboard("/");
    await expect.element(screen.getByRole("searchbox", { name: "Filter projects" })).toHaveFocus();
  });

  it("keeps a slash typed into the filter as text", async () => {
    const screen = await render(HomeHeader, { projects, signedIn: true, view: "list" });
    const filter = screen.getByRole("searchbox", { name: "Filter projects" });
    await filter.click();
    await userEvent.keyboard("a/b");
    await expect.element(filter).toHaveValue("a/b");
  });
});
