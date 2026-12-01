import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ACTIVITY_LIMIT_MAX, McpService } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { projectKey, READ_ONLY, ticketRef } from "../inputs";
import { runTool } from "../respond";

/** Registers the activity tools. */
export function registerActivityTools(server: McpServer, caller: McpCaller) {
  server.registerTool(
    "get_activity",
    {
      description: "Fetch recent activity for one project. Each entry carries the ticket ref, the field that changed, and human-readable old/new values.",
      inputSchema: {
        project: projectKey.describe("Project key, e.g. 'DASH'."),
        limit: z.number().int().min(1).max(ACTIVITY_LIMIT_MAX).optional().describe("Maximum rows. Default 30, max 100."),
      },
      annotations: READ_ONLY,
    },
    ({ project, limit }) => runTool(caller, "get_activity", READ_ONLY, () => McpService.getActivity(caller.role, project, limit))
  );

  server.registerTool(
    "get_ticket_activity",
    {
      description: "Fetch the full activity log for one ticket: every field change, comment, link, and attachment event.",
      inputSchema: { ref: ticketRef.describe("Ticket ref, e.g. 'DASH-12'.") },
      annotations: READ_ONLY,
    },
    ({ ref }) => runTool(caller, "get_ticket_activity", READ_ONLY, () => McpService.getTicketActivity(caller.role, ref))
  );
}
