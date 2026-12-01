import { and, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "../db";
import { labels, ticketLabels, tickets } from "../db/schema";
import { isUniqueViolation } from "../lib/sql";
import type { Transaction } from "../lib/types";

const DEFAULT_LABELS = [
  { name: "Bug", colour: "#e11d48" },
  { name: "Feature", colour: "#2563eb" },
  { name: "Improvement", colour: "#7c3aed" },
  { name: "Task", colour: "#059669" },
  { name: "Chore", colour: "#6b7280" },
  { name: "Epic", colour: "#ff00c8" },
] as const;

function duplicateNameError(name: string) {
  return new HTTPException(409, { message: `A label named ${name} already exists.` });
}

export class LabelService {
  /**
   * Inserts default labels for a new project
   * @param tx Active database transaction
   * @param projectID ID of the project to seed labels for
   */
  static async seedDefaults(tx: Transaction, projectID: string) {
    await tx.insert(labels).values(DEFAULT_LABELS.map(label => ({ ...label, projectID })));
  }

  /**
   * Create a new label on a given project
   * @param name The name of the label
   * @param colour The colour for the label
   * @param projectID The ID of the project this label belongs to
   * @returns The created label
   */
  static async createLabel(name: string, colour: string, projectID: string) {
    try {
      const [label] = await db.insert(labels).values({ name, colour, projectID }).returning();
      return label;
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateNameError(name);
      throw error;
    }
  }
  /**
   * Gets all labels belonging to a given project, each with the number of tickets that carry it.
   * Soft-deleted tickets are not counted. The caller must be a member, so private tickets are counted too.
   * @param projectID The ID of the project
   * @returns The labels of the project, with a `ticketCount` each
   */
  static async getLabels(projectID: string) {
    return await db
      .select({ ...getTableColumns(labels), ticketCount: sql<number>`count(${tickets.id})::int` })
      .from(labels)
      .leftJoin(ticketLabels, eq(ticketLabels.labelID, labels.id))
      .leftJoin(tickets, and(eq(tickets.id, ticketLabels.ticketID), isNull(tickets.deletedAt)))
      .where(eq(labels.projectID, projectID))
      .groupBy(labels.id);
  }

  /**
   * Updates a label's name and colour, scoped to a project
   * Caller must have verified owner access via requireProjectAccess.
   * @param labelID The ID of the label to update
   * @param projectID The ID of the project
   * @param name The new label name
   * @param colour The new label colour
   * @returns The updated label row, or undefined if no label matched
   */
  static async patchLabel(labelID: string, projectID: string, name: string, colour: string) {
    let label;
    try {
      [label] = await db
        .update(labels)
        .set({ name, colour })
        .where(and(eq(labels.id, labelID), eq(labels.projectID, projectID)))
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateNameError(name);
      throw error;
    }
    if (!label) throw new HTTPException(404, { message: `Label with id ${labelID} not found.` });
    return label;
  }

  /**
   * Deletes a label, scoped to a project
   * Caller must have verified owner access via requireProjectAccess.
   * @param labelID The ID of the label to delete
   * @param projectID The resolved project ID from middleware
   * @returns True if a label was deleted, false otherwise
   */
  static async deleteLabel(labelID: string, projectID: string) {
    const deleted = await db
      .delete(labels)
      .where(and(eq(labels.id, labelID), eq(labels.projectID, projectID)))
      .returning({ id: labels.id });
    if (deleted.length === 0) throw new HTTPException(404, { message: `Label with id ${labelID} not found.` });
  }
}
