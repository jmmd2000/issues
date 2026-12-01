import type { Role } from "../lib/access";

/** Who is calling the MCP tools. */
export interface McpCaller {
  userID: string;
  role: Role;
}
