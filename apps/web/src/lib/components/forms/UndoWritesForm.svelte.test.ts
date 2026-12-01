import { describe, it, expect, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import UndoWritesForm from "./UndoWritesForm.svelte";

describe("UndoWritesForm", () => {
  it("only offers the undo after a preview, and drops the preview when the time changes", async () => {
    const onPreview = vi.fn(async () => ({ ok: true as const, changes: ["Move TEST-3 to the trash"], skipped: [] }));
    const onApply = vi.fn(async () => ({ ok: true as const, done: ["Move TEST-3 to the trash"], skipped: [] }));
    const screen = await render(UndoWritesForm, { keys: [], onPreview, onApply });

    expect(screen.getByRole("button", { name: "Undo 1 change" }).elements()).toHaveLength(0);
    await screen.getByRole("button", { name: "Preview" }).click();
    await expect.element(screen.getByText("Move TEST-3 to the trash")).toBeInTheDocument();

    await screen.getByLabelText("Since").fill("2026-01-01T09:30");
    expect(screen.getByRole("button", { name: "Undo 1 change" }).elements()).toHaveLength(0);
    expect(onApply).not.toHaveBeenCalled();
  });

  it("undoes the previewed changes for the chosen key", async () => {
    const onPreview = vi.fn(async () => ({ ok: true as const, changes: ["Remove a comment on TEST-1"], skipped: [] }));
    const onApply = vi.fn(async () => ({ ok: true as const, done: ["Remove a comment on TEST-1"], skipped: [] }));
    const keys = [{ id: "k-1", name: "Laptop", access: "edit" as const, lastUsedAt: null, createdAt: "2026-10-01T00:00:00.000Z" }];
    const screen = await render(UndoWritesForm, { keys, onPreview, onApply });

    await screen.getByLabelText("Key").selectOptions("Laptop");
    await screen.getByRole("button", { name: "Preview" }).click();
    await screen.getByRole("button", { name: "Undo 1 change" }).click();

    expect(onApply).toHaveBeenCalledWith(expect.any(String), "k-1");
    await expect.element(screen.getByText("Undid 1 change.")).toBeInTheDocument();
  });
});
