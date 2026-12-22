import { describe, it, expect, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import type { Ticket } from "@issues/api";
import { makeMember, makeStatus } from "$lib/test-utils/fixtures";
import TicketKanbanColumn from "./TicketKanbanColumn.svelte";

const ticket = {
  id: "t-1",
  number: 7,
  title: "Review pagination controls",
  priority: "none",
  assigneeID: null,
  updatedAt: "2026-10-20T10:00:00.000Z",
} as unknown as Ticket;

function touch(card: Element, type: "touchstart" | "touchmove" | "touchend", clientY: number) {
  const touches = type === "touchend" ? [] : [new Touch({ identifier: 1, target: card, clientX: 20, clientY })];
  card.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches }));
}

async function renderColumn() {
  const onConsider = vi.fn();
  const screen = await render(TicketKanbanColumn, { projectKey: "TEST", status: makeStatus(), tickets: [ticket], members: [makeMember()], onConsider, onFinalize: vi.fn() });
  return { card: screen.getByRole("listitem").element(), onConsider };
}

describe("TicketKanbanColumn", () => {
  it("does not drag a card when a finger swipes across it", async () => {
    const { card, onConsider } = await renderColumn();

    touch(card, "touchstart", 20);
    touch(card, "touchmove", 60);
    await new Promise(resolve => setTimeout(resolve, 400));
    touch(card, "touchend", 60);

    expect(onConsider).not.toHaveBeenCalled();
  });

  it("drags a card when a finger rests on it", async () => {
    const { card, onConsider } = await renderColumn();

    touch(card, "touchstart", 20);
    await expect.poll(() => onConsider.mock.calls.length).toBeGreaterThan(0);
    touch(card, "touchend", 20);
  });
});
