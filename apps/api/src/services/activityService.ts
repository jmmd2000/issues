import { and, desc, eq, exists, inArray, isNotNull, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { projects, ticketActivity, tickets } from "../db/schema";
import { listedPrivateWhere, visibilityWhere, type Role } from "../lib/access";
import { requireCondition } from "../lib/sql";
import type { ActivityValue, LinkType, TicketSnapshot, ActivityInsert, Transaction } from "../lib/types";

const VALUE_FIELDS = ["title", "description", "priority", "visibility"] as const;
const REF_FIELDS = ["status", "assignee", "parent"] as const;

const COMMENT_EXCERPT_LIMIT = 200;

const COMMENT_ACTIONS: readonly string[] = ["comment_added", "comment_edited", "comment_deleted"];

const LOCKED_VISIBLE_FIELDS: readonly string[] = ["statusID", "priority", "assigneeID"];

/**
 * Builds a condition that leaves out link and "cloned from" entries when the
 * other ticket is one the viewer cannot see. Every other entry passes.
 * @param activity The activity columns, as a relational query passes them to `where`
 * @param role The viewer's role, or `undefined` for an anonymous viewer
 */
function partnerVisibleCondition(activity: Pick<typeof ticketActivity, "action" | "oldValue" | "newValue">, role: Role | undefined): SQL | undefined {
  const partnerID = sql`(case when ${activity.action} = 'cloned_from' then ${activity.newValue}->>'id' else coalesce(${activity.newValue}, ${activity.oldValue})->>'ticketID' end)::uuid`;
  const visiblePartner = db
    .select({ id: tickets.id })
    .from(tickets)
    .innerJoin(projects, eq(tickets.projectID, projects.id))
    .where(and(sql`${tickets.id} = ${partnerID}`, visibilityWhere(role)));

  return or(notInArray(activity.action, ["link_added", "link_removed", "cloned_from"]), exists(visiblePartner));
}

/**
 * Builds a condition that leaves out changes of parent when the old or the new parent is a ticket the
 * viewer cannot see. Members of the project see every change, and every other entry passes.
 * @param activity The activity columns, as a relational query passes them to `where`
 * @param role The viewer's role, or `undefined` for an anonymous viewer
 */
function parentVisibleCondition(activity: Pick<typeof ticketActivity, "projectID" | "fieldName" | "oldValue" | "newValue">, role: Role | undefined): SQL | undefined {
  const noParentOrVisible = (value: typeof activity.oldValue | typeof activity.newValue) => {
    const visibleParent = db
      .select({ id: tickets.id })
      .from(tickets)
      .innerJoin(projects, eq(tickets.projectID, projects.id))
      .where(and(sql`${tickets.id} = (${value}->>'id')::uuid`, visibilityWhere(role)));
    return or(isNull(value), exists(visibleParent));
  };

  return or(
    isNull(activity.fieldName),
    ne(activity.fieldName, "parentID"),
    inArray(activity.projectID, [...(role?.memberships.keys() ?? [])]),
    and(noParentOrVisible(activity.oldValue), noParentOrVisible(activity.newValue))
  );
}

/**
 * Plaintext preview of a comment body for activity rows. Collapses runs of
 * whitespace, trims, and truncates to {@link COMMENT_EXCERPT_LIMIT} chars with
 * an ellipsis. Markdown is left intact - the renderer treats activity excerpts
 * as plaintext.
 */
function excerpt(body: string): string {
  const trimmed = body.replace(/\s+/g, " ").trim();
  if (trimmed.length <= COMMENT_EXCERPT_LIMIT) return trimmed;
  const slice = trimmed.slice(0, COMMENT_EXCERPT_LIMIT);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > 0 ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}...`;
}

/**
 * Removes the text from an activity event in a locked project, so the home page
 * feed can show it to viewers who cannot open the project. The event keeps its
 * action, ticket number, user and time. It keeps the values only for status,
 * priority, assignee and label changes. The ticket title and every other value
 * are removed, because they hold ticket text such as titles, descriptions,
 * comment excerpts, filenames and linked ticket titles.
 * @param event An activity event that carries the ticket title and the old and new values
 * @returns A copy of the event without ticket text
 */
function redactLockedEvent<T extends { action: string; fieldName: string | null; oldValue: ActivityValue | null; newValue: ActivityValue | null; ticket: { title: string } }>(event: T): T {
  const isLabelChange = event.action === "label_added" || event.action === "label_removed";
  const isVisibleFieldChange = event.action === "updated" && event.fieldName !== null && LOCKED_VISIBLE_FIELDS.includes(event.fieldName);
  const keepsValues = isLabelChange || isVisibleFieldChange;

  return {
    ...event,
    oldValue: keepsValues ? event.oldValue : null,
    newValue: keepsValues ? event.newValue : null,
    ticket: { ...event.ticket, title: "" },
  };
}

/** Keeps only the comment ID of a comment row's value, which the ticket page uses to find the comment. */
function withoutCommentText(value: ActivityValue | null): ActivityValue | null {
  return value?.id ? { id: value.id } : null;
}

/**
 * Removes description and comment text from an activity row, unless the viewer is a member of the
 * row's project. A public ticket's rows can hold text from when the ticket was private.
 * @param row An activity row with its old and new values
 * @param role The viewer's role, or `undefined` for an anonymous viewer
 * @returns The same row for a member, or a copy without the text
 */
function hideTextFromNonMembers<T extends { projectID: string; action: string; fieldName: string | null; oldValue: ActivityValue | null; newValue: ActivityValue | null }>(
  row: T,
  role: Role | undefined
): T {
  if (role?.memberships.has(row.projectID)) return row;
  if (row.action === "updated" && row.fieldName === "description") return { ...row, oldValue: null, newValue: null };
  if (COMMENT_ACTIONS.includes(row.action)) return { ...row, oldValue: withoutCommentText(row.oldValue), newValue: withoutCommentText(row.newValue) };
  return row;
}

/**
 * Reads the project a ticket belongs to, so each activity row is stored with
 * its own ticket's project. The two sides of a link can be in different projects.
 * @param tx Active transaction
 * @param ticketID The ticket the activity is about
 * @returns The ticket's project ID
 * @throws Error when the ticket does not exist
 */
async function ticketProjectID(tx: Transaction, ticketID: string): Promise<string> {
  const [ticket] = await tx.select({ projectID: tickets.projectID }).from(tickets).where(eq(tickets.id, ticketID)).limit(1);
  if (!ticket) throw new Error(`Ticket ${ticketID} does not exist`);
  return ticket.projectID;
}

export class ActivityService {
  /**
   * Emits a `created` row for a freshly inserted ticket. Called from inside
   * `TicketCreation.insertTicket` with the post-insert row.
   * @param tx Active transaction - must be the same one the insert ran on.
   * @param userID The ID of the user creating the ticket.
   * @param ticket The newly inserted ticket's id and title.
   * @param keyID The key the write came through, or `null` for the web app.
   */
  static async logCreate(tx: Transaction, userID: string, ticket: Pick<TicketSnapshot, "id" | "title">, keyID: string | null = null) {
    await tx.insert(ticketActivity).values({
      ticketID: ticket.id,
      projectID: await ticketProjectID(tx, ticket.id),
      userID,
      keyID,
      action: "created",
      fieldName: null,
      oldValue: null,
      newValue: { value: ticket.title },
    });
  }

  /**
   * Emits a `deleted` row when a ticket is soft-deleted. Called from inside
   * `TicketTrash.softDeleteTicket` with the pre-delete row so the title is
   * preserved even after the ticket disappears from default queries.
   * @param tx Active transaction - must be the same one the soft-delete ran on.
   * @param userID The ID of the user deleting the ticket.
   * @param ticket The ticket's id and title captured before the delete.
   * @param keyID The key the write came through, or `null` for the web app.
   */
  static async logDelete(tx: Transaction, userID: string, ticket: Pick<TicketSnapshot, "id" | "title">, keyID: string | null = null) {
    await tx.insert(ticketActivity).values({
      ticketID: ticket.id,
      projectID: await ticketProjectID(tx, ticket.id),
      userID,
      keyID,
      action: "deleted",
      fieldName: null,
      oldValue: null,
      newValue: { value: ticket.title },
    });
  }

  /**
   * Emits a `restored` row when a soft-deleted ticket is brought back.
   * @param tx Active transaction - must be the same one the restore ran on.
   * @param userID The ID of the user restoring the ticket.
   * @param ticket The ticket's id and title at the time of restore.
   * @param keyID The key the write came through, or `null` for the web app.
   */
  static async logRestore(tx: Transaction, userID: string, ticket: Pick<TicketSnapshot, "id" | "title">, keyID: string | null = null) {
    await tx.insert(ticketActivity).values({
      ticketID: ticket.id,
      projectID: await ticketProjectID(tx, ticket.id),
      userID,
      keyID,
      action: "restored",
      fieldName: null,
      oldValue: null,
      newValue: { value: ticket.title },
    });
  }

  /**
   * Diffs before/after snapshots and writes one activity row per change.
   * @param tx Active transaction - must be the same one the update ran on.
   * @param userID The ID of the user performing the update.
   * @param before The ticket snapshot before the mutation.
   * @param after The ticket snapshot after the mutation.
   * @param keyID The key the write came through, or `null` for the web app.
   */
  static async logUpdate(tx: Transaction, userID: string, before: TicketSnapshot, after: TicketSnapshot, keyID: string | null = null) {
    const rows: ActivityInsert[] = [];
    const base = { ticketID: after.id, projectID: await ticketProjectID(tx, after.id), userID, keyID } as const;

    for (const field of VALUE_FIELDS) {
      if (before[field] === after[field]) continue;
      rows.push({
        ...base,
        action: "updated",
        fieldName: field,
        oldValue: { value: before[field] },
        newValue: { value: after[field] },
      });
    }

    for (const field of REF_FIELDS) {
      const b = before[field];
      const a = after[field];
      if ((b?.id ?? null) === (a?.id ?? null)) continue;
      rows.push({
        ...base,
        action: "updated",
        fieldName: `${field}ID`,
        oldValue: b ? { id: b.id, name: b.name } : null,
        newValue: a ? { id: a.id, name: a.name } : null,
      });
    }

    const beforeLabels = new Map(before.labels.map(l => [l.id, l.name] as const));
    const afterLabels = new Map(after.labels.map(l => [l.id, l.name] as const));
    for (const [id, name] of afterLabels) {
      if (beforeLabels.has(id)) continue;
      rows.push({ ...base, action: "label_added", fieldName: null, oldValue: null, newValue: { id, name } });
    }
    for (const [id, name] of beforeLabels) {
      if (afterLabels.has(id)) continue;
      rows.push({ ...base, action: "label_removed", fieldName: null, oldValue: { id, name }, newValue: null });
    }

    if (rows.length) await tx.insert(ticketActivity).values(rows);
  }

  /**
   * Emits an activity row for a comment lifecycle event. Called from inside
   * `CommentService` mutations on the same transaction so the comment row and
   * activity row commit atomically.
   *
   * Action / value shapes
   *   added   -> newValue: { id, excerpt }
   *   edited  -> oldValue: { body: prevBody }, newValue: { body: nextBody }
   *   deleted -> oldValue: { id, excerpt }
   *
   * @param tx Active transaction - must be the same one the comment mutation ran on.
   * @param event.userID The ID of the user performing the action.
   * @param event.ticketID The ID of the parent ticket.
   * @param event.kind Lifecycle event - "added", "edited", or "deleted".
   * @param event.comment The comment's id and body (post-mutation for added/edited, pre-mutation for deleted).
   * @param event.prevBody Previous body. Required for "edited" events; ignored otherwise.
   * @param event.keyID The key the write came through. Leave it out for the web app.
   */
  static async logComment(
    tx: Transaction,
    event: {
      userID: string;
      ticketID: string;
      kind: "added" | "edited" | "deleted";
      comment: { id: string; body: string };
      prevBody?: string;
      keyID?: string | null;
    }
  ) {
    const { userID, ticketID, kind, comment, prevBody } = event;
    const base = { ticketID, projectID: await ticketProjectID(tx, ticketID), userID, keyID: event.keyID ?? null } as const;

    if (kind === "added") {
      await tx.insert(ticketActivity).values({
        ...base,
        action: "comment_added",
        fieldName: null,
        oldValue: null,
        newValue: { id: comment.id, excerpt: excerpt(comment.body) },
      });
      return;
    }

    if (kind === "edited") {
      await tx.insert(ticketActivity).values({
        ...base,
        action: "comment_edited",
        fieldName: null,
        oldValue: { body: prevBody ?? "" },
        newValue: { body: comment.body },
      });
      return;
    }

    await tx.insert(ticketActivity).values({
      ...base,
      action: "comment_deleted",
      fieldName: null,
      oldValue: { id: comment.id, excerpt: excerpt(comment.body) },
      newValue: null,
    });
  }

  /**
   * Emits activity rows for a link lifecycle event. Writes one row on each
   * side of the link with opposite `direction` snapshots so either ticket's
   * timeline reads correctly. Caller passes the same `tx` the
   * link mutation ran on so the rows commit together.
   * @param tx Active transaction
   * @param event.userID The ID of the user adding or removing the link
   * @param event.kind "added" or "removed"
   * @param event.linkType Canonical link type
   * @param event.source The source-side ticket snapshot (the side that owns the canonical row)
   * @param event.target The target-side ticket snapshot
   * @param event.keyID The key the write came through. Leave it out for the web app.
   */
  static async logLink(
    tx: Transaction,
    event: {
      userID: string;
      kind: "added" | "removed";
      linkType: LinkType;
      source: { ticketID: string; number: number; title: string; projectKey: string };
      target: { ticketID: string; number: number; title: string; projectKey: string };
      keyID?: string | null;
    }
  ) {
    const { userID, kind, linkType, source, target } = event;
    const keyID = event.keyID ?? null;
    const action = kind === "added" ? "link_added" : "link_removed";
    const sourceValue = { ticketID: target.ticketID, number: target.number, title: target.title, projectKey: target.projectKey, direction: "outgoing" as const };
    const targetValue = { ticketID: source.ticketID, number: source.number, title: source.title, projectKey: source.projectKey, direction: "incoming" as const };

    await tx.insert(ticketActivity).values([
      {
        ticketID: source.ticketID,
        projectID: await ticketProjectID(tx, source.ticketID),
        userID,
        keyID,
        action,
        fieldName: linkType,
        oldValue: kind === "added" ? null : sourceValue,
        newValue: kind === "added" ? sourceValue : null,
      },
      {
        ticketID: target.ticketID,
        projectID: await ticketProjectID(tx, target.ticketID),
        userID,
        keyID,
        action,
        fieldName: linkType,
        oldValue: kind === "added" ? null : targetValue,
        newValue: kind === "added" ? targetValue : null,
      },
    ]);
  }

  /**
   * Emits an `attachment_added` or `attachment_removed` row for the parent
   * ticket. Caller passes the same `tx` the attachment mutation ran on.
   * Value shape: `{ id, filename }`.
   * @param tx Active transaction
   * @param event.userID The acting user
   * @param event.ticketID The parent ticket
   * @param event.kind "added" or "removed"
   * @param event.attachment The attachment's id and filename
   * @param event.keyID The key the write came through. Leave it out for the web app.
   */
  static async logAttachment(
    tx: Transaction,
    event: {
      userID: string;
      ticketID: string;
      kind: "added" | "removed";
      attachment: { id: string; filename: string };
      keyID?: string | null;
    }
  ) {
    const { userID, ticketID, kind, attachment } = event;
    const value = { id: attachment.id, filename: attachment.filename };
    await tx.insert(ticketActivity).values({
      ticketID,
      projectID: await ticketProjectID(tx, ticketID),
      userID,
      action: kind === "added" ? "attachment_added" : "attachment_removed",
      keyID: event.keyID ?? null,
      fieldName: null,
      oldValue: kind === "added" ? null : value,
      newValue: kind === "added" ? value : null,
    });
  }

  /**
   * Returns all activity entries for a given ticket, without link and
   * "cloned from" entries that name a ticket the caller cannot see. Only
   * members get description and comment text.
   * @param ticketID The ID of the ticket
   * @param role The caller's role, or `undefined` for an anonymous caller
   * @returns The list of activity rows for the ticket
   */
  static async listForTicket(ticketID: string, role: Role | undefined) {
    const rows = await db.query.ticketActivity.findMany({
      where: activity => and(eq(activity.ticketID, ticketID), partnerVisibleCondition(activity, role), parentVisibleCondition(activity, role)),
      orderBy: [desc(ticketActivity.createdAt)],
      with: {
        user: { columns: { id: true, name: true, avatarURL: true } },
        key: { columns: { name: true } },
      },
    });
    return rows.map(row => hideTextFromNonMembers(row, role));
  }

  /**
   * Returns recent activity rows across every non-deleted ticket in a project.
   * Each row carries the acting user and the parent ticket's number/title so
   * the project-level feed can link straight to the source ticket. Only
   * members get description and comment text.
   * @param projectID The ID of the project
   * @param limit Maximum number of rows to return (default 50)
   * @param role The viewer's role, or `undefined` for an anonymous viewer
   * @param options.keysOnly Return only writes made through a key
   * @returns Activity rows newest-first with user, key and ticket joins
   */
  static async listForProject(projectID: string, limit = 50, role: Role | undefined, options: { keysOnly?: boolean } = {}) {
    const isMember = !!role?.memberships.has(projectID);
    const rows = await db.query.ticketActivity.findMany({
      where: activity =>
        and(
          eq(activity.projectID, projectID),
          options.keysOnly ? isNotNull(activity.keyID) : undefined,
          exists(
            db
              .select({ id: tickets.id })
              .from(tickets)
              .where(and(eq(tickets.id, activity.ticketID), isNull(tickets.deletedAt), isMember ? undefined : eq(tickets.visibility, "public")))
          ),
          partnerVisibleCondition(activity, role),
          parentVisibleCondition(activity, role)
        ),
      orderBy: [desc(ticketActivity.createdAt)],
      limit,
      with: {
        user: { columns: { id: true, name: true, avatarURL: true } },
        key: { columns: { name: true } },
        ticket: { columns: { id: true, number: true, title: true } },
      },
    });
    return rows.map(row => hideTextFromNonMembers(row, role));
  }

  /**
   * Returns recent activity rows across every non-deleted ticket in every
   * project the viewer can see, plus every private project listed on the home
   * page. Each row carries the acting user, the parent ticket's number and
   * title, and the project key so the homepage feed can link straight to the
   * source ticket without any client-side join. A listed private project is
   * `isLocked` for viewers who are not members. Its events pass through
   * {@link redactLockedEvent}, so no ticket text leaves the API. In a public
   * project, only members get description and comment text.
   * @param limit Maximum number of rows to return (default 20)
   * @param options.role The viewer's role, or `undefined` for an anonymous viewer
   * @returns Activity rows newest-first with user, ticket, and project joins
   */
  static async listGlobal(limit = 20, options: { role?: Role } = {}) {
    const { role } = options;
    const visibilityClause = visibilityWhere(role);
    const feedClause = visibilityClause ? requireCondition(or(visibilityClause, listedPrivateWhere)) : undefined;

    const rows = await db.query.ticketActivity.findMany({
      where: activity =>
        and(
          exists(
            db
              .select({ id: tickets.id })
              .from(tickets)
              .innerJoin(projects, eq(tickets.projectID, projects.id))
              .where(and(eq(tickets.id, activity.ticketID), isNull(tickets.deletedAt), feedClause))
          ),
          partnerVisibleCondition(activity, role),
          parentVisibleCondition(activity, role)
        ),
      orderBy: [desc(ticketActivity.createdAt)],
      limit,
      with: {
        user: { columns: { id: true, name: true, avatarURL: true } },
        key: { columns: { name: true } },
        ticket: {
          columns: { id: true, number: true, title: true },
          with: { project: { columns: { id: true, key: true, visibility: true } } },
        },
      },
    });

    return rows.map(({ ticket, ...rest }) => {
      const hasFullAccess = role?.memberships.has(ticket.project.id);
      const isLocked = ticket.project.visibility === "private" && !hasFullAccess;
      const event = {
        ...hideTextFromNonMembers(rest, role),
        ticket: { id: ticket.id, number: ticket.number, title: ticket.title },
        project: { key: ticket.project.key, isLocked },
      };
      return isLocked ? redactLockedEvent(event) : event;
    });
  }
}
