import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { formatTicketRef, PRIORITIES, VISIBILITIES } from "@issues/shared";
import { db } from "../db";
import { apiKeys, projects, ticketActivity, ticketLabels, ticketLinks, tickets } from "../db/schema";
import type { ActivityValue } from "../lib/types";
import { CommentService } from "./commentService";
import { TicketLinkService } from "./ticketLinkService";
import { TicketService } from "./ticketService";
import { TicketTrash } from "./tickets/trash";
import { planUndo, type SkippedWrite, type UndoActivityRow, type UndoPlan, type UndoStep } from "./undo/plan";

/** What to undo: every write by the user's keys since a time, or only one key's writes. */
export interface UndoRequest {
  userID: string;
  since: Date;
  keyID?: string;
}

export interface UndoResult {
  done: string[];
  skipped: SkippedWrite[];
}

type TicketPatch = Parameters<typeof TicketService.patchTicket>[3];

/**
 * Turns a field's earlier value into the patch that sets it back.
 * @throws HTTPException 400 when the earlier value can't be set any more
 */
function patchForField(step: Extract<UndoStep, { kind: "revert_field" }>): TicketPatch {
  const value: ActivityValue | null = step.value;
  const cannotSet = new HTTPException(400, { message: "The earlier value can't be set any more." });

  if (step.field === "title" || step.field === "description") {
    if (value?.value === undefined) throw cannotSet;
    return { [step.field]: value.value };
  }
  if (step.field === "priority") {
    const priority = PRIORITIES.find(option => option === value?.value);
    if (!priority) throw cannotSet;
    return { priority };
  }
  if (step.field === "visibility") {
    const visibility = VISIBILITIES.find(option => option === value?.value);
    if (!visibility) throw cannotSet;
    return { visibility };
  }
  if (step.field === "statusID") {
    if (!value?.id) throw cannotSet;
    return { statusID: value.id };
  }
  if (step.field === "assigneeID") return { assigneeID: value?.id ?? null };
  return { parentTicketID: value?.id ?? null };
}

export class UndoService {
  /**
   * Works out what an undo would change, without changing anything.
   * @param request Whose keys, since when, and optionally which key
   * @returns The changes it would make, and the writes it would skip with a reason
   */
  static async preview(request: UndoRequest): Promise<UndoPlan> {
    return planUndo(await UndoService.loadRows(request));
  }

  /**
   * Undoes writes made through the user's keys since a time. Each change is made as the
   * user, with no key, so history records the undo as the user's own change. A change that
   * fails, for example because the ticket has gone, is reported as skipped and the rest go ahead.
   * @param request Whose keys, since when, and optionally which key
   * @returns What was changed, and what was skipped with a reason
   */
  static async apply(request: UndoRequest): Promise<UndoResult> {
    const plan = planUndo(await UndoService.loadRows(request));
    const done: string[] = [];
    const skipped = [...plan.skipped];

    // Restores run first, so later changes to the same tickets can find them.
    const ordered = [...plan.steps.filter(step => step.kind === "restore"), ...plan.steps.filter(step => step.kind !== "restore")];
    for (const step of ordered) {
      try {
        await UndoService.applyStep(request.userID, step);
        done.push(step.summary);
      } catch (error) {
        if (!(error instanceof HTTPException)) throw error;
        skipped.push({ ref: step.ref, summary: step.summary, reason: error.message });
      }
    }
    return { done, skipped };
  }

  private static async applyStep(userID: string, step: UndoStep): Promise<void> {
    if (step.kind === "trash") return await TicketTrash.softDeleteTicket(step.ticketID, step.projectID, userID);
    if (step.kind === "restore") {
      await TicketTrash.restoreTicket(step.ticketID, step.projectID, userID);
      return;
    }
    if (step.kind === "revert_field") {
      await TicketService.patchTicket(step.ticketID, step.projectID, userID, patchForField(step));
      return;
    }
    if (step.kind === "add_label" || step.kind === "remove_label") {
      const rows = await db.select({ labelID: ticketLabels.labelID }).from(ticketLabels).where(eq(ticketLabels.ticketID, step.ticketID));
      const current = rows.map(row => row.labelID).filter(labelID => labelID !== step.labelID);
      const labelIDs = step.kind === "add_label" ? [...current, step.labelID] : current;
      await TicketService.patchTicket(step.ticketID, step.projectID, userID, { labelIDs });
      return;
    }
    if (step.kind === "remove_comment") return await CommentService.softDeleteComment(step.commentID, step.ticketID, userID);
    if (step.kind !== "remove_link") return;

    const [link] = await db
      .select({ id: ticketLinks.id })
      .from(ticketLinks)
      .where(and(eq(ticketLinks.sourceTicketID, step.ticketID), eq(ticketLinks.targetTicketID, step.targetTicketID), eq(ticketLinks.linkType, step.linkType)))
      .limit(1);
    if (!link) throw new HTTPException(404, { message: "The link is already gone." });
    await TicketLinkService.deleteLink(link.id, step.ticketID, userID);
  }

  /**
   * Loads the writes to undo, and the user's own writes on the same tickets since the same time,
   * oldest first.
   */
  private static async loadRows(request: UndoRequest): Promise<UndoActivityRow[]> {
    const keyRows = await db
      .select({ id: apiKeys.id })
      .from(apiKeys)
      .where(and(eq(apiKeys.userID, request.userID), request.keyID ? eq(apiKeys.id, request.keyID) : undefined));
    if (request.keyID && keyRows.length === 0) throw new HTTPException(404, { message: "Key not found." });
    const keyIDs = new Set(keyRows.map(row => row.id));
    if (keyIDs.size === 0) return [];

    const undoneRows = await db
      .selectDistinct({ ticketID: ticketActivity.ticketID })
      .from(ticketActivity)
      .where(and(inArray(ticketActivity.keyID, [...keyIDs]), gte(ticketActivity.createdAt, request.since)));
    if (undoneRows.length === 0) return [];

    const rows = await db
      .select({
        id: ticketActivity.id,
        ticketID: ticketActivity.ticketID,
        projectID: ticketActivity.projectID,
        number: tickets.number,
        projectKey: projects.key,
        deletedAt: tickets.deletedAt,
        keyID: ticketActivity.keyID,
        action: ticketActivity.action,
        fieldName: ticketActivity.fieldName,
        oldValue: ticketActivity.oldValue,
        newValue: ticketActivity.newValue,
        createdAt: ticketActivity.createdAt,
      })
      .from(ticketActivity)
      .innerJoin(tickets, eq(tickets.id, ticketActivity.ticketID))
      .innerJoin(projects, eq(projects.id, ticketActivity.projectID))
      .where(
        and(
          inArray(
            ticketActivity.ticketID,
            undoneRows.map(row => row.ticketID)
          ),
          gte(ticketActivity.createdAt, request.since)
        )
      )
      .orderBy(asc(ticketActivity.createdAt), asc(ticketActivity.id));

    return rows.map(row => ({
      id: row.id,
      ticketID: row.ticketID,
      projectID: row.projectID,
      ref: formatTicketRef(row.projectKey, row.number),
      ticketDeleted: row.deletedAt !== null,
      action: row.action,
      fieldName: row.fieldName,
      oldValue: row.oldValue,
      newValue: row.newValue,
      createdAt: row.createdAt,
      inUndo: row.keyID !== null && keyIDs.has(row.keyID),
    }));
  }
}
