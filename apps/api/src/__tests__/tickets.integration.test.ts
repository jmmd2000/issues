import { describe, it, expect, beforeEach } from "vitest";
import app from "../index";
import { db } from "../db";
import { attachments, labels, projectMembers, statuses, ticketActivity, ticketLabels, ticketLinks, tickets } from "../db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { createAuthenticatedUser, createExtraUser, createKeyForUser, createProject, createTicketInProject, resetDatabase, updateProject } from "./helpers";

let cookies: string;
let projectID: string;
let statusID: string;

async function seedStatusID(): Promise<string> {
  const [row] = await db.select({ id: statuses.id }).from(statuses).where(eq(statuses.projectID, projectID)).limit(1);
  return row.id;
}

async function getStatusIDBySlug(slug: string): Promise<string> {
  const [row] = await db
    .select({ id: statuses.id })
    .from(statuses)
    .where(and(eq(statuses.projectID, projectID), eq(statuses.slug, slug)))
    .limit(1);
  return row.id;
}

async function createTicket(overrides: Partial<{ title: string; description: string; statusID: string; priority: string; visibility: "public" | "private" }> = {}) {
  const res = await app.request("/api/projects/TEST/tickets", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({
      title: "Initial ticket",
      description: "A description",
      statusID,
      ...overrides,
    }),
  });
  const body = await res.json();
  return body.ticket;
}

function createTicketRequest(body: object) {
  return app.request("/api/projects/TEST/tickets", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({ statusID, ...body }),
  });
}

describe("POST /api/projects/:key/tickets", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("creates a ticket", async () => {
    const res = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "First ticket", description: "Body", statusID }),
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.ticket.title).toBe("First ticket");
    expect(body.ticket.description).toBe("Body");
    expect(body.ticket.projectID).toBe(projectID);
    expect(body.ticket.statusID).toBe(statusID);
    expect(body.ticket.priority).toBe("medium");
    expect(body.ticket.number).toBe(1);
  });

  it("writes a created activity row", async () => {
    const ticket = await createTicket({ title: "Audit me" });

    const rows = await db.select().from(ticketActivity).where(eq(ticketActivity.ticketID, ticket.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("created");
    expect(rows[0].newValue).toEqual({ value: "Audit me" });
  });

  it("increments ticket number per project", async () => {
    await createTicket({ title: "One" });
    const second = await createTicket({ title: "Two" });
    expect(second.number).toBe(2);
  });

  it("places new ticket after existing ones in the status column", async () => {
    const first = await createTicket({ title: "One" });
    const second = await createTicket({ title: "Two" });
    expect(second.position > first.position).toBe(true);
  });

  it("respects provided priority", async () => {
    const ticket = await createTicket({ priority: "high" });
    expect(ticket.priority).toBe("high");
  });

  it("defaults description to an empty string", async () => {
    const res = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "No description", statusID }),
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.ticket.description).toBe("");
  });

  it("attaches provided labels", async () => {
    const [label] = await db.select({ id: labels.id }).from(labels).where(eq(labels.projectID, projectID)).limit(1);

    const res = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "With label", statusID, labelIDs: [label.id] }),
    });

    expect(res.status).toBe(201);
    const body = await res.json();

    const rows = await db.select().from(ticketLabels).where(eq(ticketLabels.ticketID, body.ticket.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].labelID).toBe(label.id);
  });

  it("returns 401 for non-authenticated requests", async () => {
    const res = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "First ticket", statusID }),
    });
    expect(res.status).toBe(401);
  });

  it("returns 404 for non-existent project", async () => {
    const res = await app.request("/api/projects/NOPE/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "First ticket", statusID }),
    });
    expect(res.status).toBe(404);
  });

  it("returns 404 for non-member", async () => {
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");
    const res = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: otherCookies },
      body: JSON.stringify({ title: "First ticket", statusID }),
    });
    expect(res.status).toBe(404);
  });

  it("rejects missing title", async () => {
    const res = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ statusID }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects empty title", async () => {
    const res = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "   ", statusID }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects unknown fields", async () => {
    const res = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Bad", statusID, nope: true }),
    });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/projects/:key/tickets", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("returns an empty list for a new project", async () => {
    const res = await app.request("/api/projects/TEST/tickets", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tickets).toEqual([]);
  });

  it("returns created tickets", async () => {
    await createTicket({ title: "One" });
    await createTicket({ title: "Two" });

    const res = await app.request("/api/projects/TEST/tickets", { headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.tickets).toHaveLength(2);
  });

  it("filters tickets by statusID", async () => {
    const backlogStatusID = await getStatusIDBySlug("backlog");
    const doneStatusID = await getStatusIDBySlug("done");

    await createTicket({ title: "Backlog", statusID: backlogStatusID });
    await createTicket({ title: "Done", statusID: doneStatusID });

    const res = await app.request(`/api/projects/TEST/tickets?statusID=${doneStatusID}`, { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.tickets).toHaveLength(1);
    expect(body.tickets[0].statusID).toBe(doneStatusID);
  });

  it("filters tickets by priority", async () => {
    await createTicket({ title: "Low", priority: "low" });
    await createTicket({ title: "High", priority: "high" });

    const res = await app.request("/api/projects/TEST/tickets?priority=high", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.tickets).toHaveLength(1);
    expect(body.tickets[0].priority).toBe("high");
  });

  it("supports pagination", async () => {
    await createTicket({ title: "One" });
    await createTicket({ title: "Two" });
    await createTicket({ title: "Three" });

    const res = await app.request("/api/projects/TEST/tickets?page=2&perPage=2", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.tickets).toHaveLength(1);
  });

  it("sorts before paginating", async () => {
    await createTicket({ title: "Charlie" });
    await createTicket({ title: "Alpha" });
    await createTicket({ title: "Bravo" });

    const res = await app.request("/api/projects/TEST/tickets?sortBy=title&sortDirection=asc&page=2&perPage=1", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.tickets).toHaveLength(1);
    expect(body.tickets[0].title).toBe("Bravo");
  });

  it("excludes soft-deleted tickets", async () => {
    const ticket = await createTicket({ title: "One" });
    await app.request(`/api/projects/TEST/tickets/${ticket.number}`, {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    const res = await app.request("/api/projects/TEST/tickets", { headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.tickets).toHaveLength(0);
  });
});

describe("GET /api/projects/:key/tickets/board", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("returns board tickets in raw fractional-position order", async () => {
    const activeStatusID = await getStatusIDBySlug("in-progress");
    const top = await createTicket({ title: "Top", statusID: activeStatusID });
    const middle = await createTicket({ title: "Middle", statusID: activeStatusID });
    const bottom = await createTicket({ title: "Bottom", statusID: activeStatusID });

    await db.update(tickets).set({ position: "Zz" }).where(eq(tickets.id, top.id));
    await db.update(tickets).set({ position: "a0" }).where(eq(tickets.id, middle.id));
    await db.update(tickets).set({ position: "a1" }).where(eq(tickets.id, bottom.id));

    const res = await app.request("/api/projects/TEST/tickets/board", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.tickets.map((ticket: { title: string }) => ticket.title)).toEqual(["Top", "Middle", "Bottom"]);
  });

  it("does not apply the list endpoint's default pagination", async () => {
    const activeStatusID = await getStatusIDBySlug("in-progress");
    for (let i = 1; i <= 26; i += 1) {
      await createTicket({ title: `Ticket ${i}`, statusID: activeStatusID });
    }

    const res = await app.request("/api/projects/TEST/tickets/board", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.tickets).toHaveLength(26);
  });

  it("filters board tickets", async () => {
    const backlogStatusID = await getStatusIDBySlug("backlog");
    const doneStatusID = await getStatusIDBySlug("done");

    await createTicket({ title: "Backlog high", statusID: backlogStatusID, priority: "high" });
    await createTicket({ title: "Done high", statusID: doneStatusID, priority: "high" });
    await createTicket({ title: "Done low", statusID: doneStatusID, priority: "low" });

    const res = await app.request(`/api/projects/TEST/tickets/board?statusID=${doneStatusID}&priority=high`, { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.tickets).toHaveLength(1);
    expect(body.tickets[0].title).toBe("Done high");
  });

  it("hides private board tickets from non-members", async () => {
    const activeStatusID = await getStatusIDBySlug("in-progress");
    await createTicket({ title: "Active public", statusID: activeStatusID });
    await createTicket({ title: "Active private", statusID: activeStatusID, visibility: "private" });

    const res = await app.request("/api/projects/TEST/tickets/board");
    const body = await res.json();
    const titles = body.tickets.map((ticket: { title: string }) => ticket.title);
    expect(titles).toContain("Active public");
    expect(titles).not.toContain("Active private");
  });
});

describe("GET /api/projects/:key/tickets/backlog", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("hides private backlog tickets from non-members", async () => {
    await createTicket({ title: "Public ticket" });
    await createTicket({ title: "Private ticket", visibility: "private" });

    const res = await app.request("/api/projects/TEST/tickets/backlog");
    const body = await res.json();
    const titles = body.tickets.map((ticket: { title: string }) => ticket.title);
    expect(titles).toContain("Public ticket");
    expect(titles).not.toContain("Private ticket");
  });

  it("includes private backlog tickets for members", async () => {
    await createTicket({ title: "Public ticket" });
    await createTicket({ title: "Private ticket", visibility: "private" });

    const res = await app.request("/api/projects/TEST/tickets/backlog", { headers: { Cookie: cookies } });
    const body = await res.json();
    const titles = body.tickets.map((ticket: { title: string }) => ticket.title);
    expect(titles).toEqual(expect.arrayContaining(["Public ticket", "Private ticket"]));
  });
});

describe("GET /api/projects/:key/tickets/outline", () => {
  let userID: string;

  async function getOutline(headers: Record<string, string> = { Cookie: cookies }) {
    const res = await app.request("/api/projects/TEST/tickets/outline", { headers });
    return { status: res.status, body: await res.json() };
  }

  async function createChild(title: string, parentTicketID: string) {
    const res = await createTicketRequest({ title, parentTicketID });
    return (await res.json()).ticket;
  }

  beforeEach(async () => {
    await resetDatabase();
    const auth = await createAuthenticatedUser();
    cookies = auth.cookies;
    userID = auth.user.id;
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("returns every ticket in short form, including old closed tickets and leaving out the trash", async () => {
    const open = await createTicket({ title: "Open" });
    const closed = await createTicket({ title: "Closed long ago", statusID: await getStatusIDBySlug("done") });
    await db
      .update(tickets)
      .set({ completedAt: new Date("2020-01-01T00:00:00.000Z") })
      .where(eq(tickets.id, closed.id));
    const trashed = await createTicket({ title: "Trashed" });
    await app.request(`/api/projects/TEST/tickets/${trashed.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const { status, body } = await getOutline();

    expect(status).toBe(200);
    expect(body.tickets.map((ticket: { number: number }) => ticket.number)).toEqual([open.number, closed.number]);
    expect(body.tickets[1]).toMatchObject({ title: "Closed long ago", priority: "medium", status: { name: "Done", category: "done" }, parentNumber: null });
    expect(body.tickets[0]).not.toHaveProperty("description");
  });

  it("returns each ticket's labels in name order", async () => {
    const projectLabels = await db.select({ id: labels.id, name: labels.name }).from(labels).where(eq(labels.projectID, projectID)).limit(3);
    await createTicketRequest({ title: "Labelled", labelIDs: projectLabels.map(label => label.id) });

    const { body } = await getOutline();

    const expectedNames = projectLabels.map(label => label.name).sort((first, second) => first.localeCompare(second));
    expect(body.tickets[0].labels.map((label: { name: string }) => label.name)).toEqual(expectedNames);
  });

  it("hides a private ticket from a non-member and shows it to a member", async () => {
    await createTicket({ title: "Public ticket" });
    await createTicket({ title: "Private ticket", visibility: "private" });
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");

    const asOutsider = await getOutline({ Cookie: outsider });
    const asMember = await getOutline();

    expect(asOutsider.body.tickets.map((ticket: { title: string }) => ticket.title)).toEqual(["Public ticket"]);
    expect(asMember.body.tickets.map((ticket: { title: string }) => ticket.title)).toEqual(["Public ticket", "Private ticket"]);
  });

  it("leaves the parent number empty when the parent is hidden from the viewer", async () => {
    const parent = await createTicket({ title: "Private parent", visibility: "private" });
    await createChild("Public child", parent.id);
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");

    const asOutsider = await getOutline({ Cookie: outsider });
    const asMember = await getOutline();

    expect(asOutsider.body.tickets).toEqual([expect.objectContaining({ title: "Public child", parentNumber: null })]);
    expect(asMember.body.tickets[1]).toMatchObject({ title: "Public child", parentNumber: parent.number });
  });

  it("leaves the parent number empty when the parent is in the trash", async () => {
    const parent = await createTicket({ title: "Trashed parent" });
    await createChild("Child", parent.id);
    await app.request(`/api/projects/TEST/tickets/${parent.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const { body } = await getOutline();

    expect(body.tickets).toEqual([expect.objectContaining({ title: "Child", parentNumber: null })]);
  });

  it("refuses a key", async () => {
    const { key } = await createKeyForUser(userID);

    const { status } = await getOutline({ Authorization: `Bearer ${key}` });

    expect(status).toBe(401);
  });
});

describe("ticket list visibility filter", () => {
  async function titles(path: string): Promise<string[]> {
    const res = await app.request(path, { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    return body.tickets.map((ticket: { title: string }) => ticket.title);
  }

  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    await createProject(cookies);
    await createTicketInProject(cookies, "TEST", "Public ticket", "public");
    await createTicketInProject(cookies, "TEST", "Private ticket", "private");
  });

  it("filters the list", async () => {
    expect(await titles("/api/projects/TEST/tickets?visibility=private")).toEqual(["Private ticket"]);
  });

  it("filters the backlog", async () => {
    expect(await titles("/api/projects/TEST/tickets/backlog?visibility=public")).toEqual(["Public ticket"]);
  });

  it("filters the board", async () => {
    const [active] = await db.select({ id: statuses.id }).from(statuses).where(eq(statuses.category, "active")).limit(1);
    // eslint-disable-next-line drizzle/enforce-update-with-where -- the test moves both of its tickets to the active status
    await db.update(tickets).set({ statusID: active.id });

    expect(await titles("/api/projects/TEST/tickets/board?visibility=private")).toEqual(["Private ticket"]);
  });

  it("filters the trash", async () => {
    await app.request("/api/projects/TEST/tickets/1", { method: "DELETE", headers: { Cookie: cookies } });
    await app.request("/api/projects/TEST/tickets/2", { method: "DELETE", headers: { Cookie: cookies } });

    expect(await titles("/api/projects/TEST/tickets/trash?visibility=public")).toEqual(["Public ticket"]);
  });

  it("returns 400 for an unknown visibility", async () => {
    const res = await app.request("/api/projects/TEST/tickets?visibility=secret", { headers: { Cookie: cookies } });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/projects/:key/tickets/:num", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("returns the ticket with relations", async () => {
    const created = await createTicket({ title: "Hello" });

    const res = await app.request(`/api/projects/TEST/tickets/${created.number}`, { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.id).toBe(created.id);
    expect(body.ticket.title).toBe("Hello");
    expect(body.ticket.status.id).toBe(statusID);
    expect(body.ticket.reporter).toBeDefined();
    expect(Array.isArray(body.ticket.labels)).toBe(true);
  });

  it("returns 404 for non-existent ticket number", async () => {
    const res = await app.request("/api/projects/TEST/tickets/999", { headers: { Cookie: cookies } });
    expect(res.status).toBe(404);
  });

  it("returns 400 for non-numeric ticket number", async () => {
    const res = await app.request("/api/projects/TEST/tickets/abc", { headers: { Cookie: cookies } });
    expect(res.status).toBe(400);
  });

  it("returns 404 for soft-deleted tickets", async () => {
    const created = await createTicket();

    await app.request(`/api/projects/TEST/tickets/${created.number}`, {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    const res = await app.request(`/api/projects/TEST/tickets/${created.number}`, { headers: { Cookie: cookies } });
    expect(res.status).toBe(404);
  });

  it("returns an empty children array when the ticket has no sub-tickets", async () => {
    const created = await createTicket({ title: "Solo" });
    const res = await app.request(`/api/projects/TEST/tickets/${created.number}`, { headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.ticket.children).toEqual([]);
  });

  it("returns children with status, priority and assignee on the parent", async () => {
    const parent = await createTicket({ title: "Parent" });

    const childA = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Child A", statusID, parentTicketID: parent.id, priority: "high" }),
    });
    expect(childA.status).toBe(201);

    const childB = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Child B", statusID, parentTicketID: parent.id }),
    });
    expect(childB.status).toBe(201);

    const res = await app.request(`/api/projects/TEST/tickets/${parent.number}`, { headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.ticket.children).toHaveLength(2);
    expect(body.ticket.children.map((c: { title: string }) => c.title).sort()).toEqual(["Child A", "Child B"]);
    expect(body.ticket.children[0].status).toMatchObject({ name: expect.any(String), category: expect.any(String) });
  });

  it("excludes soft-deleted children from the parent's children array", async () => {
    const parent = await createTicket({ title: "Parent" });
    const childRes = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Doomed child", statusID, parentTicketID: parent.id }),
    });
    const child = (await childRes.json()).ticket;

    await app.request(`/api/projects/TEST/tickets/${child.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await app.request(`/api/projects/TEST/tickets/${parent.number}`, { headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.ticket.children).toEqual([]);
  });

  it("sorts children with open categories first, then by ticket number", async () => {
    const parent = await createTicket({ title: "Parent" });
    const doneStatus = await getStatusIDBySlug("done");
    const inProgressStatus = await getStatusIDBySlug("in-progress");
    const backlogStatus = await getStatusIDBySlug("backlog");

    const titles = [
      ["Done child", doneStatus],
      ["Active child", inProgressStatus],
      ["Backlog child", backlogStatus],
    ] as const;

    for (const [title, sid] of titles) {
      await app.request("/api/projects/TEST/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies },
        body: JSON.stringify({ title, statusID: sid, parentTicketID: parent.id }),
      });
    }

    const res = await app.request(`/api/projects/TEST/tickets/${parent.number}`, { headers: { Cookie: cookies } });
    const body = await res.json();
    const orderedTitles = body.ticket.children.map((c: { title: string }) => c.title);
    expect(orderedTitles).toEqual(["Backlog child", "Active child", "Done child"]);
  });
});

describe("PATCH /api/projects/:key/tickets/:num parent cycle guard", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("returns 400 when setting a ticket as its own parent", async () => {
    const ticket = await createTicket({ title: "Self" });

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ parentTicketID: ticket.id }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 400 when setting an ancestor's parent to a descendant (cycle of 2)", async () => {
    const a = await createTicket({ title: "A" });
    const bRes = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "B", statusID, parentTicketID: a.id }),
    });
    const b = (await bRes.json()).ticket;

    // A -> B exists. Trying to set B as A's parent forms cycle: A -> B -> A.
    const res = await app.request(`/api/projects/TEST/tickets/${a.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ parentTicketID: b.id }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 400 for a deeper cycle (length 3)", async () => {
    const a = await createTicket({ title: "A" });
    const bRes = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "B", statusID, parentTicketID: a.id }),
    });
    const b = (await bRes.json()).ticket;
    const cRes = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "C", statusID, parentTicketID: b.id }),
    });
    const c = (await cRes.json()).ticket;

    // A -> B -> C exists. Setting C as A's parent forms cycle: A -> B -> C -> A.
    const res = await app.request(`/api/projects/TEST/tickets/${a.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ parentTicketID: c.id }),
    });
    expect(res.status).toBe(400);
  });

  it("allows clearing the parent (null)", async () => {
    const a = await createTicket({ title: "A" });
    const bRes = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "B", statusID, parentTicketID: a.id }),
    });
    const b = (await bRes.json()).ticket;

    const res = await app.request(`/api/projects/TEST/tickets/${b.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ parentTicketID: null }),
    });
    expect(res.status).toBe(200);

    const after = await app.request(`/api/projects/TEST/tickets/${b.number}`, { headers: { Cookie: cookies } });
    const body = await after.json();
    expect(body.ticket.parent).toBeNull();
  });

  it("allows setting an unrelated ticket as parent", async () => {
    const a = await createTicket({ title: "A" });
    const b = await createTicket({ title: "B" });

    const res = await app.request(`/api/projects/TEST/tickets/${a.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ parentTicketID: b.id }),
    });
    expect(res.status).toBe(200);
  });
});

describe("PATCH /api/projects/:key/tickets/:num", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("updates ticket fields", async () => {
    const created = await createTicket({ title: "Before" });

    const res = await app.request(`/api/projects/TEST/tickets/${created.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "After", priority: "high" }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.title).toBe("After");
    expect(body.ticket.priority).toBe("high");
  });

  it("writes one activity row per changed field", async () => {
    const created = await createTicket({ title: "Before" });

    await app.request(`/api/projects/TEST/tickets/${created.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "After", priority: "high" }),
    });

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, created.id), eq(ticketActivity.action, "updated")));

    const byField = new Map(rows.map(r => [r.fieldName, r]));
    expect(byField.get("title")?.oldValue).toEqual({ value: "Before" });
    expect(byField.get("title")?.newValue).toEqual({ value: "After" });
    expect(byField.get("priority")?.oldValue).toEqual({ value: "medium" });
    expect(byField.get("priority")?.newValue).toEqual({ value: "high" });
  });

  it("replaces labels and writes label_added rows", async () => {
    const created = await createTicket({ title: "Label me" });
    const [label] = await db.select({ id: labels.id, name: labels.name }).from(labels).where(eq(labels.projectID, projectID)).limit(1);

    await app.request(`/api/projects/TEST/tickets/${created.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ labelIDs: [label.id] }),
    });

    const joined = await db.select().from(ticketLabels).where(eq(ticketLabels.ticketID, created.id));
    expect(joined).toHaveLength(1);

    const added = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, created.id), eq(ticketActivity.action, "label_added")));
    expect(added).toHaveLength(1);
    expect(added[0].newValue).toEqual({ id: label.id, name: label.name });
  });

  it("writes no activity rows when the patch is a no-op", async () => {
    const created = await createTicket({ title: "Stable" });

    await app.request(`/api/projects/TEST/tickets/${created.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Stable" }),
    });

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, created.id), eq(ticketActivity.action, "updated")));
    expect(rows).toHaveLength(0);
  });

  it("returns 401 for non-authenticated requests", async () => {
    const created = await createTicket();
    const res = await app.request(`/api/projects/TEST/tickets/${created.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Nope" }),
    });
    expect(res.status).toBe(401);
  });

  it("returns 404 for non-member", async () => {
    const created = await createTicket();
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const res = await app.request(`/api/projects/TEST/tickets/${created.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: otherCookies },
      body: JSON.stringify({ title: "Nope" }),
    });

    expect(res.status).toBe(404);
  });

  it("returns 404 for non-existent ticket number", async () => {
    const res = await app.request("/api/projects/TEST/tickets/999", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Nope" }),
    });
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/projects/:key/tickets/:num/move", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("moves ticket between two neighbours", async () => {
    const a = await createTicket({ title: "A" });
    const b = await createTicket({ title: "B" });
    const c = await createTicket({ title: "C" });

    const res = await app.request(`/api/projects/TEST/tickets/${c.number}/move`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ beforeID: a.id, afterID: b.id }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.position > a.position).toBe(true);
    expect(body.ticket.position < b.position).toBe(true);
  });

  it("changes status when provided", async () => {
    const [otherStatus] = await db
      .select({ id: statuses.id })
      .from(statuses)
      .where(and(eq(statuses.projectID, projectID), eq(statuses.slug, "done")))
      .limit(1);
    const ticket = await createTicket({ title: "A" });

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/move`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ statusID: otherStatus.id, beforeID: null, afterID: null }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.statusID).toBe(otherStatus.id);

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "updated"), eq(ticketActivity.fieldName, "statusID")));
    expect(rows).toHaveLength(1);
    expect((rows[0].newValue as { id: string }).id).toBe(otherStatus.id);
  });

  it("writes no activity rows for a position-only move", async () => {
    const a = await createTicket({ title: "A" });
    const b = await createTicket({ title: "B" });
    const c = await createTicket({ title: "C" });

    await app.request(`/api/projects/TEST/tickets/${c.number}/move`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ beforeID: a.id, afterID: b.id }),
    });

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, c.id), eq(ticketActivity.action, "updated")));
    expect(rows).toHaveLength(0);
  });

  it("returns 401 for non-authenticated requests", async () => {
    const ticket = await createTicket();
    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/move`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(401);
  });

  it("returns 404 for non-member", async () => {
    const ticket = await createTicket();
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/move`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: otherCookies },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(404);
  });

  it("returns 404 for non-existent ticket number", async () => {
    const res = await app.request("/api/projects/TEST/tickets/999/move", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
  });
});

describe("DELETE /api/projects/:key/tickets/:num", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("soft-deletes the ticket", async () => {
    const ticket = await createTicket();

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}`, {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    expect(res.status).toBe(204);
    const [row] = await db.select().from(tickets).where(eq(tickets.id, ticket.id));
    expect(row.deletedAt).not.toBeNull();

    const [activeRow] = await db
      .select()
      .from(tickets)
      .where(and(eq(tickets.id, ticket.id), isNull(tickets.deletedAt)));
    expect(activeRow).toBeUndefined();
  });

  it("writes a deleted activity row", async () => {
    const ticket = await createTicket({ title: "Gone" });

    await app.request(`/api/projects/TEST/tickets/${ticket.number}`, {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "deleted")));
    expect(rows).toHaveLength(1);
    expect(rows[0].newValue).toEqual({ value: "Gone" });
  });

  it("returns 401 for non-authenticated requests", async () => {
    const ticket = await createTicket();
    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}`, { method: "DELETE" });
    expect(res.status).toBe(401);
  });

  it("returns 404 for non-existent ticket number", async () => {
    const res = await app.request("/api/projects/TEST/tickets/999", {
      method: "DELETE",
      headers: { Cookie: cookies },
    });
    expect(res.status).toBe(404);
  });

  it("returns 404 for non-member", async () => {
    const ticket = await createTicket();
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");
    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}`, {
      method: "DELETE",
      headers: { Cookie: otherCookies },
    });
    expect(res.status).toBe(404);
  });
});

describe("POST /api/projects/:key/tickets/:num/restore", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  async function softDelete(num: number) {
    await app.request(`/api/projects/TEST/tickets/${num}`, { method: "DELETE", headers: { Cookie: cookies } });
  }

  it("restores a soft-deleted ticket", async () => {
    const ticket = await createTicket({ title: "Bring me back" });
    await softDelete(ticket.number);

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/restore`, { method: "POST", headers: { Cookie: cookies } });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.ticket.id).toBe(ticket.id);
    expect(body.ticket.deletedAt).toBeNull();

    const [row] = await db.select().from(tickets).where(eq(tickets.id, ticket.id));
    expect(row.deletedAt).toBeNull();
  });

  it("writes a restored activity row", async () => {
    const ticket = await createTicket({ title: "Phoenix" });
    await softDelete(ticket.number);

    await app.request(`/api/projects/TEST/tickets/${ticket.number}/restore`, { method: "POST", headers: { Cookie: cookies } });

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "restored")));
    expect(rows).toHaveLength(1);
    expect(rows[0].newValue).toEqual({ value: "Phoenix" });
  });

  it("returns 401 for non-authenticated requests", async () => {
    const ticket = await createTicket();
    await softDelete(ticket.number);

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/restore`, { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("returns 404 for non-member", async () => {
    const ticket = await createTicket();
    await softDelete(ticket.number);
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/restore`, { method: "POST", headers: { Cookie: otherCookies } });
    expect(res.status).toBe(404);
  });

  it("returns 404 when the ticket is not soft-deleted", async () => {
    const ticket = await createTicket({ title: "Still here" });

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/restore`, { method: "POST", headers: { Cookie: cookies } });
    expect(res.status).toBe(404);
  });

  it("returns 404 for a non-existent ticket number", async () => {
    const res = await app.request("/api/projects/TEST/tickets/999/restore", { method: "POST", headers: { Cookie: cookies } });
    expect(res.status).toBe(404);
  });

  it("returns 400 for a non-numeric ticket number", async () => {
    const res = await app.request("/api/projects/TEST/tickets/abc/restore", { method: "POST", headers: { Cookie: cookies } });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/projects/:key/tickets/:num/clone", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  async function cloneRequest(num: number, body: object, authCookies = cookies) {
    return app.request(`/api/projects/TEST/tickets/${num}/clone`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookies },
      body: JSON.stringify(body),
    });
  }

  it("creates a clone, links it, and emits cloned_from + link_added activity rows on both sides", async () => {
    const source = await createTicket({ title: "Source" });

    const res = await cloneRequest(source.number, {
      ticket: { title: "Cloned title", statusID, priority: "high" },
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    const clone = body.ticket;
    expect(clone.id).not.toBe(source.id);
    expect(clone.title).toBe("Cloned title");
    expect(clone.priority).toBe("high");

    // The clone owns the canonical link as source -- "clones <original>" --
    // so reading from either side renders correctly.
    const links = await db.select().from(ticketLinks).where(eq(ticketLinks.sourceTicketID, clone.id));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ targetTicketID: source.id, linkType: "clones" });

    const cloneActivity = await db.select().from(ticketActivity).where(eq(ticketActivity.ticketID, clone.id));
    const cloneActions = cloneActivity.map(row => row.action).sort();
    expect(cloneActions).toContain("cloned_from");
    expect(cloneActions).toContain("link_added");

    const clonedFrom = cloneActivity.find(row => row.action === "cloned_from");
    expect(clonedFrom?.newValue).toMatchObject({ id: source.id, number: source.number, title: "Source", projectKey: "TEST" });

    const sourceActivity = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, source.id), eq(ticketActivity.action, "link_added")));
    expect(sourceActivity).toHaveLength(1);
    expect(sourceActivity[0].fieldName).toBe("clones");
  });

  it("copies attachment rows when copyAttachments is true and skips them otherwise", async () => {
    const source = await createTicket({ title: "Has attachments" });

    const sample = {
      uploaderID: (await db.select({ id: tickets.reporterID }).from(tickets).where(eq(tickets.id, source.id)))[0].id,
      ticketID: source.id,
      filename: "a.png",
      storageKey: "deadbeef.png",
      contentHash: "deadbeef",
      sizeBytes: 100,
      width: 10,
      height: 10,
      mimeType: "image/png",
      isImage: true,
    };
    await db.insert(attachments).values(sample);

    const skipRes = await cloneRequest(source.number, { ticket: { title: "Clone no attach", statusID } });
    const skipClone = (await skipRes.json()).ticket;
    const skipRows = await db.select().from(attachments).where(eq(attachments.ticketID, skipClone.id));
    expect(skipRows).toHaveLength(0);

    const copyRes = await cloneRequest(source.number, { ticket: { title: "Clone with attach", statusID }, copyAttachments: true });
    const copyClone = (await copyRes.json()).ticket;
    const copyRows = await db.select().from(attachments).where(eq(attachments.ticketID, copyClone.id));
    expect(copyRows).toHaveLength(1);
    // The new row reuses the storage_key so we don't double-store the bytes.
    expect(copyRows[0].storageKey).toBe(sample.storageKey);
  });

  it("returns 404 when cloning a soft-deleted ticket", async () => {
    const source = await createTicket({ title: "Doomed" });
    await app.request(`/api/projects/TEST/tickets/${source.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await cloneRequest(source.number, { ticket: { title: "Clone", statusID } });
    expect(res.status).toBe(404);
  });

  it("returns 401 for non-authenticated requests", async () => {
    const source = await createTicket();
    const res = await app.request(`/api/projects/TEST/tickets/${source.number}/clone`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket: { title: "Clone", statusID } }),
    });
    expect(res.status).toBe(401);
  });

  it("returns 404 for non-member", async () => {
    const source = await createTicket();
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");
    const res = await cloneRequest(source.number, { ticket: { title: "Clone", statusID } }, otherCookies);
    expect(res.status).toBe(404);
  });
});

describe("GET /api/projects/:key/tickets/trash", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  async function softDelete(num: number) {
    await app.request(`/api/projects/TEST/tickets/${num}`, { method: "DELETE", headers: { Cookie: cookies } });
  }

  it("lists soft-deleted tickets and excludes active ones", async () => {
    const a = await createTicket({ title: "Trashed" });
    const b = await createTicket({ title: "Active" });
    await softDelete(a.number);
    void b;

    const res = await app.request("/api/projects/TEST/tickets/trash", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tickets).toHaveLength(1);
    expect(body.tickets[0].id).toBe(a.id);
  });

  it("supports pagination", async () => {
    for (let i = 1; i <= 3; i += 1) {
      const ticket = await createTicket({ title: `T${i}` });
      await softDelete(ticket.number);
    }
    const res = await app.request("/api/projects/TEST/tickets/trash?page=2&perPage=2", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tickets).toHaveLength(1);
  });

  it("returns 403 for non-owner members", async () => {
    const ticket = await createTicket({ title: "Doomed" });
    await softDelete(ticket.number);
    const { user, cookies: otherCookies } = await createExtraUser("Other", "other@test.com");
    await db.insert(projectMembers).values({ projectID, userID: user.id, role: "member" });

    const res = await app.request("/api/projects/TEST/tickets/trash", { headers: { Cookie: otherCookies } });
    expect(res.status).toBe(403);
  });

  it("returns 404 for non-members", async () => {
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");
    const res = await app.request("/api/projects/TEST/tickets/trash", { headers: { Cookie: otherCookies } });
    expect(res.status).toBe(404);
  });
});

describe("DELETE /api/projects/:key/tickets/:num/permanent", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  async function softDelete(num: number) {
    await app.request(`/api/projects/TEST/tickets/${num}`, { method: "DELETE", headers: { Cookie: cookies } });
  }

  it("hard-deletes a soft-deleted ticket and returns 204", async () => {
    const ticket = await createTicket({ title: "Goner" });
    await softDelete(ticket.number);

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/permanent`, { method: "DELETE", headers: { Cookie: cookies } });
    expect(res.status).toBe(204);

    const rows = await db.select().from(tickets).where(eq(tickets.id, ticket.id));
    expect(rows).toHaveLength(0);
  });

  it("returns 404 when the ticket is still active", async () => {
    const ticket = await createTicket({ title: "Alive" });

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/permanent`, { method: "DELETE", headers: { Cookie: cookies } });
    expect(res.status).toBe(404);
  });

  it("returns 404 for a non-existent ticket number", async () => {
    const res = await app.request("/api/projects/TEST/tickets/999/permanent", { method: "DELETE", headers: { Cookie: cookies } });
    expect(res.status).toBe(404);
  });

  it("returns 403 for non-owner members", async () => {
    const ticket = await createTicket({ title: "Doomed" });
    await softDelete(ticket.number);
    const { user, cookies: otherCookies } = await createExtraUser("Other", "other@test.com");
    await db.insert(projectMembers).values({ projectID, userID: user.id, role: "member" });

    const res = await app.request(`/api/projects/TEST/tickets/${ticket.number}/permanent`, { method: "DELETE", headers: { Cookie: otherCookies } });
    expect(res.status).toBe(403);
  });
});

async function createOtherProjectReferences() {
  const otherProject = await createProject(cookies, { key: "OTHER", name: "Other Project" });
  const [otherStatus] = await db.select({ id: statuses.id }).from(statuses).where(eq(statuses.projectID, otherProject.id)).limit(1);
  const [otherLabel] = await db.select({ id: labels.id }).from(labels).where(eq(labels.projectID, otherProject.id)).limit(1);
  const { user: outsider } = await createExtraUser("Outsider", "outsider@test.com");

  const res = await app.request("/api/projects/OTHER/tickets", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({ title: "Other project ticket", statusID: otherStatus.id }),
  });
  const { ticket: otherTicket } = await res.json();

  return { otherStatusID: otherStatus.id, otherLabelID: otherLabel.id, outsider, otherTicketID: otherTicket.id as string };
}

describe("POST /api/projects/:key/tickets cross-project references", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  async function postTicket(body: object) {
    return app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Cross-project", statusID, ...body }),
    });
  }

  it("rejects a status from another project", async () => {
    const { otherStatusID } = await createOtherProjectReferences();

    const res = await postTicket({ statusID: otherStatusID });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Status not found in this project.");
  });

  it("rejects a label from another project", async () => {
    const { otherLabelID } = await createOtherProjectReferences();

    const res = await postTicket({ labelIDs: [otherLabelID] });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("One or more labels not found in this project.");
  });

  it("rejects a valid label sent together with a label from another project", async () => {
    const { otherLabelID } = await createOtherProjectReferences();
    const [label] = await db.select({ id: labels.id }).from(labels).where(eq(labels.projectID, projectID)).limit(1);

    const res = await postTicket({ labelIDs: [label.id, otherLabelID] });

    expect(res.status).toBe(400);
  });

  it("rejects duplicate label IDs", async () => {
    const [label] = await db.select({ id: labels.id }).from(labels).where(eq(labels.projectID, projectID)).limit(1);

    const res = await postTicket({ labelIDs: [label.id, label.id] });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Label IDs must be unique.");
  });

  it("rejects an assignee who is not a project member", async () => {
    const { outsider } = await createOtherProjectReferences();

    const res = await postTicket({ assigneeID: outsider.id });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Assignee is not a member of this project.");
  });

  it("accepts an assignee who is a project member", async () => {
    const { user: member } = await createExtraUser("Member", "member@test.com");
    await db.insert(projectMembers).values({ projectID, userID: member.id, role: "member" });

    const res = await postTicket({ assigneeID: member.id });

    expect(res.status).toBe(201);
    expect((await res.json()).ticket.assigneeID).toBe(member.id);
  });

  it("rejects a parent ticket from another project", async () => {
    const { otherTicketID } = await createOtherProjectReferences();

    const res = await postTicket({ parentTicketID: otherTicketID });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Parent ticket not found in this project.");
  });

  it("does not use up a ticket number when a reference is rejected", async () => {
    const { otherStatusID } = await createOtherProjectReferences();

    await postTicket({ statusID: otherStatusID });
    const res = await postTicket({});

    expect((await res.json()).ticket.number).toBe(1);
  });
});

describe("PATCH /api/projects/:key/tickets/:num cross-project references", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  async function patchTicket(num: number, body: object) {
    return app.request(`/api/projects/TEST/tickets/${num}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify(body),
    });
  }

  it("rejects a status from another project and leaves the ticket unchanged", async () => {
    const created = await createTicket();
    const { otherStatusID } = await createOtherProjectReferences();

    const res = await patchTicket(created.number, { statusID: otherStatusID });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Status not found in this project.");
    const [row] = await db.select({ statusID: tickets.statusID }).from(tickets).where(eq(tickets.id, created.id));
    expect(row.statusID).toBe(statusID);
  });

  it("rejects a label from another project and keeps the existing labels", async () => {
    const created = await createTicket();
    const { otherLabelID } = await createOtherProjectReferences();
    const [label] = await db.select({ id: labels.id }).from(labels).where(eq(labels.projectID, projectID)).limit(1);
    await patchTicket(created.number, { labelIDs: [label.id] });

    const res = await patchTicket(created.number, { labelIDs: [otherLabelID] });

    expect(res.status).toBe(400);
    const rows = await db.select().from(ticketLabels).where(eq(ticketLabels.ticketID, created.id));
    expect(rows.map(row => row.labelID)).toEqual([label.id]);
  });

  it("rejects duplicate label IDs", async () => {
    const created = await createTicket();
    const [label] = await db.select({ id: labels.id }).from(labels).where(eq(labels.projectID, projectID)).limit(1);

    const res = await patchTicket(created.number, { labelIDs: [label.id, label.id] });

    expect(res.status).toBe(400);
  });

  it("rejects an assignee who is not a project member", async () => {
    const created = await createTicket();
    const { outsider } = await createOtherProjectReferences();

    const res = await patchTicket(created.number, { assigneeID: outsider.id });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Assignee is not a member of this project.");
  });

  it("rejects a parent ticket from another project", async () => {
    const created = await createTicket();
    const { otherTicketID } = await createOtherProjectReferences();

    const res = await patchTicket(created.number, { parentTicketID: otherTicketID });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Parent ticket not found in this project.");
  });

  it("allows clearing the labels and the assignee", async () => {
    const { user: member } = await createExtraUser("Member", "member@test.com");
    await db.insert(projectMembers).values({ projectID, userID: member.id, role: "member" });
    const [label] = await db.select({ id: labels.id }).from(labels).where(eq(labels.projectID, projectID)).limit(1);
    const created = await createTicket();
    await patchTicket(created.number, { assigneeID: member.id, labelIDs: [label.id] });

    const res = await patchTicket(created.number, { assigneeID: null, labelIDs: [] });

    expect(res.status).toBe(200);
    expect((await res.json()).ticket.assigneeID).toBeNull();
    const rows = await db.select().from(ticketLabels).where(eq(ticketLabels.ticketID, created.id));
    expect(rows).toHaveLength(0);
  });
});

describe("POST /api/projects/:key/tickets/:num/clone cross-project references", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  it("rejects a status from another project and creates no clone", async () => {
    const source = await createTicket({ title: "Source" });
    const { otherStatusID } = await createOtherProjectReferences();

    const res = await app.request(`/api/projects/TEST/tickets/${source.number}/clone`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ ticket: { title: "Clone", statusID: otherStatusID } }),
    });

    expect(res.status).toBe(400);
    const rows = await db.select({ id: tickets.id }).from(tickets).where(eq(tickets.projectID, projectID));
    expect(rows).toHaveLength(1);
  });
});

describe("PATCH /api/projects/:key/tickets/:num/move cross-project references", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  async function moveTicket(num: number, body: object) {
    return app.request(`/api/projects/TEST/tickets/${num}/move`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify(body),
    });
  }

  async function createOtherProjectTicket() {
    const { otherTicketID } = await createOtherProjectReferences();
    return otherTicketID;
  }

  it("rejects a status from another project and leaves the ticket unchanged", async () => {
    const ticket = await createTicket();
    const { otherStatusID } = await createOtherProjectReferences();

    const res = await moveTicket(ticket.number, { statusID: otherStatusID });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Status not found in this project.");
    const [row] = await db.select({ statusID: tickets.statusID, position: tickets.position }).from(tickets).where(eq(tickets.id, ticket.id));
    expect(row).toEqual({ statusID, position: ticket.position });
  });

  it("rejects a beforeID from another project", async () => {
    const ticket = await createTicket();
    const otherTicketID = await createOtherProjectTicket();

    const res = await moveTicket(ticket.number, { beforeID: otherTicketID });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Neighbour ticket not found in the target status.");
  });

  it("rejects an afterID from another project", async () => {
    const ticket = await createTicket();
    const otherTicketID = await createOtherProjectTicket();

    const res = await moveTicket(ticket.number, { afterID: otherTicketID });

    expect(res.status).toBe(400);
  });

  it("rejects a neighbour in a different status when the status is unchanged", async () => {
    const doneStatusID = await getStatusIDBySlug("done");
    const ticket = await createTicket();
    const doneTicket = await createTicket({ statusID: doneStatusID });

    const res = await moveTicket(ticket.number, { beforeID: doneTicket.id });

    expect(res.status).toBe(400);
  });

  it("rejects a neighbour from the old column when moving to another status", async () => {
    const doneStatusID = await getStatusIDBySlug("done");
    const ticket = await createTicket();
    const sameColumnTicket = await createTicket();

    const res = await moveTicket(ticket.number, { statusID: doneStatusID, beforeID: sameColumnTicket.id });

    expect(res.status).toBe(400);
  });

  it("accepts a neighbour from the target column when moving to another status", async () => {
    const doneStatusID = await getStatusIDBySlug("done");
    const ticket = await createTicket();
    const doneTicket = await createTicket({ statusID: doneStatusID });

    const res = await moveTicket(ticket.number, { statusID: doneStatusID, beforeID: doneTicket.id });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ticket.statusID).toBe(doneStatusID);
    expect(body.ticket.position > doneTicket.position).toBe(true);
  });

  it("rejects a soft-deleted neighbour", async () => {
    const ticket = await createTicket();
    const deleted = await createTicket();
    await app.request(`/api/projects/TEST/tickets/${deleted.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await moveTicket(ticket.number, { beforeID: deleted.id });

    expect(res.status).toBe(400);
  });

  it("rejects the ticket as its own neighbour", async () => {
    const ticket = await createTicket();

    const res = await moveTicket(ticket.number, { afterID: ticket.id });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("A ticket cannot be moved relative to itself.");
  });
});

describe("ticket visibility in a private project", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies);
    projectID = project.id;
    statusID = await seedStatusID();
  });

  async function makePrivate() {
    await updateProject(cookies, "TEST", { visibility: "private" });
  }

  async function patchTicket(num: number, body: object) {
    return app.request(`/api/projects/TEST/tickets/${num}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify(body),
    });
  }

  async function storedVisibility(ticketID: string) {
    const [row] = await db.select({ visibility: tickets.visibility }).from(tickets).where(eq(tickets.id, ticketID));
    return row.visibility;
  }

  it("rejects a visibility value on create and creates no ticket", async () => {
    await makePrivate();

    const res = await createTicketRequest({ title: "Hidden anyway", visibility: "public" });

    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Ticket visibility cannot be set in a private project.");
    expect(await db.select().from(tickets).where(eq(tickets.projectID, projectID))).toHaveLength(0);
  });

  it("creates a ticket when the request leaves visibility out", async () => {
    await makePrivate();

    const res = await createTicketRequest({ title: "Hidden anyway" });

    expect(res.status).toBe(201);
  });

  it("rejects a visibility value on patch and leaves the ticket unchanged", async () => {
    const created = await createTicket({ visibility: "private" });
    await makePrivate();

    const res = await patchTicket(created.number, { visibility: "public" });

    expect(res.status).toBe(400);
    expect(await storedVisibility(created.id)).toBe("private");
  });

  it("still allows other fields to change", async () => {
    const created = await createTicket();
    await makePrivate();

    const res = await patchTicket(created.number, { title: "Renamed" });

    expect(res.status).toBe(200);
  });

  it("rejects a visibility value on clone and creates no clone", async () => {
    const source = await createTicket();
    await makePrivate();

    const res = await app.request(`/api/projects/TEST/tickets/${source.number}/clone`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ ticket: { title: "Clone", statusID, visibility: "private" } }),
    });

    expect(res.status).toBe(400);
    expect(await db.select().from(tickets).where(eq(tickets.projectID, projectID))).toHaveLength(1);
  });

  it("keeps the stored visibility when the project becomes private and public again", async () => {
    const created = await createTicket({ visibility: "private" });

    await makePrivate();
    await updateProject(cookies, "TEST", { visibility: "public" });

    expect(await storedVisibility(created.id)).toBe("private");
  });
});
