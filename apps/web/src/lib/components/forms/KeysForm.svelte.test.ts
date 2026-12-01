import { describe, it, expect, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import type { KeyAccess } from "@issues/api";
import KeysForm from "./KeysForm.svelte";

function makeKey(id: string, name: string, access: KeyAccess = "read") {
  return { id, name, access, lastUsedAt: null, createdAt: "2026-10-01T00:00:00.000Z" };
}

describe("KeysForm", () => {
  it("keeps every new key on screen until it is dismissed", async () => {
    const onCreate = vi.fn(async (name: string) => ({ ok: true as const, key: `secret-${name}`, apiKey: makeKey(name, name) }));
    const screen = await render(KeysForm, { keys: [], onCreate, onRevoke: vi.fn() });

    for (const name of ["First", "Second"]) {
      await screen.getByLabelText("Name").fill(name);
      await screen.getByRole("button", { name: "Create key" }).click();
    }

    await expect.element(screen.getByText("secret-First")).toBeInTheDocument();
    await expect.element(screen.getByText("secret-Second")).toBeInTheDocument();

    await screen.getByRole("button", { name: "Dismiss" }).first().click();
    expect(screen.getByText("secret-Second").elements()).toHaveLength(0);
    await expect.element(screen.getByText("secret-First")).toBeInTheDocument();
  });

  it("creates a key with the chosen access, read by default", async () => {
    const onCreate = vi.fn(async (name: string, access: KeyAccess) => ({ ok: true as const, key: "secret", apiKey: makeKey(`id-${name}`, name, access) }));
    const screen = await render(KeysForm, { keys: [], onCreate, onRevoke: vi.fn() });

    await screen.getByLabelText("Name").fill("Reader");
    await screen.getByRole("button", { name: "Create key" }).click();
    await screen.getByLabelText("Name").fill("Editor");
    await screen.getByRole("radio", { name: "Read and edit" }).click();
    await screen.getByRole("button", { name: "Create key" }).click();

    expect(onCreate).toHaveBeenNthCalledWith(1, "Reader", "read");
    expect(onCreate).toHaveBeenNthCalledWith(2, "Editor", "edit");
  });

  it("asks in the row before it revokes, and Cancel keeps the key", async () => {
    const onRevoke = vi.fn(async () => ({ ok: true as const }));
    const screen = await render(KeysForm, { keys: [makeKey("k-1", "Laptop")], onCreate: vi.fn(), onRevoke });

    await screen.getByRole("button", { name: "Revoke key Laptop" }).click();
    await expect.element(screen.getByText("Revoke Laptop?")).toBeInTheDocument();
    expect(onRevoke).not.toHaveBeenCalled();

    await screen.getByRole("button", { name: "Cancel" }).click();
    expect(screen.getByText("Revoke Laptop?").elements()).toHaveLength(0);
    expect(onRevoke).not.toHaveBeenCalled();

    await screen.getByRole("button", { name: "Revoke key Laptop" }).click();
    await screen.getByRole("button", { name: "Revoke", exact: true }).click();
    expect(onRevoke).toHaveBeenCalledWith("k-1");
  });
});
