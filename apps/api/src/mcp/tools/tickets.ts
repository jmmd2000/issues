import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PRIORITIES, STATUS_CATEGORIES } from "@issues/shared";
import { SEARCH_SORT_COLUMNS, SEARCH_SORT_DIRECTIONS } from "../../lib/constants";
import { McpService, SEARCH_PER_PAGE_MAX, TICKET_INCLUDES, type McpTicketBundle } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { assigneeName, DELETES, labelName, projectKey, READ_ONLY, statusSlug, ticketDescription, ticketRef, ticketTitle, WRITES } from "../inputs";
import { markdownResult, runTool } from "../respond";

const priority = z.enum(PRIORITIES);

const searchInput = {
  q: z.string().trim().min(1).max(200).optional().describe("Full-text query against title and description."),
  project: projectKey.optional().describe("Project key to scope the search to, e.g. 'DASH'."),
  status: z.array(statusSlug).optional().describe("Status slugs to filter by (e.g. ['in-progress'])."),
  statusCategory: z.array(z.enum(STATUS_CATEGORIES)).optional().describe("Status categories to filter by. ['backlog', 'active'] is every open ticket, whatever its status is called."),
  priority: z.array(priority).optional().describe("Priority levels to filter by."),
  label: z.array(labelName).optional().describe("Label names to filter by."),
  assignee: z.array(assigneeName).optional().describe("Assignee names to filter by."),
  parent: ticketRef.optional().describe("Ticket ref, e.g. 'DASH-12'. Returns only that ticket's direct children."),
  page: z.number().int().min(1).optional().describe("Page number (1-based). Defaults to 1."),
  perPage: z.number().int().min(1).max(SEARCH_PER_PAGE_MAX).optional().describe("Page size. Default 25, max 50. Response includes total + hasNextPage."),
  sortBy: z.enum(SEARCH_SORT_COLUMNS).optional().describe("Sort column. Defaults to 'relevance' when q is set, else 'updatedAt'."),
  sortDirection: z.enum(SEARCH_SORT_DIRECTIONS).optional().describe("Sort direction. Defaults to 'desc' (or 'asc' when sortBy = 'title')."),
};

const getInput = {
  ref: ticketRef.describe("Ticket ref, e.g. 'DASH-12'."),
  include: z.array(z.enum(TICKET_INCLUDES)).optional().describe("Extra lists to return with the ticket in the same call: 'comments', 'links' and 'subtickets'."),
};

const createInput = {
  project: projectKey.describe("Project key the ticket belongs to."),
  title: ticketTitle.describe("Ticket title."),
  description: ticketDescription.optional().describe("Markdown body."),
  statusSlug: statusSlug.optional().describe("Status slug. Defaults to the project's first backlog status."),
  priority: priority.optional().describe("Priority. Defaults to 'medium'."),
  labels: z.array(labelName).optional().describe("Label names to attach."),
  assignee: assigneeName.nullable().optional().describe("Assignee name. Pass null to leave unassigned."),
  parentTicketRef: ticketRef
    .nullable()
    .optional()
    .describe("Parent ticket ref in the same project (e.g. 'DASH-12'). Creates the new ticket as a subticket of the parent. Cross-project parents are rejected."),
};

const updateInput = {
  ref: ticketRef.describe("Ticket ref to patch."),
  title: ticketTitle.optional(),
  description: ticketDescription.optional(),
  statusSlug: statusSlug.optional(),
  priority: priority.optional(),
  labels: z.array(labelName).optional().describe("Replaces the full set of labels. Cannot combine with addLabels/removeLabels."),
  addLabels: z.array(labelName).optional().describe("Adds these labels without touching existing ones."),
  removeLabels: z.array(labelName).optional().describe("Removes these labels if present."),
  assignee: assigneeName.nullable().optional().describe("Assignee name, or null to clear."),
  parentTicketRef: ticketRef.nullable().optional().describe("Parent ticket ref in the same project, or null to clear the parent. Cycles (setting a descendant as a parent) are rejected with 400."),
};

const cloneInput = {
  ref: ticketRef.describe("Source ticket ref to clone from."),
  title: ticketTitle.describe("Title for the new clone."),
  description: ticketDescription.optional().describe("Override description. Defaults to the source's."),
  statusSlug: statusSlug.optional().describe("Override status slug. Defaults to the source's."),
  priority: priority.optional().describe("Override priority. Defaults to the source's."),
  labels: z.array(labelName).optional().describe("Override labels. Defaults to the source's."),
  assignee: assigneeName.nullable().optional().describe("Override assignee. Pass null to leave unassigned."),
  copyAttachments: z.boolean().optional().describe("If true, duplicate attachment rows. Default false."),
};

/**
 * Renders a ticket, and any lists that came with it, as Markdown, which an assistant reads more easily than JSON.
 * @param bundle The ticket and its lists
 * @returns The Markdown text
 */
export function renderTicketDetail(bundle: McpTicketBundle): string {
  const { ticket } = bundle;
  const headerParts = [`Status: ${ticket.status}`, `Priority: ${ticket.priority}`, `Created: ${ticket.created}`, `Updated: ${ticket.updated}`];
  const labels = ticket.labels.length ? `Labels: ${ticket.labels.join(", ")}` : "Labels: (none)";
  const assignee = ticket.assignee ?? "(unassigned)";
  const parent = ticket.parentTicketRef ?? "(none)";
  const lines = [
    `# ${ticket.ref}  ${ticket.title}`,
    "",
    headerParts.join("  |  "),
    labels,
    `Reporter: ${ticket.reporter}  |  Assignee: ${assignee}`,
    `Parent: ${parent}`,
    "",
    "---",
    "",
    ticket.description || "(no description)",
  ];

  if (bundle.subtickets) {
    lines.push("", "## Subtickets", "");
    if (!bundle.subtickets.length) lines.push("(none)");
    for (const subticket of bundle.subtickets) lines.push(`- ${subticket.ref}  ${subticket.title} (${subticket.status}, ${subticket.priority})`);
  }
  if (bundle.links) {
    lines.push("", "## Links", "");
    if (!bundle.links.length) lines.push("(none)");
    for (const link of bundle.links) lines.push(`- ${link.direction} ${link.linkType}: ${link.ref}  ${link.title} (${link.status})`);
  }
  if (bundle.comments) {
    lines.push("", "## Comments");
    if (!bundle.comments.length) lines.push("", "(none)");
    for (const comment of bundle.comments) {
      const edited = comment.edited ? ", edited" : "";
      lines.push("", `### ${comment.by}, ${comment.at.slice(0, 10)}${edited} (id ${comment.id})`, "", comment.body);
    }
  }
  return lines.join("\n");
}

/** Registers the ticket tools. */
export function registerTicketTools(server: McpServer, caller: McpCaller) {
  server.registerTool(
    "search_tickets",
    {
      description:
        "Search tickets visible to the user. Supports optional full-text query, filters (project, status, priority, label, assignee, parent), and sorting by relevance / updatedAt / createdAt / title. Returns compact summaries (max 50).",
      inputSchema: searchInput,
      annotations: READ_ONLY,
    },
    args =>
      runTool(caller, "search_tickets", READ_ONLY, () =>
        McpService.searchTickets(caller.role, {
          q: args.q,
          projectKey: args.project,
          statusSlugs: args.status,
          statusCategories: args.statusCategory,
          priorities: args.priority,
          labelNames: args.label,
          assigneeNames: args.assignee,
          parentTicketRef: args.parent,
          page: args.page,
          perPage: args.perPage,
          sortBy: args.sortBy,
          sortDirection: args.sortDirection,
        })
      )
  );

  server.registerTool(
    "get_ticket",
    {
      description: "Fetch one ticket by its ref (e.g. 'DASH-12') with its full description. Pass include to get its comments, links and subtickets in the same call.",
      inputSchema: getInput,
      annotations: READ_ONLY,
    },
    ({ ref, include }) =>
      runTool(
        caller,
        "get_ticket",
        READ_ONLY,
        () => McpService.getTicket(caller.role, ref, include),
        bundle => markdownResult(renderTicketDetail(bundle))
      )
  );

  server.registerTool(
    "create_ticket",
    {
      description:
        "Create a new ticket. Provide project key + title; description, priority, labels, assignee, and parentTicketRef are optional. Pass parentTicketRef to create the ticket as a subticket of an existing ticket in the same project.",
      inputSchema: createInput,
      annotations: WRITES,
    },
    ({ project, ...rest }) => runTool(caller, "create_ticket", WRITES, () => McpService.createTicket(caller.role, caller.userID, { projectKey: project, ...rest }))
  );

  server.registerTool(
    "update_ticket",
    {
      description: "Patch any subset of editable fields on an existing ticket. Pass assignee: null to clear the assignee, parentTicketRef: null to clear the parent.",
      inputSchema: updateInput,
      annotations: WRITES,
    },
    ({ ref, ...patch }) => runTool(caller, "update_ticket", WRITES, () => McpService.patchTicket(caller.role, caller.userID, ref, patch))
  );

  server.registerTool(
    "trash_ticket",
    {
      description: "Move a ticket to the trash. It can be brought back with restore_ticket.",
      inputSchema: { ref: ticketRef.describe("Ticket ref to move to the trash.") },
      annotations: DELETES,
    },
    ({ ref }) => runTool(caller, "trash_ticket", DELETES, () => McpService.softDeleteTicket(caller.role, caller.userID, ref))
  );

  server.registerTool(
    "list_trash",
    {
      description: "List the tickets in a project's trash, most recently trashed first. Pass a ref to restore_ticket to bring one back.",
      inputSchema: {
        project: projectKey.describe("Project key, e.g. 'DASH'."),
        page: z.number().int().min(1).optional().describe("Page number (1-based). Defaults to 1."),
        perPage: z.number().int().min(1).max(SEARCH_PER_PAGE_MAX).optional().describe("Page size. Default 25, max 50."),
      },
      annotations: READ_ONLY,
    },
    ({ project, page, perPage }) => runTool(caller, "list_trash", READ_ONLY, () => McpService.listTrash(caller.role, project, page, perPage))
  );

  server.registerTool(
    "restore_ticket",
    {
      description: "Restore a soft-deleted ticket from the trash.",
      inputSchema: { ref: ticketRef.describe("Ref of a ticket currently in the trash.") },
      annotations: WRITES,
    },
    ({ ref }) => runTool(caller, "restore_ticket", WRITES, () => McpService.restoreTicket(caller.role, caller.userID, ref))
  );

  server.registerTool(
    "clone_ticket",
    {
      description: "Clone a ticket. The new ticket lives in the same project. Any field omitted defaults to the source ticket's value. Attachments are skipped unless copyAttachments is true.",
      inputSchema: cloneInput,
      annotations: WRITES,
    },
    ({ ref, ...input }) => runTool(caller, "clone_ticket", WRITES, () => McpService.cloneTicket(caller.role, caller.userID, ref, input))
  );
}
