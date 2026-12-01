import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { PRIORITIES } from "@issues/shared";
import { SEARCH_SORT_COLUMNS, SEARCH_SORT_DIRECTIONS } from "../../lib/constants";
import type { CompactTicketDetail } from "../../lib/types";
import { McpService, SEARCH_PER_PAGE_MAX } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { assigneeName, DELETES, labelName, projectKey, READ_ONLY, statusSlug, ticketDescription, ticketRef, ticketTitle, WRITES } from "../inputs";
import { markdownResult, runTool } from "../respond";

const priority = z.enum(PRIORITIES);

const searchInput = {
  q: z.string().trim().min(1).max(200).optional().describe("Full-text query against title and description."),
  project: projectKey.optional().describe("Project key to scope the search to, e.g. 'DASH'."),
  status: z.array(statusSlug).optional().describe("Status slugs to filter by (e.g. ['in-progress'])."),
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
  full: z.boolean().optional().describe("If true, return the full description instead of the 200-char excerpt. Response carries `descriptionTruncated` either way."),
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
 * Renders a ticket as Markdown, which an assistant reads more easily than JSON.
 * @param detail The ticket to render
 * @returns The Markdown text
 */
export function renderTicketDetail(detail: CompactTicketDetail): string {
  const headerParts = [`Status: ${detail.status}`, `Priority: ${detail.priority}`, `Created: ${detail.created}`, `Updated: ${detail.updated}`];
  const labels = detail.labels.length ? `Labels: ${detail.labels.join(", ")}` : "Labels: (none)";
  const assignee = detail.assignee ?? "(unassigned)";
  const parent = detail.parentTicketRef ?? "(none)";
  const bodyLines = detail.description ? [detail.description] : ["(no description)"];
  if (detail.descriptionTruncated) bodyLines.push("", "_Description truncated. Call get_ticket with full: true for the full body._");
  return [`# ${detail.ref}  ${detail.title}`, "", headerParts.join("  |  "), labels, `Reporter: ${detail.reporter}  |  Assignee: ${assignee}`, `Parent: ${parent}`, "", "---", "", ...bodyLines].join(
    "\n"
  );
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
      description: "Fetch one ticket by its ref (e.g. 'DASH-12'). Description is excerpted to 200 chars. Comments and links are not included; use list_comments / list_links for those.",
      inputSchema: getInput,
      annotations: READ_ONLY,
    },
    ({ ref, full }) =>
      runTool(
        caller,
        "get_ticket",
        READ_ONLY,
        () => McpService.getTicket(caller.role, ref, { full }),
        ({ ticket }) => markdownResult(renderTicketDetail(ticket))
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
    "delete_ticket",
    {
      description: "Soft-delete a ticket. The row stays in the trash and can be brought back with restore_ticket.",
      inputSchema: { ref: ticketRef.describe("Ticket ref to soft-delete. Can be restored with restore_ticket.") },
      annotations: DELETES,
    },
    ({ ref }) => runTool(caller, "delete_ticket", DELETES, () => McpService.softDeleteTicket(caller.role, caller.userID, ref))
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
