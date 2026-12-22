import { LINK_TYPES } from "../../lib/constants";
import type { ActivityAction, ActivityValue, LinkType } from "../../lib/types";

/** One activity row, as the undo planner needs it. */
export interface UndoActivityRow {
  id: string;
  ticketID: string;
  projectID: string;
  ref: string;
  ticketDeleted: boolean;
  action: ActivityAction;
  fieldName: string | null;
  oldValue: ActivityValue | null;
  newValue: ActivityValue | null;
  createdAt: Date;
  /** Whether a key being undone made this write. Rows outside the undo are the user's own later writes. */
  inUndo: boolean;
}

/** A ticket field the undo can set back. The names match `ticket_activity.field_name`. */
export const UNDOABLE_FIELDS = ["title", "description", "priority", "visibility", "statusID", "assigneeID", "parentID"] as const;
export type UndoableField = (typeof UNDOABLE_FIELDS)[number];

interface StepBase {
  ticketID: string;
  projectID: string;
  ref: string;
  summary: string;
}

export type UndoStep =
  | (StepBase & { kind: "trash" })
  | (StepBase & { kind: "restore" })
  | (StepBase & { kind: "revert_field"; field: UndoableField; value: ActivityValue | null })
  | (StepBase & { kind: "add_label" | "remove_label"; labelID: string })
  | (StepBase & { kind: "remove_comment"; commentID: string })
  | (StepBase & { kind: "remove_link"; targetTicketID: string; linkType: LinkType });

export interface SkippedWrite {
  ref: string;
  summary: string;
  reason: string;
}

export interface UndoPlan {
  steps: UndoStep[];
  skipped: SkippedWrite[];
}

export const CHANGED_LATER_REASON = "You changed it after the key did, so it was left alone.";
export const NOT_COVERED_REASON = "Undo doesn't cover this kind of write.";

const FIELD_LABELS: Record<UndoableField, string> = {
  title: "title",
  description: "description",
  priority: "priority",
  visibility: "visibility",
  statusID: "status",
  assigneeID: "assignee",
  parentID: "parent",
};

function isUndoableField(fieldName: string | null): fieldName is UndoableField {
  return UNDOABLE_FIELDS.some(field => field === fieldName);
}

function isLinkType(fieldName: string | null): fieldName is LinkType {
  return LINK_TYPES.some(linkType => linkType === fieldName);
}

const NOT_COVERED_SUMMARIES: Partial<Record<ActivityAction, (ref: string) => string>> = {
  comment_edited: ref => `Put back the earlier text of a comment on ${ref}`,
  comment_deleted: ref => `Bring back a deleted comment on ${ref}`,
  restored: ref => `Move ${ref} back to the trash`,
  attachment_added: ref => `Remove an attachment from ${ref}`,
};

function describeRevert(ref: string, field: UndoableField, value: ActivityValue | null): string {
  const label = FIELD_LABELS[field];
  if (field === "description") return `Set the description on ${ref} back to its earlier text`;
  const shown = value?.name ?? value?.value;
  if (!shown) return `Clear the ${label} on ${ref}`;
  return `Set the ${label} on ${ref} back to "${shown}"`;
}

/** Groups rows by a key, keeping their order. */
function groupBy(rows: UndoActivityRow[], keyOf: (row: UndoActivityRow) => string): Map<string, UndoActivityRow[]> {
  const groups = new Map<string, UndoActivityRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

/**
 * Returns true when a write outside the undo touched the same thing after the first write
 * being undone. Such a change is the user's own, and the undo must not overwrite it.
 */
function changedLater(group: UndoActivityRow[]): boolean {
  const firstUndone = group.find(row => row.inUndo);
  if (!firstUndone) return false;
  return group.some(row => !row.inUndo && row.createdAt > firstUndone.createdAt);
}

/**
 * Works out how to undo a set of writes made through keys. It changes nothing.
 *
 * - A ticket the keys created goes to the trash, which also covers every other write on it.
 * - A ticket the keys trashed comes back.
 * - A field or label goes back to its value from before the first write being undone.
 * - An added comment or link is removed.
 * - Anything the user changed after the first write being undone is skipped.
 * @param rows Activity rows since the undo time, oldest first: the writes to undo, and the user's own writes on the same tickets
 * @returns The steps to run, and the writes that are skipped with a reason
 */
export function planUndo(rows: UndoActivityRow[]): UndoPlan {
  const steps: UndoStep[] = [];
  const skipped: SkippedWrite[] = [];

  const createdTicketIDs = new Set(rows.filter(row => row.inUndo && row.action === "created").map(row => row.ticketID));
  for (const row of rows) {
    if (!row.inUndo || row.action !== "created" || row.ticketDeleted) continue;
    steps.push({ kind: "trash", ticketID: row.ticketID, projectID: row.projectID, ref: row.ref, summary: `Move ${row.ref} "${row.newValue?.value ?? ""}" to the trash` });
  }

  const otherRows = rows.filter(row => !createdTicketIDs.has(row.ticketID));

  const fieldRows = otherRows.filter(row => row.action === "updated" && isUndoableField(row.fieldName));
  for (const group of groupBy(fieldRows, row => `${row.ticketID}:${row.fieldName}`).values()) {
    const firstUndone = group.find(row => row.inUndo);
    if (!firstUndone || !isUndoableField(firstUndone.fieldName)) continue;
    const summary = describeRevert(firstUndone.ref, firstUndone.fieldName, firstUndone.oldValue);
    if (changedLater(group)) {
      skipped.push({ ref: firstUndone.ref, summary, reason: CHANGED_LATER_REASON });
      continue;
    }
    steps.push({ kind: "revert_field", ticketID: firstUndone.ticketID, projectID: firstUndone.projectID, ref: firstUndone.ref, summary, field: firstUndone.fieldName, value: firstUndone.oldValue });
  }

  const labelRows = otherRows.filter(row => row.action === "label_added" || row.action === "label_removed");
  for (const group of groupBy(labelRows, row => `${row.ticketID}:${row.newValue?.id ?? row.oldValue?.id}`).values()) {
    const firstUndone = group.find(row => row.inUndo);
    if (!firstUndone) continue;
    const label = firstUndone.newValue ?? firstUndone.oldValue;
    if (!label?.id) continue;
    const wasAdded = firstUndone.action === "label_added";
    const summary = wasAdded ? `Remove the label ${label.name} from ${firstUndone.ref}` : `Add the label ${label.name} back to ${firstUndone.ref}`;
    if (changedLater(group)) {
      skipped.push({ ref: firstUndone.ref, summary, reason: CHANGED_LATER_REASON });
      continue;
    }
    steps.push({ kind: wasAdded ? "remove_label" : "add_label", ticketID: firstUndone.ticketID, projectID: firstUndone.projectID, ref: firstUndone.ref, summary, labelID: label.id });
  }

  const linkRows = otherRows.filter(row => (row.action === "link_added" || row.action === "link_removed") && (row.newValue ?? row.oldValue)?.direction === "outgoing");
  for (const group of groupBy(linkRows, row => `${row.ticketID}:${(row.newValue ?? row.oldValue)?.ticketID}:${row.fieldName}`).values()) {
    const firstUndone = group.find(row => row.inUndo);
    if (!firstUndone || !isLinkType(firstUndone.fieldName)) continue;
    const partner = firstUndone.newValue ?? firstUndone.oldValue;
    const summary = `Remove the link ${firstUndone.ref} ${firstUndone.fieldName} ${partner?.projectKey}-${partner?.number}`;
    if (firstUndone.action !== "link_added" || !partner?.ticketID) {
      skipped.push({ ref: firstUndone.ref, summary: `Add back the link ${firstUndone.ref} ${firstUndone.fieldName} ${partner?.projectKey}-${partner?.number}`, reason: NOT_COVERED_REASON });
      continue;
    }
    if (changedLater(group)) {
      skipped.push({ ref: firstUndone.ref, summary, reason: CHANGED_LATER_REASON });
      continue;
    }
    steps.push({
      kind: "remove_link",
      ticketID: firstUndone.ticketID,
      projectID: firstUndone.projectID,
      ref: firstUndone.ref,
      summary,
      targetTicketID: partner.ticketID,
      linkType: firstUndone.fieldName,
    });
  }

  const restoredTicketIDs = new Set<string>();
  for (const row of otherRows) {
    if (!row.inUndo) continue;
    if (row.action === "comment_added" && row.newValue?.id) {
      steps.push({ kind: "remove_comment", ticketID: row.ticketID, projectID: row.projectID, ref: row.ref, summary: `Remove a comment on ${row.ref}`, commentID: row.newValue.id });
    }
    if (row.action === "deleted" && row.ticketDeleted && !restoredTicketIDs.has(row.ticketID)) {
      restoredTicketIDs.add(row.ticketID);
      steps.push({ kind: "restore", ticketID: row.ticketID, projectID: row.projectID, ref: row.ref, summary: `Bring ${row.ref} back from the trash` });
    }
    const describeNotCovered = NOT_COVERED_SUMMARIES[row.action];
    if (describeNotCovered) skipped.push({ ref: row.ref, summary: describeNotCovered(row.ref), reason: NOT_COVERED_REASON });
  }

  return { steps, skipped };
}
