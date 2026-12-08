import { db } from "../db";
import { and, eq, inArray, isNotNull, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { LabelService } from "./labelService";
import { StatusService } from "./statusService";
import { canView, listedPrivateWhere, visibilityWhere, type Role } from "../lib/access";
import type { CreateProjectInput } from "../lib/projectInput";
import { isUniqueViolation, requireCondition } from "../lib/sql";
import { projectMembers, projects, safeUserColumns, statuses, tickets, ticketCounters } from "../db/schema";
import { HTTPException } from "hono/http-exception";
import type { ActivityLookup, ProjectWithCount, PublicProject, StatusCounts } from "../lib/types";

/** Formats the latest time in an aggregate as an ISO 8601 string in UTC, so every browser can read it. */
function isoTime(latest: SQL) {
  return sql<string | null>`to_char(${latest} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

/** Public projects first, then private ones. Each group runs from A to Z, ignoring case. */
const homePageOrder = [sql`${projects.visibility} = 'private'`, sql`lower(${projects.name})`, projects.key];

export class ProjectService {
  /**
   * Creates a new project, seeds statuses and labels, and assigns the creator as the owner
   * @param data The project fields plus the creator's userID as `ownerID`
   * @returns The created project
   */
  static async createProject(data: {
    key: string;
    name: string;
    description: string;
    visibility: "public" | "private";
    showOnHomePage: boolean;
    repo: string | null;
    stack: string[];
    ownerID: string;
  }) {
    try {
      return await db.transaction(async tx => {
        const [project] = await tx.insert(projects).values(data).returning();
        await Promise.all([StatusService.seedDefaults(tx, project.id), LabelService.seedDefaults(tx, project.id)]);
        await tx.insert(projectMembers).values({ projectID: project.id, userID: data.ownerID, role: "owner" });
        await tx.insert(ticketCounters).values({ projectID: project.id, lastNumber: 0 });
        return project;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new HTTPException(409, { message: `${data.key} is already in use.` });
      throw error;
    }
  }

  /**
   * Creates a project unless its key is already in use. The creator becomes its owner.
   * @param data The new project's fields
   * @param userID The creator
   * @param role The creator's role, so a clash names only a project they can see
   * @returns The created project
   * @throws HTTPException 409 when the key is already in use
   */
  static async createProjectUnlessKeyTaken(data: CreateProjectInput, userID: string, role: Role) {
    const clash = await ProjectService.findKeyClash(data.key, role);
    if (clash) throw new HTTPException(409, { message: clash.name ? `${data.key} is already used by ${clash.name}.` : `${data.key} is already in use.` });
    return await ProjectService.createProject({ ...data, ownerID: userID });
  }

  /**
   * Finds the project that already uses a key. The name is only returned when the
   * viewer could already see it, so a hidden private project is not revealed.
   * @param key The project key, in capitals
   * @param role The caller's resolved role, if any
   * @returns `null` when the key is free, otherwise the project's name or `null` when the name is hidden
   */
  static async findKeyClash(key: string, role: Role | undefined): Promise<{ name: string | null } | null> {
    const [project] = await db
      .select({ id: projects.id, name: projects.name, visibility: projects.visibility, showOnHomePage: projects.showOnHomePage })
      .from(projects)
      .where(eq(projects.key, key))
      .limit(1);
    if (!project) return null;

    const nameIsVisible = canView(role, project) || project.showOnHomePage;
    return { name: nameIsVisible ? project.name : null };
  }

  /**
   * Gets all public projects for an un-authed user, additionally gets all
   * member projects for an authed user.
   * @param role The caller's resolved role, if any
   * @returns An array of projects
   */
  static async getAllProjects(role: Role | undefined) {
    if (!role) return await db.select().from(projects).where(eq(projects.visibility, "public"));

    const memberIDs = Array.from(role.memberships.keys());
    if (memberIDs.length === 0) return await db.select().from(projects).where(eq(projects.visibility, "public"));
    return await db
      .select()
      .from(projects)
      .where(or(eq(projects.visibility, "public"), inArray(projects.id, memberIDs)));
  }

  /**
   * Lists every public project on the instance, plus every private project
   * listed on the home page, along with each project's count of open tickets.
   * Used by the unauthenticated homepage; deliberately limited to `id`, `key`,
   * `name`, `description`, `openCount`, `isLocked` and `lastActivityAt` so
   * sensitive fields (repo, stack, owner) are not exposed to anonymous viewers.
   * A public project counts only its public tickets, and its `lastActivityAt`
   * is the latest update of one of those. A listed private project counts
   * every open ticket, as a number only, is marked `isLocked`, and has no
   * `lastActivityAt`.
   * @returns Home page projects with their open ticket counts, in home page order
   */
  static async getPublicProjectsWithCounts(): Promise<PublicProject[]> {
    const rows = await db
      .select({
        id: projects.id,
        key: projects.key,
        name: projects.name,
        description: projects.description,
        openCount: sql<number>`count(${tickets.id}) filter (where ${statuses.category} in ('backlog', 'active') and ${tickets.deletedAt} is null and (${tickets.visibility} = 'public' or ${listedPrivateWhere}))::int`,
        isLocked: sql<boolean>`${listedPrivateWhere}`,
        lastActivityAt: isoTime(sql`max(${tickets.updatedAt}) filter (where ${tickets.deletedAt} is null and ${tickets.visibility} = 'public')`),
      })
      .from(projects)
      .leftJoin(tickets, eq(tickets.projectID, projects.id))
      .leftJoin(statuses, eq(statuses.id, tickets.statusID))
      .where(requireCondition(or(eq(projects.visibility, "public"), listedPrivateWhere)))
      .groupBy(projects.id)
      .orderBy(...homePageOrder);

    return rows.map(({ lastActivityAt, ...row }) => (row.isLocked ? row : { ...row, lastActivityAt }));
  }

  /**
   * Lists every project the user can see (their own + public projects) along
   * with each project's ticket counts. A ticket is open when its status
   * category is `backlog` or `active` and it has not been soft-deleted.
   * Private projects listed on the home page are included for everyone. A
   * viewer who is not a member gets only the home page details of those, marked
   * `isLocked`, and their open count covers every ticket as a number only.
   * Every other row has a `lastActivityAt`, `statusCounts` and `ticketsInPlay`,
   * built only from tickets the viewer can see. A ticket is in play when its
   * status category is `active`. A request made with a key never gets a
   * project hidden from keys.
   * @param role The current user's resolved role
   * @returns Project rows with their counts and tickets in play, or locked home page details, in home page order
   */
  static async getAllProjectsWithCounts(role: Role): Promise<(ProjectWithCount | PublicProject)[]> {
    const projectColumns = {
      id: projects.id,
      key: projects.key,
      name: projects.name,
      description: projects.description,
      repo: projects.repo,
      stack: projects.stack,
      metadata: projects.metadata,
      visibility: projects.visibility,
      showOnHomePage: projects.showOnHomePage,
      hiddenFromKeys: projects.hiddenFromKeys,
      ownerID: projects.ownerID,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
    };

    const memberProjects = Array.from(role.memberships.keys());
    const visibleProjects = memberProjects.length
      ? or(eq(projects.visibility, "public"), inArray(projects.id, memberProjects), listedPrivateWhere)
      : or(eq(projects.visibility, "public"), listedPrivateWhere);
    const visibleUnhiddenProjects = role.hiddenProjectIDs.length ? and(visibleProjects, notInArray(projects.id, role.hiddenProjectIDs)) : visibleProjects;
    const visibleTicket = requireCondition(and(isNull(tickets.deletedAt), visibilityWhere(role)));
    const countInCategory = (category: keyof StatusCounts) => sql<number>`count(${tickets.id}) filter (where ${statuses.category} = ${category} and ${visibleTicket})::int`;

    const [rows, ticketsInPlay] = await Promise.all([
      db
        .select({
          ...projectColumns,
          openCount: sql<number>`count(${tickets.id}) filter (where ${statuses.category} in ('backlog', 'active') and ${tickets.deletedAt} is null and (${visibilityWhere(role)} or ${listedPrivateWhere}))::int`,
          lastActivityAt: isoTime(sql`max(${tickets.updatedAt}) filter (where ${visibleTicket})`),
          statusCounts: {
            backlog: countInCategory("backlog"),
            active: countInCategory("active"),
            done: countInCategory("done"),
            cancelled: countInCategory("cancelled"),
          },
        })
        .from(projects)
        .leftJoin(tickets, eq(tickets.projectID, projects.id))
        .leftJoin(statuses, eq(statuses.id, tickets.statusID))
        .where(requireCondition(visibleUnhiddenProjects))
        .groupBy(projects.id)
        .orderBy(...homePageOrder),
      db
        .select({ projectID: tickets.projectID, number: tickets.number, title: tickets.title, status: { name: statuses.name, category: statuses.category } })
        .from(tickets)
        .innerJoin(statuses, eq(statuses.id, tickets.statusID))
        .innerJoin(projects, eq(projects.id, tickets.projectID))
        .where(and(eq(statuses.category, "active"), visibleTicket))
        .orderBy(statuses.position, sql`${tickets.position} COLLATE "C"`),
    ]);

    return rows.map(row => {
      const isLocked = row.visibility === "private" && !role.memberships.has(row.id);
      if (isLocked) return { id: row.id, key: row.key, name: row.name, description: row.description, openCount: row.openCount, isLocked: true };

      const projectTicketsInPlay = ticketsInPlay.filter(ticket => ticket.projectID === row.id).map(ticket => ({ number: ticket.number, title: ticket.title, status: ticket.status }));
      return { ...row, isLocked: false as const, ticketsInPlay: projectTicketsInPlay };
    });
  }

  /**
   * Gets a specific project by its key, enforcing visibility rules for the caller.
   * Strips member emails for anonymous viewers.
   * @param role The caller's resolved role, if any
   * @param key The key of the project to get
   * @returns A project, including its statuses, labels and members
   */
  static async getProjectByKey(role: Role | undefined, key: string) {
    const project = await db.query.projects.findFirst({
      where: eq(projects.key, key),
      with: {
        statuses: true,
        labels: true,
        members: {
          columns: { projectID: false },
          with: { user: { columns: safeUserColumns } },
        },
      },
    });

    const notFound = new HTTPException(404, { message: `Project with key ${key} not found.` });
    if (!project) throw notFound;
    if (!canView(role, project)) throw notFound;

    if (!role) {
      return {
        ...project,
        members: project.members.map(member => ({
          ...member,
          user: {
            id: member.user.id,
            name: member.user.name,
            avatarURL: member.user.avatarURL,
            createdAt: member.user.createdAt,
            updatedAt: member.user.updatedAt,
          },
        })),
      };
    }

    return project;
  }

  /**
   * Gets the statuses, labels and members that activity cards need for each
   * project, keyed by project key. Only the fields used for colours and
   * avatars are returned. The caller must only pass keys for projects the
   * viewer can already see.
   * @param keys The keys of the projects to look up
   * @returns A lookup for each project found, keyed by project key
   */
  static async getActivityLookups(keys: string[]): Promise<Record<string, ActivityLookup>> {
    if (keys.length === 0) return {};

    const rows = await db.query.projects.findMany({
      where: inArray(projects.key, keys),
      columns: { key: true },
      with: {
        statuses: { columns: { id: true, category: true } },
        labels: { columns: { id: true, colour: true } },
        members: { columns: {}, with: { user: { columns: { id: true, avatarURL: true } } } },
      },
    });

    const lookups: Record<string, ActivityLookup> = {};
    for (const row of rows) {
      lookups[row.key] = { statuses: row.statuses, labels: row.labels, members: row.members };
    }
    return lookups;
  }

  /**
   * Updates a project's data. Caller must have verified member access via requireProjectAccess.
   * @param projectID The resolved project ID from middleware
   * @param data The fields to update
   * @returns The updated project row
   */
  static async patchProject(
    projectID: string,
    data: {
      name: string;
      description: string;
      repo: string | null;
      stack: string[];
      metadata: Record<string, unknown>;
      visibility: "public" | "private";
      showOnHomePage?: boolean;
      hiddenFromKeys?: boolean;
    }
  ) {
    const [project] = await db.update(projects).set(data).where(eq(projects.id, projectID)).returning();
    return project;
  }

  /**
   * Deletes a project, cascading to all associated data. Caller must have verified owner access via requireProjectAccess.
   * @param projectID The resolved project ID from middleware
   */
  static async deleteProject(projectID: string) {
    await db.delete(projects).where(eq(projects.id, projectID));
  }

  /**
   * Aggregate ticket statistics for a project. Returns total / open / closed
   * counts plus per-member assigned and reported counts. Closed tickets that
   * have been soft-deleted are excluded from every count. The caller is
   * expected to have already verified project access.
   * @param projectID The resolved project ID
   * @returns Stats blob suitable for the project Overview / Members tabs
   */
  static async getStats(projectID: string, role: Role | undefined) {
    const isMember = !!role?.memberships.has(projectID);
    const visibilityClause = isMember ? undefined : eq(tickets.visibility, "public");
    const where = and(eq(tickets.projectID, projectID), isNull(tickets.deletedAt), visibilityClause);

    const [[totals], assigneeRows, reporterRows] = await Promise.all([
      db
        .select({
          total: sql<number>`count(*)::int`,
          open: sql<number>`count(*) filter (where ${statuses.category} in ('backlog', 'active'))::int`,
          closed: sql<number>`count(*) filter (where ${statuses.category} in ('done', 'cancelled'))::int`,
          lastActivityAt: isoTime(sql`max(${tickets.updatedAt})`),
        })
        .from(tickets)
        .innerJoin(statuses, eq(tickets.statusID, statuses.id))
        .where(where),
      db
        .select({
          userID: tickets.assigneeID,
          open: sql<number>`count(*) filter (where ${statuses.category} in ('backlog', 'active'))::int`,
          total: sql<number>`count(*)::int`,
        })
        .from(tickets)
        .innerJoin(statuses, eq(tickets.statusID, statuses.id))
        .where(and(where, isNotNull(tickets.assigneeID)))
        .groupBy(tickets.assigneeID),
      db
        .select({
          userID: tickets.reporterID,
          reported: sql<number>`count(*)::int`,
        })
        .from(tickets)
        .where(where)
        .groupBy(tickets.reporterID),
    ]);

    const byMember: Record<string, { assignedOpen: number; assignedTotal: number; reported: number }> = {};
    for (const row of assigneeRows) {
      if (!row.userID) continue;
      byMember[row.userID] = { assignedOpen: row.open, assignedTotal: row.total, reported: 0 };
    }
    for (const row of reporterRows) {
      const existing = byMember[row.userID] ?? { assignedOpen: 0, assignedTotal: 0, reported: 0 };
      byMember[row.userID] = { ...existing, reported: row.reported };
    }

    return {
      totalTickets: totals?.total ?? 0,
      openTickets: totals?.open ?? 0,
      closedTickets: totals?.closed ?? 0,
      lastActivityAt: totals?.lastActivityAt ?? null,
      byMember,
    };
  }
}
