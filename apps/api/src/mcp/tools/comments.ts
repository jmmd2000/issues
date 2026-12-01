import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { McpService } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { commentBody, DELETES, READ_ONLY, ticketRef, WRITES } from "../inputs";
import { runTool } from "../respond";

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
    ({ ref, body }) => runTool(caller, "add_comment", WRITES, () => McpService.addComment(caller.role, caller.userID, ref, body))
  );

  server.registerTool(
    "list_comments",
    {
      description: "List every non-deleted comment on a ticket in chronological order.",
      inputSchema: { ref: ticketRef.describe("Ticket ref.") },
      annotations: READ_ONLY,
    },
    ({ ref }) => runTool(caller, "list_comments", READ_ONLY, () => McpService.listComments(caller.role, ref))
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
    ({ id, body }) => runTool(caller, "update_comment", WRITES, () => McpService.updateComment(caller.role, caller.userID, id, body))
  );

  server.registerTool(
    "delete_comment",
    {
      description: "Soft-delete a comment. Only the comment's author can delete. The thread keeps its shape; the deleted body is hidden.",
      inputSchema: { id: commentID.describe("Comment id to soft-delete.") },
      annotations: DELETES,
    },
    ({ id }) =>
      runTool(caller, "delete_comment", DELETES, async () => {
        await McpService.deleteComment(caller.role, caller.userID, id);
        return { deleted: true };
      })
  );
}
