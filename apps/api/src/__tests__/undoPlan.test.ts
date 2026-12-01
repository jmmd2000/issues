import { describe, it, expect } from "vitest";
import { CHANGED_LATER_REASON, planUndo, type UndoActivityRow } from "../services/undo/plan";

let clock = 0;

function row(overrides: Partial<UndoActivityRow>): UndoActivityRow {
  clock += 1;
  return {
    id: `row-${clock}`,
    ticketID: "ticket-1",
    projectID: "project-1",
    ref: "TEST-1",
    ticketDeleted: false,
    action: "updated",
    fieldName: "title",
    oldValue: null,
    newValue: null,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, clock)),
    inUndo: true,
    ...overrides,
  };
}

describe("planUndo", () => {
  it("sets a field back to its value from before the first write being undone", () => {
    const plan = planUndo([row({ oldValue: { value: "Original" }, newValue: { value: "Second" } }), row({ oldValue: { value: "Second" }, newValue: { value: "Third" } })]);

    expect(plan.steps).toEqual([expect.objectContaining({ kind: "revert_field", field: "title", value: { value: "Original" } })]);
    expect(plan.skipped).toEqual([]);
  });

  it("skips a field the user changed after the key did", () => {
    const plan = planUndo([row({ oldValue: { value: "Original" }, newValue: { value: "By the key" } }), row({ oldValue: { value: "By the key" }, newValue: { value: "By the user" }, inUndo: false })]);

    expect(plan.steps).toEqual([]);
    expect(plan.skipped).toEqual([expect.objectContaining({ ref: "TEST-1", reason: CHANGED_LATER_REASON })]);
  });

  it("skips a field the user changed between two writes by the key", () => {
    const plan = planUndo([
      row({ oldValue: { value: "Original" }, newValue: { value: "Key one" } }),
      row({ oldValue: { value: "Key one" }, newValue: { value: "User" }, inUndo: false }),
      row({ oldValue: { value: "User" }, newValue: { value: "Key two" } }),
    ]);

    expect(plan.steps).toEqual([]);
    expect(plan.skipped).toHaveLength(1);
  });

  it("ignores a change the user made before the key's first write", () => {
    const plan = planUndo([
      row({ oldValue: { value: "Original" }, newValue: { value: "By the user" }, inUndo: false }),
      row({ oldValue: { value: "By the user" }, newValue: { value: "By the key" } }),
    ]);

    expect(plan.steps).toEqual([expect.objectContaining({ kind: "revert_field", value: { value: "By the user" } })]);
  });

  it("only checks later changes to the same field", () => {
    const plan = planUndo([
      row({ fieldName: "title", oldValue: { value: "Original" }, newValue: { value: "By the key" } }),
      row({ fieldName: "priority", oldValue: { value: "low" }, newValue: { value: "high" }, inUndo: false }),
    ]);

    expect(plan.steps).toEqual([expect.objectContaining({ kind: "revert_field", field: "title" })]);
  });

  it("skips a label the user changed after the key did", () => {
    const label = { id: "label-1", name: "Bug" };
    const plan = planUndo([row({ action: "label_added", fieldName: null, newValue: label }), row({ action: "label_removed", fieldName: null, oldValue: label, inUndo: false })]);

    expect(plan.steps).toEqual([]);
    expect(plan.skipped).toEqual([expect.objectContaining({ reason: CHANGED_LATER_REASON })]);
  });

  it("trashes a ticket the key created and lists nothing else for it", () => {
    const plan = planUndo([
      row({ action: "created", fieldName: null, newValue: { value: "New ticket" } }),
      row({ oldValue: { value: "New ticket" }, newValue: { value: "Renamed" } }),
      row({ action: "comment_added", fieldName: null, newValue: { id: "comment-1", excerpt: "Hi" } }),
    ]);

    expect(plan.steps).toEqual([expect.objectContaining({ kind: "trash", ticketID: "ticket-1" })]);
    expect(plan.skipped).toEqual([]);
  });

  it("removes a link the key added, once for both sides", () => {
    const plan = planUndo([
      row({ action: "link_added", fieldName: "blocks", newValue: { ticketID: "ticket-2", number: 2, projectKey: "TEST", direction: "outgoing" } }),
      row({ ticketID: "ticket-2", ref: "TEST-2", action: "link_added", fieldName: "blocks", newValue: { ticketID: "ticket-1", number: 1, projectKey: "TEST", direction: "incoming" } }),
    ]);

    expect(plan.steps).toEqual([expect.objectContaining({ kind: "remove_link", ticketID: "ticket-1", targetTicketID: "ticket-2", linkType: "blocks" })]);
  });
});
