import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import app from "../index";
import { db } from "../db";
import { apiKeys, labels, projectMembers, statuses } from "../db/schema";
import { callTool, callToolForJSON, createAuthenticatedUser, createExtraUser, createKeyForUser, createLinkTargets, createProject, createTicketInProject, resetDatabase } from "./helpers";

let cookies: string;
let userID: string;
let projectID: string;
let bearerHeaders: Record<string, string>;

async function statusBySlug(slug: string) {
  const [row] = await db
    .select()
    .from(statuses)
    .where(and(eq(statuses.projectID, projectID), eq(statuses.slug, slug)))
    .limit(1);
  return row;
}

async function labelByName(name: string) {
  const [row] = await db
    .select()
    .from(labels)
    .where(and(eq(labels.projectID, projectID), eq(labels.name, name)))
    .limit(1);
  return row;
}

async function createTicketRow(overrides: { title?: string; statusSlug?: string; priority?: string; assignee?: string | null; labels?: string[] } = {}) {
  const status = await statusBySlug(overrides.statusSlug ?? "backlog");
  const labelIDs = overrides.labels ? await Promise.all(overrides.labels.map(async name => (await labelByName(name)).id)) : undefined;

  const res = await app.request("/api/projects/TEST/tickets", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({
      title: overrides.title ?? "Sample ticket",
      statusID: status.id,
      priority: overrides.priority,
      labelIDs,
    }),
  });
  const body = await res.json();
  return body.ticket;
}

async function setParent(ref: string, parentTicketRef: string) {
  await callToolForJSON("update_ticket", { ref, parentTicketRef }, bearerHeaders);
}

async function setupProject() {
  await resetDatabase();
  const auth = await createAuthenticatedUser();
  cookies = auth.cookies;
  userID = auth.user.id;
  const project = await createProject(cookies);
  projectID = project.id;
  const { key } = await createKeyForUser(userID);
  bearerHeaders = { Authorization: `Bearer ${key}` };
}

describe("POST /mcp authentication", () => {
  it("answers 401 to a tool call without credentials", async () => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_projects", arguments: {} } }),
    });
    expect(res.status).toBe(401);
  });
});

describe("list_projects", () => {
  beforeEach(setupProject);

  it("lists projects the user is a member of", async () => {
    const body = await callToolForJSON("list_projects", {}, bearerHeaders);
    expect(body.projects).toEqual([{ key: "TEST", name: "Test Project" }]);
  });

  it("excludes projects the user is not a member of", async () => {
    const other = await createExtraUser("Other", "other@test.com");
    await createProject(other.cookies, { key: "OTHER", name: "Other Project" });
    await db.delete(projectMembers).where(eq(projectMembers.userID, userID));

    const body = await callToolForJSON("list_projects", {}, bearerHeaders);
    expect(body.projects).toEqual([]);
  });
});

describe("create_ticket", () => {
  beforeEach(setupProject);

  it("creates a ticket using slug + label names + assignee name", async () => {
    const body = await callToolForJSON(
      "create_ticket",
      {
        project: "TEST",
        title: "Add login form",
        description: "Build the login form on the auth page.",
        statusSlug: "in-progress",
        priority: "high",
        labels: ["Bug", "Feature"],
        assignee: "Test User",
      },
      bearerHeaders
    );

    expect(body.ticket.ref).toBe("TEST-1");
    expect(body.ticket.title).toBe("Add login form");
    expect(body.ticket.status).toBe("In Progress");
    expect(body.ticket.priority).toBe("high");
    expect(body.ticket.labels).toEqual(["Bug", "Feature"]);
    expect(body.ticket.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("uses the project's first backlog status when statusSlug is omitted", async () => {
    const body = await callToolForJSON("create_ticket", { project: "TEST", title: "Quick capture" }, bearerHeaders);
    expect(body.ticket.status).toBe("Backlog");
  });

  it("uses the first backlog status when other categories have lower positions", async () => {
    await db
      .update(statuses)
      .set({ position: 1 })
      .where(eq(statuses.id, (await statusBySlug("done")).id));
    await db
      .update(statuses)
      .set({ position: 5 })
      .where(eq(statuses.id, (await statusBySlug("todo")).id));

    const body = await callToolForJSON("create_ticket", { project: "TEST", title: "Quick capture" }, bearerHeaders);
    expect(body.ticket.status).toBe("Todo");
  });

  it("refuses to default the status when the project has no backlog status", async () => {
    for (const slug of ["backlog", "todo"]) {
      await db
        .update(statuses)
        .set({ category: "active" })
        .where(eq(statuses.id, (await statusBySlug(slug)).id));
    }

    const result = await callTool("create_ticket", { project: "TEST", title: "Quick capture" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("refuses an unknown status slug", async () => {
    const result = await callTool("create_ticket", { project: "TEST", title: "x", statusSlug: "nope" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("refuses an unknown label name", async () => {
    const result = await callTool("create_ticket", { project: "TEST", title: "x", labels: ["NotALabel"] }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("refuses an unknown assignee name", async () => {
    const result = await callTool("create_ticket", { project: "TEST", title: "x", assignee: "Ghost User" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("refuses an assignee who is not a project member", async () => {
    await createExtraUser("Outsider", "outsider@test.com");

    const result = await callTool("create_ticket", { project: "TEST", title: "x", assignee: "Outsider" }, bearerHeaders);

    expect(result.isError).toBe(true);
    expect(result.text).toBe("Assignee is not a member of this project.");
  });

  it("refuses an unknown project key", async () => {
    const result = await callTool("create_ticket", { project: "ZZZZ", title: "x" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("search_tickets", () => {
  beforeEach(setupProject);

  it("filters by status category", async () => {
    await createTicketRow({ title: "Open one", statusSlug: "todo" });
    await createTicketRow({ title: "Open two", statusSlug: "in-progress" });
    await createTicketRow({ title: "Finished", statusSlug: "done" });

    const body = await callToolForJSON("search_tickets", { project: "TEST", statusCategory: ["backlog", "active"] }, bearerHeaders);
    const titles = body.tickets.map((ticket: { title: string }) => ticket.title).sort();
    expect(titles).toEqual(["Open one", "Open two"]);
  });

  it("filters by status slug and label name", async () => {
    await createTicketRow({ title: "Bug A", statusSlug: "in-progress", labels: ["Bug"] });
    await createTicketRow({ title: "Feat A", statusSlug: "in-progress", labels: ["Feature"] });
    await createTicketRow({ title: "Bug B", statusSlug: "backlog", labels: ["Bug"] });

    const body = await callToolForJSON("search_tickets", { project: "TEST", status: ["in-progress"], label: ["Bug"] }, bearerHeaders);
    expect(body.tickets.map((ticket: { title: string }) => ticket.title)).toEqual(["Bug A"]);
  });

  it("filters by parent and returns only direct children", async () => {
    await createTicketRow({ title: "Epic" });
    await createTicketRow({ title: "Child" });
    await createTicketRow({ title: "Grandchild" });
    await createTicketRow({ title: "Unrelated" });
    await setParent("TEST-2", "TEST-1");
    await setParent("TEST-3", "TEST-2");

    const body = await callToolForJSON("search_tickets", { parent: "TEST-1" }, bearerHeaders);
    expect(body.tickets.map((ticket: { title: string }) => ticket.title)).toEqual(["Child"]);
  });

  it("refuses a parent filter that names an unknown ticket", async () => {
    const result = await callTool("search_tickets", { parent: "TEST-999" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("refuses a parent filter that is not a ticket ref", async () => {
    const result = await callTool("search_tickets", { parent: "not-a-ref" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("filters by priority", async () => {
    await createTicketRow({ title: "Critical thing", priority: "critical" });
    await createTicketRow({ title: "Low thing", priority: "low" });

    const body = await callToolForJSON("search_tickets", { project: "TEST", priority: ["critical"] }, bearerHeaders);
    expect(body.tickets).toHaveLength(1);
    expect(body.tickets[0].title).toBe("Critical thing");
  });

  it("returns refs in KEY-NUM form and no UUIDs", async () => {
    await createTicketRow({ title: "Anything" });
    const body = await callToolForJSON("search_tickets", { project: "TEST" }, bearerHeaders);
    expect(body.tickets[0].ref).toMatch(/^TEST-\d+$/);
    expect(body.tickets[0]).not.toHaveProperty("id");
    expect(body.tickets[0]).not.toHaveProperty("statusID");
  });

  it("caps perPage at 50", async () => {
    const result = await callTool("search_tickets", { project: "TEST", perPage: 999 }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("returns total + page + hasNextPage in the response", async () => {
    await createTicketRow({ title: "One" });
    await createTicketRow({ title: "Two" });
    await createTicketRow({ title: "Three" });

    const body = await callToolForJSON("search_tickets", { project: "TEST", perPage: 2, page: 1 }, bearerHeaders);
    expect(body.total).toBe(3);
    expect(body.page).toBe(1);
    expect(body.perPage).toBe(2);
    expect(body.hasNextPage).toBe(true);
    expect(body.tickets).toHaveLength(2);
  });

  it("exposes the `created` field on each result", async () => {
    await createTicketRow();
    const body = await callToolForJSON("search_tickets", { project: "TEST" }, bearerHeaders);
    expect(body.tickets[0].created).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("sorts by title ascending when sortBy=title", async () => {
    await createTicketRow({ title: "Charlie" });
    await createTicketRow({ title: "Alpha" });
    await createTicketRow({ title: "Bravo" });

    const body = await callToolForJSON("search_tickets", { project: "TEST", sortBy: "title", sortDirection: "asc" }, bearerHeaders);
    expect(body.tickets.map((ticket: { title: string }) => ticket.title)).toEqual(["Alpha", "Bravo", "Charlie"]);
  });

  it("returns the most recent N when sortBy=updatedAt with perPage", async () => {
    await createTicketRow({ title: "First" });
    await new Promise(resolve => setTimeout(resolve, 5));
    await createTicketRow({ title: "Second" });
    await new Promise(resolve => setTimeout(resolve, 5));
    await createTicketRow({ title: "Third" });

    const body = await callToolForJSON("search_tickets", { project: "TEST", sortBy: "updatedAt", sortDirection: "desc", perPage: 2 }, bearerHeaders);
    expect(body.tickets.map((ticket: { title: string }) => ticket.title)).toEqual(["Third", "Second"]);
  });

  it("rejects an unknown sortBy", async () => {
    const result = await callTool("search_tickets", { project: "TEST", sortBy: "nope" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("get_ticket", () => {
  beforeEach(setupProject);

  it("returns compact detail with description excerpted and assignee name", async () => {
    await createTicketRow({ title: "Detail one", statusSlug: "in-progress", labels: ["Bug"] });

    const result = await callTool("get_ticket", { ref: "TEST-1" }, bearerHeaders);
    expect(result.isError).toBe(false);
    expect(result.text).toContain("# TEST-1  Detail one");
    expect(result.text).toContain("Status: In Progress");
    expect(result.text).toContain("Labels: Bug");
    expect(result.text).toContain("Reporter: Test User");
    expect(result.text).toContain("Assignee: (unassigned)");
    expect(result.text).not.toMatch(/comment/i);
  });

  it("shows no parent when the ticket has none", async () => {
    await createTicketRow({ title: "No parent" });

    const result = await callTool("get_ticket", { ref: "TEST-1" }, bearerHeaders);
    expect(result.text).toContain("Parent: (none)");
  });

  it("shows the parent ref", async () => {
    await createTicketRow({ title: "Epic" });
    await createTicketRow({ title: "Child" });
    await setParent("TEST-2", "TEST-1");

    const result = await callTool("get_ticket", { ref: "TEST-2" }, bearerHeaders);
    expect(result.text).toContain("Parent: TEST-1");
  });

  it("shows no parent when the parent is deleted", async () => {
    await createTicketRow({ title: "Epic" });
    await createTicketRow({ title: "Child" });
    await setParent("TEST-2", "TEST-1");
    await callToolForJSON("trash_ticket", { ref: "TEST-1" }, bearerHeaders);

    const result = await callTool("get_ticket", { ref: "TEST-2" }, bearerHeaders);
    expect(result.text).toContain("Parent: (none)");
  });

  it("refuses an unknown ref", async () => {
    const result = await callTool("get_ticket", { ref: "TEST-999" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("refuses a malformed ref", async () => {
    const result = await callTool("get_ticket", { ref: "not-a-ref" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("get_ticket include", () => {
  beforeEach(setupProject);

  it("returns the full description", async () => {
    const status = await statusBySlug("backlog");
    const long = "lorem ipsum ".repeat(60);
    await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Long", description: long, statusID: status.id }),
    });

    const result = await callTool("get_ticket", { ref: "TEST-1" }, bearerHeaders);
    expect(result.text).toContain(long.trim());
  });

  it("leaves out comments, links and subtickets unless asked", async () => {
    await createTicketRow({ title: "Parent" });
    await createTicketRow({ title: "Child" });
    await setParent("TEST-2", "TEST-1");
    await callToolForJSON("add_comment", { ref: "TEST-1", body: "A comment body" }, bearerHeaders);

    const result = await callTool("get_ticket", { ref: "TEST-1" }, bearerHeaders);
    expect(result.text).not.toContain("A comment body");
    expect(result.text).not.toContain("## Subtickets");
  });

  it("returns comments, links and subtickets in one call", async () => {
    await createTicketRow({ title: "Parent" });
    await createTicketRow({ title: "Child" });
    await createTicketRow({ title: "Blocker" });
    await setParent("TEST-2", "TEST-1");
    await callToolForJSON("add_link", { ref: "TEST-3", target: "TEST-1", linkType: "blocks" }, bearerHeaders);
    const { commentID } = await callToolForJSON("add_comment", { ref: "TEST-1", body: "A comment body" }, bearerHeaders);

    const result = await callTool("get_ticket", { ref: "TEST-1", include: ["comments", "links", "subtickets"] }, bearerHeaders);
    expect(result.isError).toBe(false);
    expect(result.text).toContain("TEST-2  Child");
    expect(result.text).toContain("TEST-3  Blocker");
    expect(result.text).toContain("A comment body");
    expect(result.text).toContain(commentID);
  });
});

describe("update_ticket label deltas", () => {
  beforeEach(setupProject);

  it("adds labels with addLabels without replacing existing ones", async () => {
    await createTicketRow({ labels: ["Bug"] });

    const body = await callToolForJSON("update_ticket", { ref: "TEST-1", addLabels: ["Feature"] }, bearerHeaders);
    expect(body.ticket.labels).toEqual(["Bug", "Feature"]);
  });

  it("removes labels with removeLabels", async () => {
    await createTicketRow({ labels: ["Bug", "Feature"] });

    const body = await callToolForJSON("update_ticket", { ref: "TEST-1", removeLabels: ["Bug"] }, bearerHeaders);
    expect(body.ticket.labels).toEqual(["Feature"]);
  });

  it("refuses labels combined with addLabels", async () => {
    await createTicketRow();
    const result = await callTool("update_ticket", { ref: "TEST-1", labels: ["Bug"], addLabels: ["Feature"] }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("update_comment and delete_comment", () => {
  beforeEach(setupProject);

  async function seedComment(): Promise<string> {
    await createTicketRow();
    const body = await callToolForJSON("add_comment", { ref: "TEST-1", body: "original" }, bearerHeaders);
    return body.commentID;
  }

  it("edits a comment by id", async () => {
    const id = await seedComment();
    await callToolForJSON("update_comment", { id, body: "edited" }, bearerHeaders);

    const body = await callToolForJSON("list_comments", { ref: "TEST-1" }, bearerHeaders);
    expect(body.comments[0].body).toBe("edited");
    expect(body.comments[0].edited).toBe(true);
  });

  it("deletes a comment by id", async () => {
    const id = await seedComment();
    await callToolForJSON("delete_comment", { id }, bearerHeaders);

    const body = await callToolForJSON("list_comments", { ref: "TEST-1" }, bearerHeaders);
    expect(body.comments).toEqual([]);
  });

  it("refuses an unknown comment id", async () => {
    const result = await callTool("update_comment", { id: "00000000-0000-0000-0000-000000000000", body: "x" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("list_attachments", () => {
  beforeEach(setupProject);

  it("returns empty for a ticket with no attachments", async () => {
    await createTicketRow();
    const body = await callToolForJSON("list_attachments", { ref: "TEST-1" }, bearerHeaders);
    expect(body.attachments).toEqual([]);
  });
});

describe("remove_link auto-direction", () => {
  beforeEach(setupProject);

  it("removes a link addressed from the target side", async () => {
    await createTicketRow({ title: "Source" });
    await createTicketRow({ title: "Target" });
    await callToolForJSON("add_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, bearerHeaders);

    // Address removal from the target side; canonical row stored on TEST-1.
    await callToolForJSON("remove_link", { ref: "TEST-2", target: "TEST-1", linkType: "blocks" }, bearerHeaders);

    const body = await callToolForJSON("list_links", { ref: "TEST-1" }, bearerHeaders);
    expect(body.links).toEqual([]);
  });
});

describe("update_ticket", () => {
  beforeEach(setupProject);

  it("patches status, priority, labels, and assignee in one call", async () => {
    await createTicketRow();

    const body = await callToolForJSON("update_ticket", { ref: "TEST-1", statusSlug: "in-review", priority: "high", labels: ["Bug", "Improvement"], assignee: "Test User" }, bearerHeaders);

    expect(body.ticket.status).toBe("In Review");
    expect(body.ticket.priority).toBe("high");
    expect(body.ticket.labels).toEqual(["Bug", "Improvement"]);
  });

  it("clears the assignee when assignee is null", async () => {
    await createTicketRow();
    await callToolForJSON("update_ticket", { ref: "TEST-1", assignee: "Test User" }, bearerHeaders);
    await callToolForJSON("update_ticket", { ref: "TEST-1", assignee: null }, bearerHeaders);

    const detail = await callTool("get_ticket", { ref: "TEST-1" }, bearerHeaders);
    expect(detail.text).toContain("Assignee: (unassigned)");
  });
});

describe("add_comment", () => {
  beforeEach(setupProject);

  it("adds a comment and returns its id", async () => {
    await createTicketRow();
    const body = await callToolForJSON("add_comment", { ref: "TEST-1", body: "looks good" }, bearerHeaders);
    expect(body.commentID).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("list_comments", () => {
  beforeEach(setupProject);

  it("returns live comments in chronological order", async () => {
    await createTicketRow();
    await callToolForJSON("add_comment", { ref: "TEST-1", body: "first" }, bearerHeaders);
    await new Promise(resolve => setTimeout(resolve, 5));
    await callToolForJSON("add_comment", { ref: "TEST-1", body: "second" }, bearerHeaders);

    const body = await callToolForJSON("list_comments", { ref: "TEST-1" }, bearerHeaders);
    expect(body.comments.map((comment: { body: string }) => comment.body)).toEqual(["first", "second"]);
    expect(body.comments[0].by).toBe("Test User");
    expect(body.comments[0].edited).toBe(false);
  });

  it("excludes soft-deleted comments", async () => {
    await createTicketRow();
    const { commentID } = await callToolForJSON("add_comment", { ref: "TEST-1", body: "to be deleted" }, bearerHeaders);
    await callToolForJSON("delete_comment", { id: commentID }, bearerHeaders);

    const body = await callToolForJSON("list_comments", { ref: "TEST-1" }, bearerHeaders);
    expect(body.comments).toEqual([]);
  });
});

describe("get_ticket_activity", () => {
  beforeEach(setupProject);

  it("records a parent change", async () => {
    await createTicketRow({ title: "Epic" });
    await createTicketRow({ title: "Child" });
    await setParent("TEST-2", "TEST-1");

    const body = await callToolForJSON("get_ticket_activity", { ref: "TEST-2" }, bearerHeaders);
    expect(body.activity.find((entry: { field: string | null }) => entry.field === "parentID")).toBeDefined();
  });
});

describe("get_activity", () => {
  beforeEach(setupProject);

  it("returns recent activity with stringified old/new values", async () => {
    await createTicketRow();
    await callToolForJSON("update_ticket", { ref: "TEST-1", priority: "high" }, bearerHeaders);

    const body = await callToolForJSON("get_activity", { project: "TEST" }, bearerHeaders);
    const priorityChange = body.activity.find((row: { field: string | null }) => row.field === "priority");
    expect(priorityChange).toBeDefined();
    expect(priorityChange.oldValue).toBe("medium");
    expect(priorityChange.newValue).toBe("high");
    expect(priorityChange.ref).toBe("TEST-1");
    expect(priorityChange.by).toBe("Test User");
  });

  it("refuses a call without a project", async () => {
    const result = await callTool("get_activity", {}, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("caps limit at 100", async () => {
    const result = await callTool("get_activity", { project: "TEST", limit: 200 }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("create_project", () => {
  beforeEach(setupProject);

  it("creates a project owned by the caller, with the default statuses and labels", async () => {
    const body = await callToolForJSON("create_project", { key: "plan", name: "Plans", description: "", visibility: "private" }, bearerHeaders);
    expect(body.project).toEqual({ key: "PLAN", name: "Plans" });

    const detail = await callToolForJSON("get_project", { key: "PLAN" }, bearerHeaders);
    expect(detail.project.members).toEqual([expect.objectContaining({ name: "Test User", role: "owner" })]);
    expect(detail.project.statuses.map((status: { slug: string }) => status.slug)).toContain("backlog");
    expect(detail.project.labels.map((label: { name: string }) => label.name)).toContain("Epic");
  });

  it("refuses a key that is already in use", async () => {
    const result = await callTool("create_project", { key: "TEST", name: "Again", description: "", visibility: "public" }, bearerHeaders);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/already/i);
  });

  it("refuses a name longer than the form allows", async () => {
    const result = await callTool("create_project", { key: "LONG", name: "x".repeat(26), description: "", visibility: "public" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("get_project", () => {
  beforeEach(setupProject);

  it("returns the project with members, statuses, and labels", async () => {
    const body = await callToolForJSON("get_project", { key: "TEST" }, bearerHeaders);
    expect(body.project.key).toBe("TEST");
    expect(body.project.members).toContainEqual({ name: "Test User", email: "test@test.com", role: "owner" });
    expect(body.project.statuses.map((status: { slug: string }) => status.slug)).toContain("in-progress");
    expect(body.project.labels.map((label: { name: string }) => label.name)).toContain("Bug");
  });

  it("hides a project the user is not a member of", async () => {
    const other = await createExtraUser("Other", "other@test.com");
    await createProject(other.cookies, { key: "OTHER", visibility: "private" });
    const result = await callTool("get_project", { key: "OTHER" }, bearerHeaders);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/not found/i);
  });
});

describe("get_stats", () => {
  beforeEach(setupProject);

  it("returns total / open / closed counts and per-member breakdown keyed by name", async () => {
    await createTicketRow({ title: "One" });
    await createTicketRow({ title: "Two", statusSlug: "done" });

    const body = await callToolForJSON("get_stats", { key: "TEST" }, bearerHeaders);
    expect(body.stats.total).toBe(2);
    expect(body.stats.open).toBe(1);
    expect(body.stats.closed).toBe(1);
    expect(body.stats.byMember).toHaveProperty("Test User");
    expect(body.stats.byMember["Test User"].reported).toBe(2);
  });
});

describe("trash_ticket", () => {
  beforeEach(setupProject);

  it("moves the ticket to the trash", async () => {
    await createTicketRow();
    await callToolForJSON("trash_ticket", { ref: "TEST-1" }, bearerHeaders);

    const detail = await callTool("get_ticket", { ref: "TEST-1" }, bearerHeaders);
    expect(detail.isError).toBe(true);
  });

  it("refuses a non-existent ticket", async () => {
    const result = await callTool("trash_ticket", { ref: "TEST-999" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("list_trash", () => {
  beforeEach(setupProject);

  it("lists only trashed tickets", async () => {
    await createTicketRow({ title: "Kept" });
    await createTicketRow({ title: "Trashed" });
    await callToolForJSON("trash_ticket", { ref: "TEST-2" }, bearerHeaders);

    const body = await callToolForJSON("list_trash", { project: "TEST" }, bearerHeaders);
    expect(body.total).toBe(1);
    expect(body.tickets).toEqual([expect.objectContaining({ ref: "TEST-2", title: "Trashed" })]);
  });

  it("refuses a project the caller is not a member of", async () => {
    const other = await createExtraUser("Other", "other@test.com");
    await createProject(other.cookies, { key: "OTHER", name: "Other Project", visibility: "private" });

    const result = await callTool("list_trash", { project: "OTHER" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("restore_ticket", () => {
  beforeEach(setupProject);

  it("restores a soft-deleted ticket", async () => {
    await createTicketRow();
    await callToolForJSON("trash_ticket", { ref: "TEST-1" }, bearerHeaders);
    await callToolForJSON("restore_ticket", { ref: "TEST-1" }, bearerHeaders);

    const detail = await callTool("get_ticket", { ref: "TEST-1" }, bearerHeaders);
    expect(detail.isError).toBe(false);
  });

  it("refuses a ticket that is not in the trash", async () => {
    await createTicketRow();
    const result = await callTool("restore_ticket", { ref: "TEST-1" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("clone_ticket", () => {
  beforeEach(setupProject);

  it("clones the source ticket with overrides applied", async () => {
    await createTicketRow({ title: "Source", priority: "high", labels: ["Bug"] });

    const body = await callToolForJSON("clone_ticket", { ref: "TEST-1", title: "Clone" }, bearerHeaders);
    expect(body.ticket.title).toBe("Clone");
    expect(body.ticket.priority).toBe("high");
    expect(body.ticket.labels).toEqual(["Bug"]);
    expect(body.ticket.ref).toBe("TEST-2");
  });

  it("refuses an unknown statusSlug override", async () => {
    await createTicketRow();
    const result = await callTool("clone_ticket", { ref: "TEST-1", title: "x", statusSlug: "nope" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("keeps the copy of a private ticket hidden from visitors", async () => {
    await createTicketInProject(cookies, "TEST", "Private source", "private");

    await callToolForJSON("clone_ticket", { ref: "TEST-1", title: "Private copy" }, bearerHeaders);

    const visitorResponse = await app.request("/api/projects/TEST/tickets/2");
    expect(visitorResponse.status).toBe(404);
    const memberResponse = await app.request("/api/projects/TEST/tickets/2", { headers: { Cookie: cookies } });
    expect(memberResponse.status).toBe(200);
  });

  it("keeps the copy of a public ticket public", async () => {
    await createTicketInProject(cookies, "TEST", "Public source", "public");

    await callToolForJSON("clone_ticket", { ref: "TEST-1", title: "Public copy" }, bearerHeaders);

    const visitorResponse = await app.request("/api/projects/TEST/tickets/2");
    expect(visitorResponse.status).toBe(200);
  });

  it("clones a ticket in a private project", async () => {
    await createProject(cookies, { key: "PRIV", name: "Private project", visibility: "private" });
    await createTicketInProject(cookies, "PRIV", "Source");

    const body = await callToolForJSON("clone_ticket", { ref: "PRIV-1", title: "Copy" }, bearerHeaders);
    expect(body.ticket.ref).toBe("PRIV-2");
  });
});

describe("get_ticket_activity for one ticket", () => {
  beforeEach(setupProject);

  it("returns only activity for the requested ticket", async () => {
    await createTicketRow({ title: "Watched" });
    await createTicketRow({ title: "Ignored" });
    await callToolForJSON("update_ticket", { ref: "TEST-1", priority: "high" }, bearerHeaders);

    const body = await callToolForJSON("get_ticket_activity", { ref: "TEST-1" }, bearerHeaders);
    expect(body.activity.every((row: { ref: string }) => row.ref === "TEST-1")).toBe(true);
    expect(body.activity.some((row: { field: string | null }) => row.field === "priority")).toBe(true);
  });
});

describe("ticket links", () => {
  beforeEach(setupProject);

  it("adds a link, lists it, and removes it", async () => {
    await createTicketRow({ title: "Source" });
    await createTicketRow({ title: "Target" });

    const addBody = await callToolForJSON("add_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, bearerHeaders);
    expect(addBody.link).toEqual({ ref: "TEST-2", title: "Target", status: "Backlog", linkType: "blocks", direction: "outgoing" });

    const listBody = await callToolForJSON("list_links", { ref: "TEST-1" }, bearerHeaders);
    expect(listBody.links).toHaveLength(1);
    expect(listBody.links[0].direction).toBe("outgoing");

    await callToolForJSON("remove_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, bearerHeaders);

    const afterBody = await callToolForJSON("list_links", { ref: "TEST-1" }, bearerHeaders);
    expect(afterBody.links).toEqual([]);
  });

  it("shows the inverse direction from the target side", async () => {
    await createTicketRow({ title: "Source" });
    await createTicketRow({ title: "Target" });
    await callToolForJSON("add_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, bearerHeaders);

    const body = await callToolForJSON("list_links", { ref: "TEST-2" }, bearerHeaders);
    expect(body.links).toHaveLength(1);
    expect(body.links[0].direction).toBe("incoming");
    expect(body.links[0].ref).toBe("TEST-1");
  });

  it("refuses a duplicate link", async () => {
    await createTicketRow({ title: "Source" });
    await createTicketRow({ title: "Target" });
    await callToolForJSON("add_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, bearerHeaders);

    const result = await callTool("add_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("refuses to remove a link that does not exist", async () => {
    await createTicketRow({ title: "Source" });
    await createTicketRow({ title: "Target" });
    const result = await callTool("remove_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("ticket link visibility", () => {
  let viewerHeaders: Record<string, string>;

  beforeEach(async () => {
    await setupProject();
    await createTicketRow({ title: "Source" });
    const { viewerUserID } = await createLinkTargets(cookies, projectID);
    const { key } = await createKeyForUser(viewerUserID);
    viewerHeaders = { Authorization: `Bearer ${key}` };
  });

  function addLink(target: string, headers: Record<string, string>) {
    return callTool("add_link", { ref: "TEST-1", target, linkType: "blocks" }, headers);
  }

  it("refuses to add a link to a ticket in a private project", async () => {
    const result = await addLink("PRIV-1", viewerHeaders);

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/not found/i);
  });

  it("refuses to add a link to a private ticket in a public project", async () => {
    const result = await addLink("PUB-2", viewerHeaders);

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/not found/i);
  });

  it("adds a link to a public ticket in a public project", async () => {
    const result = await addLink("PUB-1", viewerHeaders);

    expect(result.isError).toBe(false);
  });

  describe("listing links", () => {
    beforeEach(async () => {
      await addLink("PRIV-1", bearerHeaders);
      await addLink("PUB-1", bearerHeaders);
      await addLink("PUB-2", bearerHeaders);
    });

    async function listRefs(headers: Record<string, string>) {
      const body = await callToolForJSON("list_links", { ref: "TEST-1" }, headers);
      return { text: JSON.stringify(body), refs: body.links.map((link: { ref: string }) => link.ref).sort() };
    }

    it("leaves out links to tickets the caller cannot see", async () => {
      const { text, refs } = await listRefs(viewerHeaders);

      expect(refs).toEqual(["PUB-1"]);
      expect(text).not.toContain("Hidden in a private project");
      expect(text).not.toContain("Hidden in a public project");
    });
  });

  describe("activity", () => {
    const hiddenTitles = ["Hidden in a private project", "Hidden in a public project"];

    beforeEach(async () => {
      await addLink("PUB-1", bearerHeaders);
      await addLink("PRIV-1", bearerHeaders);
      await addLink("PUB-2", bearerHeaders);
    });

    async function fetchText(name: string, args: Record<string, unknown>, headers: Record<string, string>) {
      return JSON.stringify(await callToolForJSON(name, args, headers));
    }

    it("leaves out ticket activity that names a ticket the caller cannot see", async () => {
      const text = await fetchText("get_ticket_activity", { ref: "TEST-1" }, viewerHeaders);

      expect(text).toContain("Visible public ticket");
      for (const title of hiddenTitles) expect(text).not.toContain(title);
    });

    it("leaves out project activity that names a ticket the caller cannot see", async () => {
      const text = await fetchText("get_activity", { project: "TEST" }, viewerHeaders);

      expect(text).toContain("Visible public ticket");
      for (const title of hiddenTitles) expect(text).not.toContain(title);
    });
  });

  it("refuses to remove a link to a ticket the caller cannot see", async () => {
    await addLink("PRIV-1", bearerHeaders);

    const result = await callTool("remove_link", { ref: "TEST-1", target: "PRIV-1", linkType: "blocks" }, viewerHeaders);

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/not found/i);
  });
});

describe("create_ticket parentTicketRef", () => {
  beforeEach(setupProject);

  it("creates a ticket with a parent ref in the same project", async () => {
    await createTicketRow({ title: "Parent" });

    const body = await callToolForJSON("create_ticket", { project: "TEST", title: "Child", parentTicketRef: "TEST-1" }, bearerHeaders);
    expect(body.ticket.ref).toBe("TEST-2");

    const parentRes = await app.request("/api/projects/TEST/tickets/1", { headers: { Cookie: cookies } });
    const parentBody = await parentRes.json();
    expect(parentBody.ticket.children.map((child: { title: string }) => child.title)).toEqual(["Child"]);
  });

  it("ignores parentTicketRef when set to null on create", async () => {
    const body = await callToolForJSON("create_ticket", { project: "TEST", title: "Lone", parentTicketRef: null }, bearerHeaders);

    const detail = await app.request(`/api/projects/TEST/tickets/${body.ticket.ref.split("-")[1]}`, { headers: { Cookie: cookies } });
    const detailBody = await detail.json();
    expect(detailBody.ticket.parent).toBeNull();
  });

  it("refuses an unknown parent ref", async () => {
    const result = await callTool("create_ticket", { project: "TEST", title: "Child", parentTicketRef: "TEST-999" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("refuses a malformed parent ref", async () => {
    const result = await callTool("create_ticket", { project: "TEST", title: "Child", parentTicketRef: "not-a-ref" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });

  it("refuses a parent in a different project", async () => {
    const other = await createExtraUser("Other Owner", "other-owner@test.com");
    const otherProject = await createProject(other.cookies, { key: "OTHR", name: "Other Project" });
    await db.insert(projectMembers).values({ projectID: otherProject.id, userID, role: "member" });

    const otherStatus = await db
      .select()
      .from(statuses)
      .where(and(eq(statuses.projectID, otherProject.id), eq(statuses.slug, "backlog")))
      .limit(1);
    await app.request("/api/projects/OTHR/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Foreign parent", statusID: otherStatus[0].id }),
    });

    const result = await callTool("create_ticket", { project: "TEST", title: "Child", parentTicketRef: "OTHR-1" }, bearerHeaders);
    expect(result.isError).toBe(true);
  });
});

describe("update_ticket parentTicketRef", () => {
  beforeEach(setupProject);

  it("sets a parent on an existing ticket", async () => {
    await createTicketRow({ title: "Parent" });
    await createTicketRow({ title: "Orphan" });

    await callToolForJSON("update_ticket", { ref: "TEST-2", parentTicketRef: "TEST-1" }, bearerHeaders);

    const detail = await app.request("/api/projects/TEST/tickets/2", { headers: { Cookie: cookies } });
    const body = await detail.json();
    expect(body.ticket.parent).toMatchObject({ number: 1 });
  });

  it("clears the parent when parentTicketRef is null", async () => {
    await createTicketRow({ title: "Parent" });
    await createTicketRow({ title: "Child" });
    await callToolForJSON("update_ticket", { ref: "TEST-2", parentTicketRef: "TEST-1" }, bearerHeaders);

    await callToolForJSON("update_ticket", { ref: "TEST-2", parentTicketRef: null }, bearerHeaders);

    const detail = await app.request("/api/projects/TEST/tickets/2", { headers: { Cookie: cookies } });
    const body = await detail.json();
    expect(body.ticket.parent).toBeNull();
  });
});

describe("MCP key", () => {
  beforeEach(setupProject);

  it("rejects a revoked key with 401", async () => {
    const { key, record } = await createKeyForUser(userID);
    await db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, record.id));

    const res = await app.request("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_projects", arguments: {} } }),
    });
    expect(res.status).toBe(401);
  });
});
