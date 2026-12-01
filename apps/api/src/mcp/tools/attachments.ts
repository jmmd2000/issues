import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpService } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { READ_ONLY, ticketRef } from "../inputs";
import { runTool } from "../respond";

/** Registers the attachment tools. */
export function registerAttachmentTools(server: McpServer, caller: McpCaller) {
  server.registerTool(
    "list_attachments",
    {
      description: "List every attachment on a ticket. Each entry has filename, size, MIME type, uploader name, and a URL relative to the API origin.",
      inputSchema: { ref: ticketRef.describe("Ticket ref to list attachments for.") },
      annotations: READ_ONLY,
    },
    ({ ref }) => runTool(caller, "list_attachments", READ_ONLY, () => McpService.listAttachments(caller.role, ref))
  );
}
