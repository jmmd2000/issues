import { afterEach, describe, it, expect, vi } from "vitest";
import { HTTPException } from "hono/http-exception";
import type { CompactTicketDetail } from "../lib/types";
import type { McpTicketBundle } from "../services/mcpService";
import { errorResult } from "../mcp/respond";
import { renderTicketDetail } from "../mcp/tools/tickets";

const detail: CompactTicketDetail = {
  ref: "DASH-2",
  title: "Add login form",
  status: "Backlog",
  priority: "medium",
  labels: [],
  created: "2026-05-15",
  updated: "2026-05-15",
  description: "",
  assignee: null,
  reporter: "James",
  parentTicketRef: null,
};

describe("renderTicketDetail", () => {
  it("renders placeholders for an empty assignee, labels and description", () => {
    const rendered = renderTicketDetail({ ticket: detail });
    expect(rendered).toContain("Assignee: (unassigned)");
    expect(rendered).toContain("Labels: (none)");
    expect(rendered).toContain("(no description)");
  });

  it("renders the parent ref, or (none) when there is no parent", () => {
    expect(renderTicketDetail({ ticket: { ...detail, parentTicketRef: "DASH-1" } })).toContain("Parent: DASH-1");
    expect(renderTicketDetail({ ticket: detail })).toContain("Parent: (none)");
  });

  it("renders the comment id, so the caller can edit or delete the comment", () => {
    const bundle: McpTicketBundle = {
      ticket: detail,
      comments: [{ id: "3f5b2a4e-0000-4000-8000-000000000001", body: "Looks good", by: "James", at: "2026-05-16T10:00:00.000Z", edited: false }],
    };
    expect(renderTicketDetail(bundle)).toContain("3f5b2a4e-0000-4000-8000-000000000001");
  });

  it("marks an asked-for list that is empty, and leaves out lists that were not asked for", () => {
    const rendered = renderTicketDetail({ ticket: detail, subtickets: [] });
    expect(rendered).toContain("## Subtickets\n\n(none)");
    expect(rendered).not.toContain("## Comments");
  });
});

describe("errorResult", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the message of an error the API raises on purpose", () => {
    const result = errorResult(new HTTPException(404, { message: "Ticket DASH-9 not found." }), "get_ticket");
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "Ticket DASH-9 not found." }]);
  });

  it("hides the message of an unexpected error", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = errorResult(new Error("connection to 10.0.0.5 refused"), "get_ticket");
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).not.toContain("10.0.0.5");
  });
});
