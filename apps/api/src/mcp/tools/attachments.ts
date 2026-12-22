import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { McpService } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { attachmentFilename, READ_ONLY, ticketRef, WRITES } from "../inputs";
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

  server.registerTool(
    "add_attachment",
    {
      description: [
        "Attach a file to a ticket, such as a picture or a log. This returns a one-time uploadURL, not an attachment. Send the file's raw bytes to that address in a POST request, with no key and no form fields. Keep the quotes:",
        "curl --fail-with-body --data-binary @'/path/to/file.png' '<uploadURL>'",
        "The answer is { attachment: { id, filename } }.",
        "The address takes one file for this ticket and stops working at expiresAt, after five minutes. A failed upload also uses up the address, so call add_attachment again to retry. Anyone with the address can upload, so don't share it or write it down.",
        "The limits are the web app's: 10 attachments on a ticket and, unless the server sets its own, 10 MB a file. Images are resized to fit 1920x1080 and saved as WebP. Types: png, jpg, jpeg, webp, gif, avif, svg, tif, tiff, pdf, txt, md, csv, json, log, zip, tar, gz, tgz, 7z, diff, patch, sql.",
      ].join("\n"),
      inputSchema: {
        ref: ticketRef.describe("Ticket ref to attach the file to."),
        filename: attachmentFilename.describe("The name to show on the ticket, such as 'home-page.png'. Its extension must match the file's type."),
      },
      annotations: WRITES,
    },
    ({ ref, filename }) => runTool(caller, "add_attachment", WRITES, () => McpService.createUpload(caller.role, caller, ref, filename))
  );
}
