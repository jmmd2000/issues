import { and, asc, eq, ilike, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { formatTicketRef, parseTicketRef, STATUS_CATEGORIES } from "@issues/shared";
import type { LinkType } from "@issues/shared";
import { db } from "../db";
import { comments, labels, projects, statuses, ticketLabels, ticketLinks, tickets, users } from "../db/schema";
import { loadKeyRole, type Role } from "../lib/access";
import { mimeTypeFromFilename } from "../lib/images";
import type { CreateProjectInput } from "../lib/projectInput";
import type {
  ActivityValue,
  CompactActivity,
  CompactAttachment,
  CompactComment,
  CompactLabel,
  CompactLink,
  CompactProject,
  CompactProjectDetail,
  CompactSearchPage,
  CompactStats,
  CompactStatus,
  CompactTicket,
  CompactSubticket,
  CompactTicketDetail,
  CompactTrashedTicket,
  Priority,
  SearchSortColumn,
  SearchSortDirection,
  StatusCategory,
} from "../lib/types";
import { createUploadAddress, UPLOAD_ADDRESS_REFUSED_MESSAGE, type PendingUpload } from "../lib/uploadAddresses";
import { ActivityService } from "./activityService";
import { AttachmentService } from "./attachmentService";
import { CommentService } from "./commentService";
import { KeyService } from "./keyService";
import { ProjectService } from "./projectService";
import { SearchService } from "./searchService";
import { TicketLinkService } from "./ticketLinkService";
import { TicketService } from "./ticketService";
import { TicketCreation } from "./tickets/creation";
import { TicketListing } from "./tickets/listing";
import { TicketTrash } from "./tickets/trash";

const SEARCH_PER_PAGE_DEFAULT = 25;
export const SEARCH_PER_PAGE_MAX = 50;
const ACTIVITY_LIMIT_DEFAULT = 30;
export const ACTIVITY_LIMIT_MAX = 100;

/** The extra lists `getTicket` can return with a ticket. */
export const TICKET_INCLUDES = ["comments", "links", "subtickets"] as const;
export type TicketInclude = (typeof TICKET_INCLUDES)[number];

export type McpTicketBundle = {
  ticket: CompactTicketDetail;
  comments?: CompactComment[];
  links?: CompactLink[];
  subtickets?: CompactSubticket[];
};

/** Who makes a write through MCP, and the key it came through. */
export type McpWriter = {
  userID: string;
  keyID: string;
};

export type McpSearchParams = {
  q?: string;
  projectKey?: string;
  statusSlugs?: string[];
  statusCategories?: StatusCategory[];
  priorities?: Priority[];
  labelNames?: string[];
  assigneeNames?: string[];
  parentTicketRef?: string;
  page?: number;
  perPage?: number;
  sortBy?: SearchSortColumn;
  sortDirection?: SearchSortDirection;
};

export type McpCloneInput = {
  title: string;
  description?: string;
  statusSlug?: string;
  priority?: Priority;
  labels?: string[];
  assignee?: string | null;
  copyAttachments?: boolean;
};

export type McpLinkInput = {
  target: string;
  linkType: LinkType;
};

export type McpCreateInput = {
  projectKey: string;
  title: string;
  description?: string;
  statusSlug?: string;
  priority?: Priority;
  labels?: string[];
  assignee?: string | null;
  parentTicketRef?: string | null;
};

export type McpPatchInput = {
  title?: string;
  description?: string;
  statusSlug?: string;
  priority?: Priority;
  labels?: string[];
  addLabels?: string[];
  removeLabels?: string[];
  assignee?: string | null;
  parentTicketRef?: string | null;
};

type ProjectContext = { id: string; key: string; visibility: "public" | "private" };
type TicketContext = { ticketID: string; project: ProjectContext; number: number };

function toYYYYMMDD(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return date.toISOString().slice(0, 10);
}

function stringifyActivityValue(value: ActivityValue | null): string | null {
  if (!value) return null;
  if (value.value !== undefined) return value.value;
  if (value.name !== undefined) return value.name;
  if (value.excerpt !== undefined) return value.excerpt;
  if (value.body !== undefined) return value.body;
  if (value.title !== undefined) return value.title;
  if (value.filename !== undefined) return value.filename;
  return null;
}

export class McpService {
  /**
   * Lists every project the caller can act on, in compact form. Service users
   * see every project; human members see only their own.
   * @param role Authenticated caller's role
   * @returns Compact project list
   */
  static async listProjects(role: Role): Promise<{ projects: CompactProject[] }> {
    const baseQuery = db.select({ key: projects.key, name: projects.name }).from(projects);
    const rows = await baseQuery.where(inArray(projects.id, Array.from(role.memberships.keys()))).orderBy(asc(projects.key));
    return { projects: rows };
  }

  /**
   * Searches tickets visible to the user with optional filters. Results are
   * mapped to the compact ticket shape so MCP consumers see human-readable
   * status/label/priority strings instead of UUIDs.
   * @param userID Authenticated user
   * @param params Query, project key, and filters. `parentTicketRef` keeps only that ticket's direct children.
   * @throws HTTPException 404 if the parent ticket is not found
   * @returns Compact ticket list
   */
  static async searchTickets(role: Role, params: McpSearchParams): Promise<CompactSearchPage> {
    const perPage = Math.min(params.perPage ?? SEARCH_PER_PAGE_DEFAULT, SEARCH_PER_PAGE_MAX);
    const page = params.page ?? 1;
    const assigneeIDs = params.assigneeNames?.length ? await McpService.resolveAssigneeNames(params.assigneeNames) : undefined;
    const parent = params.parentTicketRef ? await McpService.resolveTicketRef(role, params.parentTicketRef) : undefined;

    const result = await SearchService.search(
      {
        q: params.q,
        projectKey: params.projectKey,
        statusSlugs: params.statusSlugs,
        statusCategories: params.statusCategories,
        priorities: params.priorities,
        labelNames: params.labelNames,
        assigneeIDs,
        parentTicketID: parent?.ticketID,
        page,
        perPage,
        sortBy: params.sortBy,
        sortDirection: params.sortDirection,
      },
      role
    );

    return {
      tickets: result.tickets.map(row => ({
        ref: formatTicketRef(row.project.key, row.number),
        title: row.title,
        status: row.status.name,
        priority: row.priority,
        labels: row.labels.map(label => label.name),
        created: toYYYYMMDD(row.createdAt),
        updated: toYYYYMMDD(row.updatedAt),
      })),
      total: result.total,
      page: result.page,
      perPage: result.perPage,
      hasNextPage: result.hasNextPage,
    };
  }

  /**
   * Fetches one ticket by its `ref`, with its full description. It can also
   * return the ticket's comments, links and subtickets in the same call.
   * @param role The caller's role
   * @param ref Ticket ref string, e.g. "DASH-12"
   * @param include The extra lists to return
   * @returns The ticket, and each list that was asked for
   */
  static async getTicket(role: Role, ref: string, include: readonly TicketInclude[] = []): Promise<McpTicketBundle> {
    const { project, number } = await McpService.resolveTicketRef(role, ref);
    const ticket = await TicketService.getTicketByNumber(project.id, number);

    const bundle: McpTicketBundle = {
      ticket: {
        ref: formatTicketRef(project.key, ticket.number),
        title: ticket.title,
        status: ticket.status.name,
        priority: ticket.priority,
        labels: ticket.labels.map(label => label.name).sort((a, b) => a.localeCompare(b)),
        created: toYYYYMMDD(ticket.createdAt),
        updated: toYYYYMMDD(ticket.updatedAt),
        description: ticket.description,
        assignee: ticket.assignee?.name ?? null,
        reporter: ticket.reporter.name,
        parentTicketRef: ticket.parent ? formatTicketRef(project.key, ticket.parent.number) : null,
      },
    };

    if (include.includes("subtickets")) {
      bundle.subtickets = ticket.children.map(child => ({
        ref: formatTicketRef(project.key, child.number),
        title: child.title,
        status: child.status.name,
        priority: child.priority,
      }));
    }
    if (include.includes("links")) bundle.links = (await McpService.listLinks(role, ref)).links;
    if (include.includes("comments")) bundle.comments = (await McpService.listComments(role, ref)).comments;
    return bundle;
  }

  /**
   * Creates a ticket. Resolves the status slug, label names, and assignee name
   * to IDs before delegating to {@link TicketCreation.createTicket}.
   * @param userID Authenticated user (used as reporter)
   * @param input Compact create payload
   * @returns Compact ticket summary
   */
  static async createTicket(role: Role, writer: McpWriter, input: McpCreateInput): Promise<{ ticket: CompactTicket }> {
    const project = await McpService.resolveProject(role, input.projectKey);

    const statusID = input.statusSlug ? await McpService.resolveStatusSlug(project.id, input.statusSlug) : await McpService.defaultStatusID(project.id);
    const labelIDs = input.labels ? await McpService.resolveLabelNames(project.id, input.labels) : undefined;
    const assigneeID = input.assignee === undefined ? undefined : input.assignee === null ? undefined : await McpService.resolveAssigneeName(input.assignee);
    const parentTicketID = await McpService.resolveParentTicketRef(project.id, input.parentTicketRef);

    const row = await TicketCreation.createTicket({
      projectID: project.id,
      reporterID: writer.userID,
      title: input.title,
      description: input.description,
      statusID,
      priority: input.priority,
      assigneeID,
      labelIDs,
      ...(parentTicketID && { parentTicketID }),
      keyID: writer.keyID,
    });

    return await McpService.compactSummaryFor(project, row.number);
  }

  /**
   * Patches a ticket. Any field omitted is left untouched. Passing
   * `assignee: null` clears the assignee.
   * @param userID Authenticated user
   * @param ref Ticket ref
   * @param patch Compact patch payload
   * @returns Compact ticket summary
   */
  static async patchTicket(role: Role, writer: McpWriter, ref: string, patch: McpPatchInput): Promise<{ ticket: CompactTicket }> {
    if (patch.labels !== undefined && (patch.addLabels?.length || patch.removeLabels?.length)) {
      throw new HTTPException(400, { message: "Cannot combine `labels` with `addLabels` or `removeLabels`." });
    }

    const context = await McpService.resolveTicketRef(role, ref);

    const statusID = patch.statusSlug ? await McpService.resolveStatusSlug(context.project.id, patch.statusSlug) : undefined;
    const labelIDs = await McpService.computeLabelDelta(context.ticketID, context.project.id, patch);
    const assigneeID = patch.assignee === undefined ? undefined : patch.assignee === null ? null : await McpService.resolveAssigneeName(patch.assignee);
    const parentTicketID = await McpService.resolveParentTicketRef(context.project.id, patch.parentTicketRef);

    await TicketService.patchTicket(
      context.ticketID,
      context.project.id,
      writer.userID,
      {
        ...(patch.title !== undefined && { title: patch.title }),
        ...(patch.description !== undefined && { description: patch.description }),
        ...(statusID !== undefined && { statusID }),
        ...(patch.priority !== undefined && { priority: patch.priority }),
        ...(labelIDs !== undefined && { labelIDs }),
        ...(assigneeID !== undefined && { assigneeID }),
        ...(parentTicketID !== undefined && { parentTicketID }),
      },
      writer.keyID
    );

    return await McpService.compactSummaryFor(context.project, context.number);
  }

  /**
   * Adds a comment to a ticket.
   * @param userID Authenticated user (used as author)
   * @param ref Ticket ref
   * @param body Markdown body
   * @returns The new comment id
   */
  static async addComment(role: Role, writer: McpWriter, ref: string, body: string): Promise<{ commentID: string }> {
    const context = await McpService.resolveTicketRef(role, ref);
    const comment = await CommentService.createComment(context.ticketID, writer.userID, body, writer.keyID);
    return { commentID: comment.id };
  }

  /**
   * Lists every non-deleted comment on a ticket in chronological order.
   * Soft-deleted comments are excluded so the MCP consumer sees only live
   * discussion.
   * @param userID Authenticated user
   * @param ref Ticket ref
   * @returns Compact comment list
   */
  static async listComments(role: Role, ref: string): Promise<{ comments: CompactComment[] }> {
    const context = await McpService.resolveTicketRef(role, ref);
    const rows = await CommentService.listForTicket(context.ticketID);
    const live = rows.filter(row => !row.isDeleted);

    return {
      comments: live.map(row => ({
        id: row.id,
        body: row.body ?? "",
        by: row.author.name,
        at: row.createdAt,
        edited: row.editedAt !== null,
      })),
    };
  }

  /**
   * Returns the most recent activity entries for a project, mapped to compact
   * shape with stringified old/new values.
   * @param userID Authenticated user
   * @param projectKey Project key
   * @param limit Maximum rows (default 30, max 100)
   * @returns Compact activity feed
   */
  static async getActivity(role: Role, projectKey: string, limit?: number): Promise<{ activity: CompactActivity[] }> {
    const project = await McpService.resolveProject(role, projectKey);
    const cappedLimit = Math.min(limit ?? ACTIVITY_LIMIT_DEFAULT, ACTIVITY_LIMIT_MAX);
    const rows = await ActivityService.listForProject(project.id, cappedLimit, role);

    return {
      activity: rows.map(row => ({
        ref: formatTicketRef(project.key, row.ticket?.number ?? 0),
        action: row.action,
        field: row.fieldName,
        oldValue: stringifyActivityValue(row.oldValue),
        newValue: stringifyActivityValue(row.newValue),
        by: row.user?.name ?? "system",
        via: row.key?.name ?? null,
        at: row.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Returns a project with the lists an assistant needs to make valid mutations:
   * members, statuses, and labels. Stats are excluded — call `getStats`
   * for those.
   * @param userID Authenticated user
   * @param projectKey Project key
   */
  static async getProject(role: Role, projectKey: string): Promise<{ project: CompactProjectDetail }> {
    const project = await db.query.projects.findFirst({
      where: eq(projects.key, projectKey.toUpperCase()),
      columns: { id: true, key: true, name: true, description: true, visibility: true },
      with: {
        statuses: { columns: { name: true, slug: true, category: true, position: true } },
        labels: { columns: { name: true, colour: true } },
        members: {
          columns: { role: true },
          with: { user: { columns: { id: true, name: true, email: true } } },
        },
      },
    });
    const notFound = new HTTPException(404, { message: `Project ${projectKey} not found.` });
    if (!project) throw notFound;
    if (!role.memberships.has(project.id)) throw notFound;

    return {
      project: {
        key: project.key,
        name: project.name,
        description: project.description,
        members: project.members.map(member => ({ name: member.user.name, email: member.user.email, role: member.role })),
        statuses: project.statuses.slice().sort(McpService.compareStatuses).map(McpService.toCompactStatus),
        labels: project.labels
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(McpService.toCompactLabel),
      },
    };
  }

  /**
   * Creates a project with the default statuses and labels. The caller becomes its owner.
   * @param role The caller's role
   * @param userID The caller
   * @param input The new project's fields, with the same rules as the new project form
   * @returns The new project's key and name
   * @throws HTTPException 409 when the key is already in use
   */
  static async createProject(role: Role, writer: McpWriter, input: CreateProjectInput): Promise<{ project: CompactProject }> {
    const project = await ProjectService.createProjectUnlessKeyTaken(input, writer.userID, role);
    return { project: { key: project.key, name: project.name } };
  }

  /**
   * Returns ticket counts for a project, including a per-member breakdown
   * keyed by user name (not ID) so an assistant can read it.
   */
  static async getStats(role: Role, projectKey: string): Promise<{ stats: CompactStats }> {
    const project = await McpService.resolveProject(role, projectKey);
    const stats = await ProjectService.getStats(project.id, role);

    const memberIDs = Object.keys(stats.byMember);
    const nameRows = memberIDs.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, memberIDs)) : [];
    const nameByID = new Map(nameRows.map(row => [row.id, row.name]));

    const byMember: CompactStats["byMember"] = {};
    for (const [id, value] of Object.entries(stats.byMember)) {
      const name = nameByID.get(id) ?? id;
      byMember[name] = value;
    }

    return {
      stats: {
        total: stats.totalTickets,
        open: stats.openTickets,
        closed: stats.closedTickets,
        lastActivityAt: stats.lastActivityAt,
        byMember,
      },
    };
  }

  /**
   * Per-ticket activity feed. Mirrors {@link McpService.getActivity} but
   * scoped to one ticket.
   */
  static async getTicketActivity(role: Role, ref: string): Promise<{ activity: CompactActivity[] }> {
    const context = await McpService.resolveTicketRef(role, ref);
    const rows = await ActivityService.listForTicket(context.ticketID, role);

    return {
      activity: rows.map(row => ({
        ref: formatTicketRef(context.project.key, context.number),
        action: row.action,
        field: row.fieldName,
        oldValue: stringifyActivityValue(row.oldValue),
        newValue: stringifyActivityValue(row.newValue),
        by: row.user?.name ?? "system",
        via: row.key?.name ?? null,
        at: row.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Soft-deletes a ticket. The row stays in the database with `deletedAt`
   * set, so `restoreTicket` can bring it back.
   */
  static async softDeleteTicket(role: Role, writer: McpWriter, ref: string): Promise<{ ref: string }> {
    const context = await McpService.resolveTicketRef(role, ref);
    await TicketTrash.softDeleteTicket(context.ticketID, context.project.id, writer.userID, writer.keyID);
    return { ref: formatTicketRef(context.project.key, context.number) };
  }

  /**
   * Lists the tickets in a project's trash, most recently trashed first.
   * @param role The caller's role
   * @param projectKey The project key
   * @param page The page, starting at 1
   * @param perPage Tickets per page
   * @returns One page of trashed tickets, and the total
   */
  static async listTrash(role: Role, projectKey: string, page = 1, perPage = SEARCH_PER_PAGE_DEFAULT): Promise<{ tickets: CompactTrashedTicket[]; total: number }> {
    const project = await McpService.resolveProject(role, projectKey);
    const result = await TicketListing.listTrashForProject(project.id, { page, perPage, sortBy: "updatedAt", sortDirection: "desc" });
    return {
      tickets: result.tickets.map(ticket => ({
        ref: formatTicketRef(project.key, ticket.number),
        title: ticket.title,
        trashed: toYYYYMMDD(ticket.deletedAt ?? ticket.updatedAt),
      })),
      total: result.total,
    };
  }

  /**
   * Restores a soft-deleted ticket. Fails 404 if the ref does not exist or
   * is not in the trash.
   */
  static async restoreTicket(role: Role, writer: McpWriter, ref: string): Promise<{ ticket: CompactTicket }> {
    const context = await McpService.resolveDeletedTicketRef(role, ref);
    await TicketTrash.restoreTicket(context.ticketID, context.project.id, writer.userID, writer.keyID);
    return await McpService.compactSummaryFor(context.project, context.number);
  }

  /**
   * Clones a ticket. The new ticket lives in the same project; fields default
   * to the source's values unless overridden. `copyAttachments` controls
   * whether attachment rows are duplicated (storage bytes are reused).
   */
  static async cloneTicket(role: Role, writer: McpWriter, ref: string, input: McpCloneInput): Promise<{ ticket: CompactTicket }> {
    const context = await McpService.resolveTicketRef(role, ref);
    const source = await TicketService.getTicketByNumber(context.project.id, context.number);

    const statusID = input.statusSlug ? await McpService.resolveStatusSlug(context.project.id, input.statusSlug) : source.statusID;
    const labelIDs = input.labels ? await McpService.resolveLabelNames(context.project.id, input.labels) : source.labels.map(label => label.id);
    const assigneeID = input.assignee === undefined ? (source.assignee?.id ?? undefined) : input.assignee === null ? undefined : await McpService.resolveAssigneeName(input.assignee);
    // A private project refuses any ticket visibility, because every ticket in it is already hidden.
    const visibility = context.project.visibility === "public" ? source.visibility : undefined;

    const clone = await TicketCreation.cloneTicket(source.id, context.project.id, writer.userID, {
      projectID: context.project.id,
      reporterID: writer.userID,
      title: input.title,
      description: input.description ?? source.description,
      statusID,
      priority: input.priority ?? source.priority,
      assigneeID,
      labelIDs,
      visibility,
      copyAttachments: input.copyAttachments ?? false,
      keyID: writer.keyID,
    });

    return await McpService.compactSummaryFor(context.project, clone.number);
  }

  /**
   * Lists every link involving a ticket, in both directions.
   */
  static async listLinks(role: Role, ref: string): Promise<{ links: CompactLink[] }> {
    const context = await McpService.resolveTicketRef(role, ref);
    const rows = await TicketLinkService.listForTicket(context.ticketID, role);

    return {
      links: rows.map(row => ({
        ref: formatTicketRef(row.ticket.projectKey, row.ticket.number),
        title: row.ticket.title,
        status: row.ticket.status.name,
        linkType: row.linkType,
        direction: row.direction,
      })),
    };
  }

  /**
   * Adds a link from `ref` to `input.target` of type `input.linkType`. The
   * viewing ticket is always stored as the source (outgoing direction).
   */
  static async addLink(role: Role, writer: McpWriter, ref: string, input: McpLinkInput): Promise<{ link: CompactLink }> {
    const context = await McpService.resolveTicketRef(role, ref);
    const source = await TicketService.getTicketByNumber(context.project.id, context.number);

    const link = await TicketLinkService.createLink({
      viewingTicketID: context.ticketID,
      viewingTicketRef: { number: source.number, title: source.title, projectKey: context.project.key },
      userID: writer.userID,
      role,
      targetRef: input.target,
      linkType: input.linkType,
      direction: "outgoing",
      keyID: writer.keyID,
    });

    return {
      link: {
        ref: formatTicketRef(link.ticket.projectKey, link.ticket.number),
        title: link.ticket.title,
        status: link.ticket.status.name,
        linkType: link.linkType,
        direction: link.direction,
      },
    };
  }

  /**
   * Removes the link between `ref` and `input.target` of type `input.linkType`.
   * Tries the canonical (outgoing) direction first; on miss, tries the inverse
   * so callers don't need to know which side stores the row.
   */
  static async removeLink(role: Role, writer: McpWriter, ref: string, input: McpLinkInput): Promise<void> {
    const context = await McpService.resolveTicketRef(role, ref);
    const partner = await TicketLinkService.resolveTargetRef(role, input.target);

    const [row] = await db
      .select({ id: ticketLinks.id })
      .from(ticketLinks)
      .where(
        and(
          eq(ticketLinks.linkType, input.linkType),
          or(
            and(eq(ticketLinks.sourceTicketID, context.ticketID), eq(ticketLinks.targetTicketID, partner.id)),
            and(eq(ticketLinks.sourceTicketID, partner.id), eq(ticketLinks.targetTicketID, context.ticketID))
          )
        )
      )
      .limit(1);
    if (!row) throw new HTTPException(404, { message: `Link not found: ${ref} ${input.linkType} ${input.target}` });

    await TicketLinkService.deleteLink(row.id, context.ticketID, writer.userID, writer.keyID);
  }

  /**
   * Edits a comment by id. The caller must own a project membership through
   * the comment's parent ticket; `CommentService.updateComment` then enforces
   * that only the author can rewrite their own comment.
   */
  static async updateComment(role: Role, writer: McpWriter, commentID: string, body: string): Promise<{ commentID: string }> {
    const ticketID = await McpService.resolveCommentTicket(role, commentID);
    const comment = await CommentService.updateComment(commentID, ticketID, writer.userID, body, writer.keyID);
    return { commentID: comment.id };
  }

  /**
   * Soft-deletes a comment by id. Membership + authorship checks mirror
   * {@link McpService.updateComment}.
   */
  static async deleteComment(role: Role, writer: McpWriter, commentID: string): Promise<void> {
    const ticketID = await McpService.resolveCommentTicket(role, commentID);
    await CommentService.softDeleteComment(commentID, ticketID, writer.userID, writer.keyID);
  }

  /**
   * Reads a text attachment on a ticket. A ticket the caller can't see is refused the same way as a missing one.
   * @param role The caller's role
   * @param ref The ticket ref
   * @param attachmentID The attachment's ID, from `listAttachments`
   * @returns The file name, MIME type and text
   */
  static async readAttachment(role: Role, ref: string, attachmentID: string): Promise<{ filename: string; mimeType: string; text: string }> {
    const context = await McpService.resolveTicketRef(role, ref);
    return await AttachmentService.readTextForTicket(attachmentID, context.ticketID);
  }

  /**
   * Lists every attachment on a ticket in compact form. Skips the storage key
   * (internal) and the FK ids; surfaces a public-style URL so an assistant can hand
   * the link to the user without round-tripping.
   */
  static async listAttachments(role: Role, ref: string): Promise<{ attachments: CompactAttachment[] }> {
    const context = await McpService.resolveTicketRef(role, ref);
    const rows = await AttachmentService.listForTicket(context.ticketID);

    return {
      attachments: rows.map(row => ({
        id: row.id,
        filename: row.filename,
        sizeBytes: row.sizeBytes,
        mimeType: row.mimeType,
        isImage: row.isImage,
        by: row.uploader.name,
        at: row.createdAt,
        url: row.url,
      })),
    };
  }

  /**
   * Makes a one-time address that accepts a file for a ticket.
   * @param role The caller's role
   * @param writer The caller and the key they use
   * @param ref The ticket ref
   * @param filename The name the attachment gets
   * @returns The address, and when it stops working
   * @throws HTTPException 404 when the ticket is missing or the caller can't see it
   */
  static async createUpload(role: Role, writer: McpWriter, ref: string, filename: string): Promise<{ uploadURL: string; expiresAt: string }> {
    await McpService.resolveTicketRef(role, ref);
    return createUploadAddress({ userID: writer.userID, keyID: writer.keyID, ref, filename });
  }

  /**
   * Attaches a file sent to an upload address. It checks the key and its access to the ticket
   * again, because either can change after the address was made.
   * @param upload The upload the address was made for
   * @param bytes The file's contents
   * @returns The new attachment's ID and file name
   * @throws HTTPException 404 when the key was revoked, or can't see the ticket any more
   */
  static async saveUpload(upload: PendingUpload, bytes: Buffer): Promise<{ id: string; filename: string }> {
    if (!(await KeyService.isActive(upload.keyID))) throw new HTTPException(404, { message: UPLOAD_ADDRESS_REFUSED_MESSAGE });

    const role = await loadKeyRole(upload.userID);
    const context = await McpService.resolveTicketRef(role, upload.ref);
    const attachment = await AttachmentService.uploadForTicket({
      ticketID: context.ticketID,
      uploaderID: upload.userID,
      filename: upload.filename,
      mimeType: mimeTypeFromFilename(upload.filename),
      bytes,
      keyID: upload.keyID,
    });
    return { id: attachment.id, filename: attachment.filename };
  }

  // -- resolution helpers ----------------------------------------------------

  private static toCompactStatus(status: { name: string; slug: string; category: CompactStatus["category"] }): CompactStatus {
    return { name: status.name, slug: status.slug, category: status.category };
  }

  private static toCompactLabel(label: { name: string; colour: string }): CompactLabel {
    return { name: label.name, colour: label.colour };
  }

  private static compareStatuses(a: { category: CompactStatus["category"]; name: string }, b: { category: CompactStatus["category"]; name: string }) {
    const categoryDelta = STATUS_CATEGORIES.indexOf(a.category) - STATUS_CATEGORIES.indexOf(b.category);
    if (categoryDelta !== 0) return categoryDelta;
    return a.name.localeCompare(b.name);
  }

  private static async resolveProject(role: Role, key: string): Promise<ProjectContext> {
    const [row] = await db.select({ id: projects.id, key: projects.key, visibility: projects.visibility }).from(projects).where(eq(projects.key, key.toUpperCase())).limit(1);

    const notFound = new HTTPException(404, { message: `Project ${key} not found.` });
    if (!row) throw notFound;
    if (!role.memberships.has(row.id)) throw notFound;

    return row;
  }

  private static async resolveTicketRef(role: Role, ref: string): Promise<TicketContext> {
    const parsed = parseTicketRef(ref);
    if (!parsed) throw new HTTPException(400, { message: `Invalid ticket ref: ${ref}` });

    const project = await McpService.resolveProject(role, parsed.projectKey);
    const [ticket] = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.projectID, project.id), eq(tickets.number, parsed.number), isNull(tickets.deletedAt)))
      .limit(1);

    if (!ticket) throw new HTTPException(404, { message: `Ticket ${ref} not found.` });
    return { ticketID: ticket.id, project, number: parsed.number };
  }

  private static async resolveCommentTicket(role: Role, commentID: string): Promise<string> {
    const [row] = await db
      .select({ ticketID: comments.ticketID, projectID: tickets.projectID })
      .from(comments)
      .innerJoin(tickets, eq(tickets.id, comments.ticketID))
      .where(eq(comments.id, commentID))
      .limit(1);
    if (!row) throw new HTTPException(404, { message: `Comment ${commentID} not found.` });
    if (!role.memberships.has(row.projectID)) {
      throw new HTTPException(404, { message: `Comment ${commentID} not found.` });
    }

    return row.ticketID;
  }

  private static async resolveDeletedTicketRef(role: Role, ref: string): Promise<TicketContext> {
    const parsed = parseTicketRef(ref);
    if (!parsed) throw new HTTPException(400, { message: `Invalid ticket ref: ${ref}` });

    const project = await McpService.resolveProject(role, parsed.projectKey);
    const [ticket] = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.projectID, project.id), eq(tickets.number, parsed.number), isNotNull(tickets.deletedAt)))
      .limit(1);

    if (!ticket) throw new HTTPException(404, { message: `Ticket ${ref} is not in the trash.` });
    return { ticketID: ticket.id, project, number: parsed.number };
  }

  private static async resolveStatusSlug(projectID: string, slug: string): Promise<string> {
    const [row] = await db
      .select({ id: statuses.id })
      .from(statuses)
      .where(and(eq(statuses.projectID, projectID), eq(statuses.slug, slug)))
      .limit(1);
    if (!row) throw new HTTPException(400, { message: `Unknown status slug: ${slug}` });
    return row.id;
  }

  /** Finds the status a new ticket gets when the caller names none: the project's first backlog status. */
  private static async defaultStatusID(projectID: string): Promise<string> {
    const [row] = await db
      .select({ id: statuses.id })
      .from(statuses)
      .where(and(eq(statuses.projectID, projectID), eq(statuses.category, "backlog")))
      .orderBy(asc(statuses.position), asc(statuses.createdAt))
      .limit(1);
    if (!row) throw new HTTPException(400, { message: "This project has no backlog status. Pass a statusSlug to choose one." });
    return row.id;
  }

  private static async resolveLabelNames(projectID: string, names: string[]): Promise<string[]> {
    if (!names.length) return [];
    const unique = Array.from(new Set(names));
    const rows = await db
      .select({ id: labels.id, name: labels.name })
      .from(labels)
      .where(and(eq(labels.projectID, projectID), inArray(labels.name, unique)));
    if (rows.length !== unique.length) {
      const found = new Set(rows.map(row => row.name));
      const missing = unique.filter(name => !found.has(name));
      throw new HTTPException(400, { message: `Unknown label name(s): ${missing.join(", ")}` });
    }
    return rows.map(row => row.id);
  }

  /**
   * Resolves a parent ticket ref to its UUID, scoped to a project. Cross-project
   * parents are rejected so MCP-driven epic/subticket hierarchies stay inside
   * one project — cross-project relationships go through `relates_to` links
   * instead.
   * @param projectID The project the parent must live in
   * @param ref `undefined` means not provided, `null` means explicit clear,
   *   a string ref is resolved against `projectID`.
   * @returns `undefined` to leave the field untouched, `null` to clear it, or
   *   the parent ticket's UUID.
   */
  private static async resolveParentTicketRef(projectID: string, ref: string | null | undefined): Promise<string | null | undefined> {
    if (ref === undefined) return undefined;
    if (ref === null) return null;
    const parsed = parseTicketRef(ref);
    if (!parsed) throw new HTTPException(400, { message: `Invalid parent ticket ref: ${ref}` });

    const [row] = await db
      .select({ id: tickets.id, projectID: tickets.projectID })
      .from(tickets)
      .innerJoin(projects, eq(tickets.projectID, projects.id))
      .where(and(eq(projects.key, parsed.projectKey), eq(tickets.number, parsed.number), isNull(tickets.deletedAt)))
      .limit(1);
    if (!row) throw new HTTPException(404, { message: `Parent ticket ${ref} not found.` });
    if (row.projectID !== projectID) {
      throw new HTTPException(400, { message: `Parent ticket ${ref} is in a different project.` });
    }
    return row.id;
  }

  private static async resolveAssigneeName(name: string): Promise<string> {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(ilike(users.name, name), eq(users.isService, false)))
      .limit(1);
    if (!row) throw new HTTPException(400, { message: `Unknown assignee: ${name}` });
    return row.id;
  }

  private static async resolveAssigneeNames(names: string[]): Promise<string[]> {
    const unique = Array.from(new Set(names));
    const rows = await db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(inArray(users.name, unique), eq(users.isService, false)));
    if (rows.length !== unique.length) {
      const found = new Set(rows.map(row => row.name));
      const missing = unique.filter(name => !found.has(name));
      throw new HTTPException(400, { message: `Unknown assignee(s): ${missing.join(", ")}` });
    }
    return rows.map(row => row.id);
  }

  private static async compactSummaryFor(project: ProjectContext, number: number): Promise<{ ticket: CompactTicket }> {
    const ticket = await TicketService.getTicketByNumber(project.id, number);
    return {
      ticket: {
        ref: formatTicketRef(project.key, ticket.number),
        title: ticket.title,
        status: ticket.status.name,
        priority: ticket.priority,
        labels: ticket.labels.map(label => label.name).sort((a, b) => a.localeCompare(b)),
        created: toYYYYMMDD(ticket.createdAt),
        updated: toYYYYMMDD(ticket.updatedAt),
      },
    };
  }

  /**
   * Resolves the label IDs that should land on a ticket after a patch. Returns
   * `undefined` to mean "don't touch labels". When `labels` is set it replaces
   * the full set; when `addLabels`/`removeLabels` are set, the current rows
   * are fetched and the delta is applied.
   */
  private static async computeLabelDelta(ticketID: string, projectID: string, patch: McpPatchInput): Promise<string[] | undefined> {
    if (patch.labels !== undefined) return await McpService.resolveLabelNames(projectID, patch.labels);
    if (!patch.addLabels?.length && !patch.removeLabels?.length) return undefined;

    const [addIDs, removeIDs, currentRows] = await Promise.all([
      patch.addLabels?.length ? McpService.resolveLabelNames(projectID, patch.addLabels) : Promise.resolve([] as string[]),
      patch.removeLabels?.length ? McpService.resolveLabelNames(projectID, patch.removeLabels) : Promise.resolve([] as string[]),
      db.select({ labelID: ticketLabels.labelID }).from(ticketLabels).where(eq(ticketLabels.ticketID, ticketID)),
    ]);

    const next = new Set(currentRows.map(row => row.labelID));
    for (const id of addIDs) next.add(id);
    for (const id of removeIDs) next.delete(id);
    return Array.from(next);
  }
}
