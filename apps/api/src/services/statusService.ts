import { and, eq, isNull, max, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "../db";
import { statuses, ticketActivity, tickets } from "../db/schema";
import type { ActivityInsert, StatusCategory, Transaction } from "../lib/types";
import { slugify } from "../lib/slugify";
import { TicketLifecycle } from "./tickets/lifecycle";

const DEFAULT_STATUSES = [
  { name: "Backlog", slug: "backlog", category: "backlog" as const, position: 10 },
  { name: "Todo", slug: "todo", category: "backlog" as const, position: 20 },
  { name: "Blocked", slug: "blocked", category: "active" as const, position: 10 },
  { name: "In Progress", slug: "in-progress", category: "active" as const, position: 20 },
  { name: "In Review", slug: "in-review", category: "active" as const, position: 30 },
  { name: "Done", slug: "done", category: "done" as const, position: 10 },
  { name: "Cancelled", slug: "cancelled", category: "cancelled" as const, position: 10 },
] as const;

export class StatusService {
  /**
   * Inserts default statuses for a new project
   * @param tx Active database transaction
   * @param projectID ID of the project to seed statuses for
   */
  static async seedDefaults(tx: Transaction, projectID: string) {
    await tx.insert(statuses).values(DEFAULT_STATUSES.map(status => ({ ...status, projectID })));
  }

  /**
   * Creates a new status on a given project
   * @param name The name of the status
   * @param slug The slug of the status, optional, auto-derived from `name`
   * @param category The workflow category
   * @param projectID The ID of the project this status belongs to
   * @returns The created status
   */
  static async createStatus(name: string, category: StatusCategory, projectID: string, slug?: string) {
    const finalSlug = slug ?? slugify(name);
    if (!finalSlug) throw new HTTPException(400, { message: "Name must contain at least one alphanumeric character" });

    const existing = await db.query.statuses.findFirst({
      where: and(eq(statuses.projectID, projectID), eq(statuses.slug, finalSlug)),
    });
    if (existing) throw new HTTPException(409, { message: "A status with this name already exists in this project." });

    const maxPos = await db
      .select({ max: max(statuses.position) })
      .from(statuses)
      .where(and(eq(statuses.projectID, projectID), eq(statuses.category, category)));

    const position = (maxPos[0]?.max ?? 0) + 10;

    const [status] = await db.insert(statuses).values({ name, slug: finalSlug, category, position, projectID }).returning();
    return status;
  }

  /**
   * Gets all statuses belonging to a given project, ordered by category and position
   * @param projectID The ID of the project
   * @returns The statuses of the project
   */
  static async getStatuses(projectID: string) {
    const projectStatuses = await db.query.statuses.findMany({
      where: eq(statuses.projectID, projectID),
      orderBy: [statuses.category, statuses.position],
    });

    return projectStatuses;
  }

  /**
   * Partially updates a status, scoped to a project. Only provided fields are written.
   * @param statusID The ID of the status to update
   * @param projectID The ID of the project
   * @param patch The fields to update
   * @returns The updated status row
   */
  static async patchStatus(statusID: string, projectID: string, patch: { name?: string; slug?: string }) {
    const finalPatch: { name?: string; slug?: string } = { ...patch };
    if (patch.name !== undefined && patch.slug === undefined) {
      const derivedSlug = slugify(patch.name);
      if (!derivedSlug) throw new HTTPException(400, { message: "Name must contain at least one alphanumeric character" });
      finalPatch.slug = derivedSlug;
    }

    if (finalPatch.slug !== undefined) {
      const clash = await db.query.statuses.findFirst({
        where: and(eq(statuses.projectID, projectID), eq(statuses.slug, finalPatch.slug), ne(statuses.id, statusID)),
      });
      if (clash) throw new HTTPException(409, { message: "A status with this name already exists in this project." });
    }

    const [status] = await db
      .update(statuses)
      .set(finalPatch)
      .where(and(eq(statuses.id, statusID), eq(statuses.projectID, projectID)))
      .returning();
    if (!status) throw new HTTPException(404, { message: `Status with id ${statusID} not found.` });
    return status;
  }

  /**
   * Reorders statuses in bulk. Updates position and optionally category.
   * A category change also sets or clears `completedAt` on the status's tickets.
   * @param projectID The ID of the project
   * @param order Array of { id, position, category? } updates
   * @returns The full updated status list
   */
  static async reorderStatuses(projectID: string, order: Array<{ id: string; position: number; category?: StatusCategory }>) {
    await db.transaction(async tx => {
      for (const item of order) {
        const updates: { position: number; category?: StatusCategory } = { position: item.position };
        if (item.category) updates.category = item.category;
        const [updated] = await tx
          .update(statuses)
          .set(updates)
          .where(and(eq(statuses.id, item.id), eq(statuses.projectID, projectID)))
          .returning({ id: statuses.id });
        if (updated && item.category) await TicketLifecycle.syncCompletedAtForStatus(tx, updated.id, item.category);
      }
    });

    return this.getStatuses(projectID);
  }

  /**
   * Deletes a status, scoped to a project. Reassigns all tickets using this
   * status to a different status, writing one `updated`/`statusID` activity
   * row per affected ticket so the change is visible on each ticket's
   * timeline. Soft-deleted tickets are not logged. The moved tickets get or
   * lose `completedAt` to match the new status's category.
   * @param statusID The ID of the status to delete
   * @param projectID The ID of the project
   * @param reassignToID The ID of the status to reassign tickets to
   * @param userID The ID of the user performing the delete (attributed on activity rows)
   */
  static async deleteStatus(statusID: string, projectID: string, reassignToID: string, userID: string) {
    const projectStatuses = await this.getStatuses(projectID);

    if (projectStatuses.length <= 1) {
      throw new HTTPException(409, { message: "Cannot delete the last status in a project." });
    }

    const targetStatus = projectStatuses.find(s => s.id === statusID);
    const reassignStatus = projectStatuses.find(s => s.id === reassignToID);

    if (!targetStatus) throw new HTTPException(404, { message: `Status with id ${statusID} not found.` });
    if (!reassignStatus) throw new HTTPException(404, { message: `Status with id ${reassignToID} not found.` });

    await db.transaction(async tx => {
      const affected = await tx
        .select({ id: tickets.id })
        .from(tickets)
        .where(and(eq(tickets.projectID, projectID), eq(tickets.statusID, statusID), isNull(tickets.deletedAt)));

      await tx
        .update(tickets)
        .set({ statusID: reassignToID })
        .where(and(eq(tickets.projectID, projectID), eq(tickets.statusID, statusID)));
      await TicketLifecycle.syncCompletedAtForStatus(tx, reassignToID, reassignStatus.category);

      if (affected.length) {
        const rows: ActivityInsert[] = affected.map(({ id }) => ({
          ticketID: id,
          projectID,
          userID,
          action: "updated",
          fieldName: "statusID",
          oldValue: { id: targetStatus.id, name: targetStatus.name },
          newValue: { id: reassignStatus.id, name: reassignStatus.name },
        }));
        await tx.insert(ticketActivity).values(rows);
      }

      await tx.delete(statuses).where(and(eq(statuses.id, statusID), eq(statuses.projectID, projectID)));
    });
  }
}
