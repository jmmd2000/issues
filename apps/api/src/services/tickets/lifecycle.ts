import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { statuses, tickets } from "../../db/schema";
import type { StatusCategory, Transaction } from "../../lib/types";

export const CLOSED_CATEGORIES: readonly StatusCategory[] = ["done", "cancelled"];

export class TicketLifecycle {
  /**
   * Resolves how `completedAt` should change when a ticket moves to a new
   * status. Closed-category targets stamp `now()` on first entry and preserve
   * existing timestamps; open-category targets clear the field.
   * @param tx The active transaction
   * @param newStatusID The destination status ID
   */
  static async completedAtUpdate(tx: Transaction, newStatusID: string) {
    const [next] = await tx.select({ category: statuses.category }).from(statuses).where(eq(statuses.id, newStatusID)).limit(1);
    if (!next) return {};
    if (CLOSED_CATEGORIES.includes(next.category)) {
      return { completedAt: sql`coalesce(${tickets.completedAt}, now())` };
    }
    return { completedAt: null };
  }

  /**
   * Sets or clears `completedAt` on every ticket in a status, to match the
   * status's category. Call it after a status changes category, or after
   * tickets move to a status in bulk. Closed tickets keep an existing date.
   * @param tx The active transaction
   * @param statusID The status whose tickets to update
   * @param category The status's category
   */
  static async syncCompletedAtForStatus(tx: Transaction, statusID: string, category: StatusCategory) {
    if (CLOSED_CATEGORIES.includes(category)) {
      await tx
        .update(tickets)
        .set({ completedAt: sql`now()` })
        .where(and(eq(tickets.statusID, statusID), isNull(tickets.completedAt)));
      return;
    }
    await tx
      .update(tickets)
      .set({ completedAt: null })
      .where(and(eq(tickets.statusID, statusID), isNotNull(tickets.completedAt)));
  }
}
