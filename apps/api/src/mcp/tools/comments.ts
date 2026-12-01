import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { McpService } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { commentBody, DELETES, READ_ONLY, ticketRef, WRITES } from "../inputs";
import { respond } from "../respond";

const commentID = z.uuid();

/** Registers the comment tools. */
export function registerCommentTools(server: McpServer, caller: McpCaller) {
  server.registerTool(
    "add_comment",
    {
      description: "Add a markdown comment to a ticket. Returns the new comment id.",
      inputSchema: {
        ref: ticketRef.describe("Ticket ref to comment on."),
        body: commentBody.describe("Markdown comment body."),
      },
      annotations: WRITES,
    },
    ({ ref, body }) => respond("add_comment", () => McpService.addComment(caller.role, caller.userID, ref, body))
  );

  server.registerTool(
    "list_comments",
    {
      description: "List every non-deleted comment on a ticket in chronological order.",
      inputSchema: { ref: ticketRef.describe("Ticket ref.") },
      annotations: READ_ONLY,
    },
    ({ ref }) => respond("list_comments", () => McpService.listComments(caller.role, ref))
  );

  server.registerTool(
    "update_comment",
    {
      description: "Edit a comment's body. Only the comment's author can edit. Pass the comment id from add_comment or list_comments.",
      inputSchema: {
        id: commentID.describe("Comment id returned by add_comment / list_comments."),
        body: commentBody.describe("Replacement markdown body."),
      },
      annotations: WRITES,
    },
    ({ id, body }) => respond("update_comment", () => McpService.updateComment(caller.role, caller.userID, id, body))
  );

  server.registerTool(
    "delete_comment",
    {
      description: "Soft-delete a comment. Only the comment's author can delete. The thread keeps its shape; the deleted body is hidden.",
      inputSchema: { id: commentID.describe("Comment id to soft-delete.") },
      annotations: DELETES,
    },
    ({ id }) =>
      respond("delete_comment", async () => {
        await McpService.deleteComment(caller.role, caller.userID, id);
        return { deleted: true };
      })
  );
}
