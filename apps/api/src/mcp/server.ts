import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getEnv } from "../lib/env";
import type { McpCaller } from "./caller";
import { registerActivityTools } from "./tools/activity";
import { registerAttachmentTools } from "./tools/attachments";
import { registerCommentTools } from "./tools/comments";
import { registerLinkTools } from "./tools/links";
import { registerProjectTools } from "./tools/projects";
import { registerTicketTools } from "./tools/tickets";

/**
 * Builds an MCP server with every tool, acting as one caller. The API builds one for each request,
 * so a tool always runs with the rights of the request that called it.
 * @param caller Who is calling the tools
 * @returns The server, ready to connect to a transport
 */
export function createMcpServer(caller: McpCaller): McpServer {
  const server = new McpServer({ name: "issues", version: getEnv().GIT_SHA });
  registerProjectTools(server, caller);
  registerTicketTools(server, caller);
  registerCommentTools(server, caller);
  registerLinkTools(server, caller);
  registerAttachmentTools(server, caller);
  registerActivityTools(server, caller);
  return server;
}
