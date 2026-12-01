import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpService } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { projectKey, READ_ONLY } from "../inputs";
import { runTool } from "../respond";

const keyInput = { key: projectKey.describe("Project key, e.g. 'DASH'.") };

/** Registers the project tools. */
export function registerProjectTools(server: McpServer, caller: McpCaller) {
  server.registerTool(
    "list_projects",
    {
      description: "List every project the authenticated user is a member of, returned as { key, name } pairs.",
      annotations: READ_ONLY,
    },
    () => runTool(caller, "list_projects", READ_ONLY, () => McpService.listProjects(caller.role))
  );

  server.registerTool(
    "get_project",
    {
      description: "Fetch one project with its members, statuses, and labels. Call this before mutations to learn the valid status slugs and label names, instead of guessing and getting a 400.",
      inputSchema: keyInput,
      annotations: READ_ONLY,
    },
    ({ key }) => runTool(caller, "get_project", READ_ONLY, () => McpService.getProject(caller.role, key))
  );

  server.registerTool(
    "list_members",
    {
      description: "List the members of a project: name + email + role. Use when you only need the assignee pool.",
      inputSchema: keyInput,
      annotations: READ_ONLY,
    },
    ({ key }) => runTool(caller, "list_members", READ_ONLY, () => McpService.listMembers(caller.role, key))
  );

  server.registerTool(
    "list_statuses",
    {
      description: "List the statuses of a project in display order. Each entry has a name (display), slug (for API calls), and category.",
      inputSchema: keyInput,
      annotations: READ_ONLY,
    },
    ({ key }) => runTool(caller, "list_statuses", READ_ONLY, () => McpService.listStatuses(caller.role, key))
  );

  server.registerTool(
    "list_labels",
    {
      description: "List the labels available on a project, alphabetised. Each entry has a name + hex colour.",
      inputSchema: keyInput,
      annotations: READ_ONLY,
    },
    ({ key }) => runTool(caller, "list_labels", READ_ONLY, () => McpService.listLabels(caller.role, key))
  );

  server.registerTool(
    "get_stats",
    {
      description: "Get ticket counts for a project: total / open / closed / last activity + a per-member breakdown keyed by user name.",
      inputSchema: keyInput,
      annotations: READ_ONLY,
    },
    ({ key }) => runTool(caller, "get_stats", READ_ONLY, () => McpService.getStats(caller.role, key))
  );
}
