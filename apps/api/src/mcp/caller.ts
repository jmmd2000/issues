import type { Role } from "../lib/access";
import type { KeyAccess } from "../lib/types";

/** Who is calling the MCP tools, and through which key. */
export interface McpCaller {
  userID: string;
  role: Role;
  keyID: string;
  access: KeyAccess;
}
