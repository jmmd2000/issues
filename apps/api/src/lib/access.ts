import { and, eq, inArray, notInArray, or, type SQL } from "drizzle-orm";
import { db } from "../db";
import { projectMembers, projects, tickets } from "../db/schema";
import { requireCondition } from "./sql";

/**
 * Access invariant for this module:
 *
 *   Anonymous viewers see public tickets in public projects.
 *   Authenticated members see everything in their projects.
 *
 * One exception widens what everyone sees, and only on the home page. A private
 * project with `showOnHomePage` on is listed there with its name, description,
 * ticket count and redacted activity. {@link listedPrivateWhere} describes it.
 * It is not part of {@link canView} or {@link visibilityWhere}, so a listed
 * project still never opens its routes, tickets or search results.
 *
 * Every read path that gates on project or ticket visibility should consult
 * either {@link canView} (pure predicate) or {@link visibilityWhere} (SQL
 * fragment for filtered queries) rather than re-deriving the rule inline.
 */

export type ProjectRole = "owner" | "member";

export type Role = {
  memberships: Map<string, ProjectRole>;
  /** Projects hidden from the key the request came through. Always empty for a signed-in session. */
  hiddenProjectIDs: string[];
};

/**
 * Loads a {@link Role} for one user from `project_members`. Meant to be called
 * once per request by the auth middleware, so downstream handlers do not pay
 * for repeat lookups.
 * @param userID The authenticated user's UUID
 */
export async function loadRole(userID: string): Promise<Role> {
  const memberRows = await db.select({ projectID: projectMembers.projectID, role: projectMembers.role }).from(projectMembers).where(eq(projectMembers.userID, userID));
  return { memberships: new Map(memberRows.map(row => [row.projectID, row.role])), hiddenProjectIDs: [] };
}

/**
 * Loads a {@link Role} for a request made with a key. Projects hidden from keys are left out of
 * the memberships and listed in `hiddenProjectIDs`, so every check treats them as if they don't exist.
 * @param userID The key owner's UUID
 */
export async function loadKeyRole(userID: string): Promise<Role> {
  const [role, hiddenRows] = await Promise.all([loadRole(userID), db.select({ id: projects.id }).from(projects).where(eq(projects.hiddenFromKeys, true))]);
  const hiddenProjectIDs = hiddenRows.map(row => row.id);
  const memberships = new Map([...role.memberships].filter(([projectID]) => !hiddenProjectIDs.includes(projectID)));
  return { memberships, hiddenProjectIDs };
}

/**
 * Pure visibility predicate. Returns true when the viewer described by `role`
 * is allowed to read the given `project` (and optionally `ticket`).
 *
 * Anonymous viewers (`role === undefined`) only see public projects and, when
 * a ticket is supplied, only its public tickets. Members of the project bypass
 * the visibility check entirely.
 */
export function canView(role: Role | undefined, project: { id: string; visibility: "public" | "private" }, ticket?: { visibility: "public" | "private" }): boolean {
  if (role?.hiddenProjectIDs.includes(project.id)) return false;
  if (role?.memberships.has(project.id)) return true;
  if (project.visibility !== "public") return false;
  if (ticket && ticket.visibility !== "public") return false;
  return true;
}

/**
 * Drizzle `where` fragment that filters a ticket-level query down to rows the
 * viewer is allowed to see. Joins must include `projects` and `tickets`.
 *
 * Anonymous viewers see only public tickets in public projects. Authed
 * non-members see the same plus everything in any project they are a member
 * of (regardless of that project's visibility). A request made with a key
 * never sees a project hidden from keys.
 */
export function visibilityWhere(role: Role | undefined): SQL | undefined {
  const publicClause = requireCondition(and(eq(projects.visibility, "public"), eq(tickets.visibility, "public")));
  const memberIDs = role ? Array.from(role.memberships.keys()) : [];
  const visible = memberIDs.length === 0 ? publicClause : requireCondition(or(publicClause, inArray(projects.id, memberIDs)));
  if (!role?.hiddenProjectIDs.length) return visible;
  return requireCondition(and(visible, notInArray(projects.id, role.hiddenProjectIDs)));
}

/**
 * Drizzle `where` fragment that matches a private project listed on the home
 * page. Use it only for home page lists, counts and activity. Never use it to
 * decide whether a viewer can read a project's tickets.
 */
export const listedPrivateWhere: SQL = requireCondition(and(eq(projects.visibility, "private"), eq(projects.showOnHomePage, true)));
