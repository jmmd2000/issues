import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { LINK_TYPES } from "@issues/shared";
import { McpService } from "../../services/mcpService";
import type { McpCaller } from "../caller";
import { DELETES, READ_ONLY, ticketRef, WRITES } from "../inputs";
import { runTool } from "../respond";

const linkInput = {
  ref: ticketRef.describe("The ticket the link starts from (source side)."),
  target: ticketRef.describe("The other ticket (target side). Must live in any project the user can see."),
  linkType: z.enum(LINK_TYPES).describe("Link relationship: one of blocks, depends_on, duplicates, relates_to, clones."),
};

/** Registers the link tools. */
export function registerLinkTools(server: McpServer, caller: McpCaller) {
  server.registerTool(
    "list_links",
    {
      description: "List every link involving a ticket, outgoing and incoming combined. Each entry shows the partner ref, title, status, link type, and direction.",
      inputSchema: { ref: ticketRef.describe("Ticket ref to list links for.") },
      annotations: READ_ONLY,
    },
    ({ ref }) => runTool(caller, "list_links", READ_ONLY, () => McpService.listLinks(caller.role, ref))
  );

  server.registerTool(
    "add_link",
    {
      description: "Add a link from one ticket to another. The first ref is the source; the link type describes how it relates to the target (blocks / depends_on / duplicates / relates_to / clones).",
      inputSchema: linkInput,
      annotations: WRITES,
    },
    ({ ref, target, linkType }) => runTool(caller, "add_link", WRITES, () => McpService.addLink(caller.role, caller.userID, ref, { target, linkType }))
  );

  server.registerTool(
    "remove_link",
    {
      description: "Remove a link between two tickets. Only the canonical (source -> target) direction is matched; to remove an incoming link, call this from the other side.",
      inputSchema: linkInput,
      annotations: DELETES,
    },
    ({ ref, target, linkType }) =>
      runTool(caller, "remove_link", DELETES, async () => {
        await McpService.removeLink(caller.role, caller.userID, ref, { target, linkType });
        return { removed: true };
      })
  );
}
