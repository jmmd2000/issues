import { and, desc, eq, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { db } from "../../db";
import { labels, statuses, ticketLabels, tickets, users } from "../../db/schema";
import type { Role } from "../../lib/access";
import {
  archiveCutoffCondition,
  assigneeCondition,
  buildListOrderBy,
  labelCondition,
  priorityCondition,
  priorityRank,
  statusCondition,
  ticketVisibilityCondition,
  titleSearchCondition,
  visibilityCondition,
  type CommonFilters,
  type TicketListSortColumn,
  type TicketListSortDirection,
} from "./filters";

export class TicketListing {
  /**
   * Lists tickets for a project with optional filters. Excludes soft-deleted tickets.
   * Hides tickets whose status is `done` or `cancelled` and whose `completedAt` is older
   * than the archive window unless `includeClosed` is true.
   * @param projectID The ID of the project
   * @param filters Optional filters, pagination, and sorting
   */
  static async listForProject(
    projectID: string,
    filters: CommonFilters & {
      includeClosed?: boolean;
      page?: number;
      perPage?: number;
      sortBy?: TicketListSortColumn;
      sortDirection?: TicketListSortDirection;
    },
    role: Role | undefined
  ) {
    const page = filters.page ?? 1;
    const perPage = filters.perPage ?? 25;
    const sortBy = filters.sortBy ?? "updatedAt";
    const sortDirection = filters.sortDirection ?? "desc";

    const where = and(
      eq(tickets.projectID, projectID),
      isNull(tickets.deletedAt),
      visibilityCondition(role, projectID),
      statusCondition(filters.statusID),
      titleSearchCondition(filters.titleSearch),
      priorityCondition(filters.priority),
      assigneeCondition(filters.assigneeID),
      labelCondition(filters.labelID),
      ticketVisibilityCondition(filters.visibility),
      archiveCutoffCondition(filters.includeClosed ?? false)
    );

    const [rows, totalRow] = await Promise.all([
      db
        .select({ ticket: tickets })
        .from(tickets)
        .innerJoin(statuses, eq(tickets.statusID, statuses.id))
        .leftJoin(users, eq(tickets.assigneeID, users.id))
        .where(where)
        .orderBy(...buildListOrderBy(sortBy, sortDirection))
        .limit(perPage)
        .offset((page - 1) * perPage),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(tickets)
        .innerJoin(statuses, eq(tickets.statusID, statuses.id))
        .where(where),
    ]);

    return { tickets: rows.map(({ ticket }) => ticket), total: totalRow[0]?.total ?? 0 };
  }

  /**
   * Lists the active kanban board for a project. Backlog statuses are excluded
   * by default; closed tickets older than the archive window are
   * also excluded unless `includeClosed` is true. Excludes soft-deleted tickets.
   * @param projectID The ID of the project
   * @param filters Optional board filters
   */
  static async listBoardForProject(
    projectID: string,
    filters: CommonFilters & {
      includeClosed?: boolean;
    },
    role: Role | undefined
  ) {
    const where = and(
      eq(tickets.projectID, projectID),
      isNull(tickets.deletedAt),
      visibilityCondition(role, projectID),
      notInArray(statuses.category, ["backlog"]),
      statusCondition(filters.statusID),
      titleSearchCondition(filters.titleSearch),
      priorityCondition(filters.priority),
      assigneeCondition(filters.assigneeID),
      labelCondition(filters.labelID),
      ticketVisibilityCondition(filters.visibility),
      archiveCutoffCondition(filters.includeClosed ?? false)
    );

    const rows = await db
      .select({ ticket: tickets })
      .from(tickets)
      .innerJoin(statuses, eq(tickets.statusID, statuses.id))
      .where(where)
      .orderBy(tickets.statusID, sql`${tickets.position} COLLATE "C"`);

    return rows.map(({ ticket }) => ticket);
  }

  /**
   * Lists every ticket of a project in short form, with no paging and no archive cutoff.
   * Excludes soft-deleted tickets and tickets the viewer may not see. A ticket's
   * `parentNumber` is null when its parent is not in the list, so a parent in the
   * trash or hidden from the viewer is never named.
   * @param projectID The ID of the project
   * @param role The viewer's resolved role
   * @returns The tickets in number order, each with its labels in name order
   */
  static async listOutlineForProject(projectID: string, role: Role | undefined) {
    const where = and(eq(tickets.projectID, projectID), isNull(tickets.deletedAt), visibilityCondition(role, projectID));

    const [rows, labelRows] = await Promise.all([
      db
        .select({
          id: tickets.id,
          number: tickets.number,
          title: tickets.title,
          priority: tickets.priority,
          parentTicketID: tickets.parentTicketID,
          updatedAt: tickets.updatedAt,
          status: { id: statuses.id, name: statuses.name, category: statuses.category, position: statuses.position },
        })
        .from(tickets)
        .innerJoin(statuses, eq(tickets.statusID, statuses.id))
        .where(where)
        .orderBy(tickets.number),
      db
        .select({ ticketID: ticketLabels.ticketID, label: { id: labels.id, name: labels.name, colour: labels.colour } })
        .from(ticketLabels)
        .innerJoin(labels, eq(ticketLabels.labelID, labels.id))
        .innerJoin(tickets, eq(ticketLabels.ticketID, tickets.id))
        .where(where)
        .orderBy(sql`lower(${labels.name})`),
    ]);

    const numbersByID = new Map(rows.map(row => [row.id, row.number]));

    return rows.map(row => ({
      number: row.number,
      title: row.title,
      priority: row.priority,
      status: row.status,
      labels: labelRows.filter(labelRow => labelRow.ticketID === row.id).map(labelRow => labelRow.label),
      parentNumber: row.parentTicketID ? (numbersByID.get(row.parentTicketID) ?? null) : null,
      updatedAt: row.updatedAt,
    }));
  }

  /**
   * Lists soft-deleted tickets for a project, newest deletions first by default.
   * Reuses the same filter + sort plumbing as {@link listForProject} but
   * inverts the deletion predicate and skips the archive cutoff (the trash
   * has no notion of "stale closed work" -- everything in here is explicitly
   * pending a hard delete or restore).
   * @param projectID The project to list trash for
   * @param filters Optional filters, pagination, and sorting
   */
  static async listTrashForProject(
    projectID: string,
    filters: CommonFilters & {
      page?: number;
      perPage?: number;
      sortBy?: TicketListSortColumn;
      sortDirection?: TicketListSortDirection;
    }
  ) {
    const page = filters.page ?? 1;
    const perPage = filters.perPage ?? 25;
    const sortBy = filters.sortBy ?? "updatedAt";
    const sortDirection = filters.sortDirection ?? "desc";

    const where = and(
      eq(tickets.projectID, projectID),
      isNotNull(tickets.deletedAt),
      statusCondition(filters.statusID),
      titleSearchCondition(filters.titleSearch),
      priorityCondition(filters.priority),
      assigneeCondition(filters.assigneeID),
      labelCondition(filters.labelID),
      ticketVisibilityCondition(filters.visibility)
    );

    const [rows, totalRow] = await Promise.all([
      db
        .select({ ticket: tickets })
        .from(tickets)
        .innerJoin(statuses, eq(tickets.statusID, statuses.id))
        .leftJoin(users, eq(tickets.assigneeID, users.id))
        .where(where)
        .orderBy(...buildListOrderBy(sortBy, sortDirection))
        .limit(perPage)
        .offset((page - 1) * perPage),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(tickets)
        .innerJoin(statuses, eq(tickets.statusID, statuses.id))
        .where(where),
    ]);

    return { tickets: rows.map(({ ticket }) => ticket), total: totalRow[0]?.total ?? 0 };
  }

  /**
   * Lists tickets in backlog statuses for a project, sorted by priority (desc)
   * then creation time (desc). Excludes soft-deleted tickets. Used by the
   * kanban backlog drawer.
   * @param projectID The ID of the project
   * @param filters Optional filters
   */
  static async listBacklogForProject(projectID: string, filters: CommonFilters, role: Role | undefined) {
    const where = and(
      eq(tickets.projectID, projectID),
      isNull(tickets.deletedAt),
      visibilityCondition(role, projectID),
      eq(statuses.category, "backlog"),
      titleSearchCondition(filters.titleSearch),
      priorityCondition(filters.priority),
      assigneeCondition(filters.assigneeID),
      labelCondition(filters.labelID),
      ticketVisibilityCondition(filters.visibility)
    );

    const rows = await db.select({ ticket: tickets }).from(tickets).innerJoin(statuses, eq(tickets.statusID, statuses.id)).where(where).orderBy(desc(priorityRank), desc(tickets.createdAt));

    return rows.map(({ ticket }) => ticket);
  }
}
