import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { McpService } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { READ_ONLY, ticketRef } from "../inputs";
import { runTool } from "../respond";

/** Registers the attachment tools. */
export function registerAttachmentTools(server: McpServer, caller: McpCaller) {
  server.registerTool(
    "list_attachments",
    {
      description:
        "List every attachment on a ticket. Each entry has an id, filename, size, MIME type, uploader name, and a URL relative to the API origin. Pass the id to read_attachment to read a text file.",
      inputSchema: { ref: ticketRef.describe("Ticket ref to list attachments for.") },
      annotations: READ_ONLY,
    },
    ({ ref }) => runTool(caller, "list_attachments", READ_ONLY, () => McpService.listAttachments(caller.role, ref))
  );

  server.registerTool(
    "read_attachment",
    {
      description: "Read the contents of a text attachment on a ticket, such as a log, JSON, CSV or Markdown file. Images, files over 1 MB and files that aren't text are refused.",
      inputSchema: {
        ref: ticketRef.describe("Ticket ref the attachment is on."),
        id: z.uuid().describe("Attachment id from list_attachments."),
      },
      annotations: READ_ONLY,
    },
    ({ ref, id }) => runTool(caller, "read_attachment", READ_ONLY, () => McpService.readAttachment(caller.role, ref, id))
  );
}
