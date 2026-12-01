import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createProjectSchema } from "../../lib/projectInput";
import { McpService } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { projectKey, READ_ONLY, WRITES } from "../inputs";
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
    "create_project",
    {
      description:
        "Create a project, with the same fields and rules as the new project form. It gets the default statuses and labels, and you become its owner. Key: 2 to 6 letters, not already in use. Use letters only, so ticket refs like KEY-1 work with these tools. Name: up to 25 characters. Returns the new key and name.",
      inputSchema: createProjectSchema.shape,
      annotations: WRITES,
    },
    input => runTool(caller, "create_project", WRITES, () => McpService.createProject(caller.role, caller.userID, input))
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
