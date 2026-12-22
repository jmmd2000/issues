import { describe, it, expect, beforeEach } from "vitest";
import app from "../index";
import { db } from "../db";
import { comments, labels, projects, statuses, ticketActivity, users } from "../db/schema";
import { and, eq } from "drizzle-orm";
import { ActivityService } from "../services/activityService";
import { TicketSnapshots } from "../services/tickets/snapshot";
import type { TicketSnapshot } from "../lib/types";
import { createAuthenticatedUser, createExtraUser, createLinkTargets, createProject, createTicketInProject, resetDatabase } from "./helpers";

let cookies: string;
let userID: string;
let projectID: string;
let statusID: string;
let altStatusID: string;

async function seedStatusID(slug = "backlog"): Promise<string> {
  const [row] = await db
    .select({ id: statuses.id })
    .from(statuses)
    .where(and(eq(statuses.projectID, projectID), eq(statuses.slug, slug)))
    .limit(1);
  return row.id;
}

async function createTicket(overrides: Partial<{ title: string; description: string; statusID: string; priority: string; labelIDs: string[]; visibility: "public" | "private" }> = {}) {
  const res = await app.request("/api/projects/TEST/tickets", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({ title: "Ticket", statusID, ...overrides }),
  });
  const body = await res.json();
  return body.ticket;
}

async function setupFixture() {
  await resetDatabase();
  ({ cookies } = await createAuthenticatedUser());
  const project = await createProject(cookies);
  projectID = project.id;
  const [me] = await db.select({ id: users.id }).from(users).limit(1);
  userID = me.id;
  statusID = await seedStatusID("backlog");
  altStatusID = await seedStatusID("done");
}

describe("logUpdate", () => {
  beforeEach(setupFixture);

  it("writes nothing when before and after are equal", async () => {
    const ticket = await createTicket({ title: "Stable" });
    const snapshot = await TicketSnapshots.load(db, { ticketID: ticket.id });

    await db.transaction(async tx => {
      await ActivityService.logUpdate(tx, userID, snapshot, snapshot);
    });

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "updated")));
    expect(rows).toHaveLength(0);
  });

  it("writes a row for each changed scalar field", async () => {
    const ticket = await createTicket({ title: "Before", priority: "medium" });
    const before = await TicketSnapshots.load(db, { ticketID: ticket.id });
    const after: TicketSnapshot = { ...before, title: "After", description: "New body", priority: "high" };

    await db.transaction(async tx => {
      await ActivityService.logUpdate(tx, userID, before, after);
    });

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "updated")));
    const byField = new Map(rows.map(r => [r.fieldName, r]));

    expect(byField.get("title")?.oldValue).toEqual({ value: "Before" });
    expect(byField.get("title")?.newValue).toEqual({ value: "After" });
    expect(byField.get("description")?.newValue).toEqual({ value: "New body" });
    expect(byField.get("priority")?.newValue).toEqual({ value: "high" });
  });

  it("writes ref-field changes with {id, name} snapshots", async () => {
    const ticket = await createTicket({ title: "Ref test" });
    const before = await TicketSnapshots.load(db, { ticketID: ticket.id });
    const { cookies: otherCookies, user: other } = await createExtraUser("Other", "other@test.com");
    void otherCookies;
    const after: TicketSnapshot = {
      ...before,
      status: { id: altStatusID, name: "Done" },
      assignee: { id: other.id, name: other.name },
    };

    await db.transaction(async tx => {
      await ActivityService.logUpdate(tx, userID, before, after);
    });

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "updated")));
    const byField = new Map(rows.map(r => [r.fieldName, r]));

    expect((byField.get("statusID")?.oldValue as { id: string }).id).toBe(before.status.id);
    expect((byField.get("statusID")?.newValue as { id: string }).id).toBe(altStatusID);
    expect(byField.get("assigneeID")?.oldValue).toBeNull();
    expect((byField.get("assigneeID")?.newValue as { id: string }).id).toBe(other.id);
  });

  it("emits label_added and label_removed rows via set-diff", async () => {
    const allLabels = await db.select({ id: labels.id, name: labels.name }).from(labels).where(eq(labels.projectID, projectID));
    const [keep, remove, add] = allLabels;

    const ticket = await createTicket({ title: "Labels", labelIDs: [keep.id, remove.id] });
    const before = await TicketSnapshots.load(db, { ticketID: ticket.id });
    const after: TicketSnapshot = {
      ...before,
      labels: [
        { id: keep.id, name: keep.name },
        { id: add.id, name: add.name },
      ],
    };

    await db.transaction(async tx => {
      await ActivityService.logUpdate(tx, userID, before, after);
    });

    const added = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "label_added")));
    const removed = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "label_removed")));

    expect(added).toHaveLength(1);
    expect(added[0].newValue).toEqual({ id: add.id, name: add.name });
    expect(removed).toHaveLength(1);
    expect(removed[0].oldValue).toEqual({ id: remove.id, name: remove.name });
  });

  it("rolls back all activity rows when the transaction throws", async () => {
    const ticket = await createTicket({ title: "Rollback" });
    const before = await TicketSnapshots.load(db, { ticketID: ticket.id });
    const after: TicketSnapshot = { ...before, title: "Would be lost" };

    await expect(
      db.transaction(async tx => {
        await ActivityService.logUpdate(tx, userID, before, after);
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "updated")));
    expect(rows).toHaveLength(0);
  });
});

describe("logComment", () => {
  beforeEach(setupFixture);

  it("rolls back the activity row when the transaction throws", async () => {
    const ticket = await createTicket({ title: "Comment rollback" });
    const [comment] = await db.insert(comments).values({ ticketID: ticket.id, authorID: userID, body: "Lost" }).returning();

    await expect(
      db.transaction(async tx => {
        await ActivityService.logComment(tx, {
          userID,
          ticketID: ticket.id,
          kind: "added",
          comment: { id: comment.id, body: comment.body },
        });
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");

    const rows = await db
      .select()
      .from(ticketActivity)
      .where(and(eq(ticketActivity.ticketID, ticket.id), eq(ticketActivity.action, "comment_added")));
    expect(rows).toHaveLength(0);
  });
});

describe("listForTicket", () => {
  beforeEach(setupFixture);

  it("returns rows newest-first with the acting user joined", async () => {
    const ticket = await createTicket({ title: "Join me" });

    await app.request(`/api/projects/TEST/tickets/${ticket.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "Join me updated" }),
    });

    const rows = await ActivityService.listForTicket(ticket.id);

    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0].createdAt >= rows[rows.length - 1].createdAt).toBe(true);
    expect(rows[0].user?.id).toBe(userID);
    expect(rows[0].user?.name).toBeDefined();
  });
});

describe("GET /api/projects/:key/tickets/:num/activity", () => {
  let ticketNumber: number;

  beforeEach(async () => {
    await setupFixture();
    const ticket = await createTicket({ title: "Activity ticket" });
    ticketNumber = ticket.number;
  });

  it("returns the created activity row with the acting user joined", async () => {
    const res = await app.request(`/api/projects/TEST/tickets/${ticketNumber}/activity`, {
      method: "GET",
      headers: { Cookie: cookies },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.activity).toHaveLength(1);
    expect(body.activity[0].action).toBe("created");
    expect(body.activity[0].user.name).toBe("Test User");
    expect(body.activity[0].newValue).toEqual({ value: "Activity ticket" });
  });

  it("returns rows newest-first across multiple actions", async () => {
    await app.request(`/api/projects/TEST/tickets/${ticketNumber}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ priority: "high" }),
    });
    await app.request(`/api/projects/TEST/tickets/${ticketNumber}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ statusID: altStatusID }),
    });

    const res = await app.request(`/api/projects/TEST/tickets/${ticketNumber}/activity`, {
      method: "GET",
      headers: { Cookie: cookies },
    });
    const body = await res.json();
    const fields = body.activity.map((row: { action: string; fieldName: string | null }) => row.fieldName ?? row.action);
    expect(fields[0]).toBe("statusID");
    expect(fields[1]).toBe("priority");
    expect(fields[fields.length - 1]).toBe("created");
  });

  it("includes comment lifecycle activity rows", async () => {
    const create = await app.request(`/api/projects/TEST/tickets/${ticketNumber}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ body: "Hi" }),
    });
    const { comment } = await create.json();

    await app.request(`/api/projects/TEST/tickets/${ticketNumber}/comments/${comment.id}`, {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    const res = await app.request(`/api/projects/TEST/tickets/${ticketNumber}/activity`, {
      method: "GET",
      headers: { Cookie: cookies },
    });
    const body = await res.json();
    const actions = body.activity.map((row: { action: string }) => row.action);
    expect(actions).toContain("comment_added");
    expect(actions).toContain("comment_deleted");
  });

  it("allows anonymous reads of activity for public tickets in public projects", async () => {
    const res = await app.request(`/api/projects/TEST/tickets/${ticketNumber}/activity`, { method: "GET" });
    expect(res.status).toBe(200);
  });

  it("allows non-member reads of activity for public tickets in public projects", async () => {
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");
    const res = await app.request(`/api/projects/TEST/tickets/${ticketNumber}/activity`, {
      method: "GET",
      headers: { Cookie: outsider },
    });
    expect(res.status).toBe(200);
  });

  it("hides activity for private tickets from anonymous viewers", async () => {
    const priv = await createTicket({ title: "Secret", visibility: "private" });
    const res = await app.request(`/api/projects/TEST/tickets/${priv.number}/activity`, { method: "GET" });
    expect(res.status).toBe(404);
  });

  it("hides activity for private tickets from non-members", async () => {
    const priv = await createTicket({ title: "Secret", visibility: "private" });
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");
    const res = await app.request(`/api/projects/TEST/tickets/${priv.number}/activity`, {
      method: "GET",
      headers: { Cookie: outsider },
    });
    expect(res.status).toBe(404);
  });

  it("returns 404 for unknown ticket numbers", async () => {
    const res = await app.request(`/api/projects/TEST/tickets/9999/activity`, {
      method: "GET",
      headers: { Cookie: cookies },
    });
    expect(res.status).toBe(404);
  });
});

describe("GET /api/projects/:key/activity", () => {
  beforeEach(setupFixture);

  it("returns activity rows newest-first across every ticket in the project", async () => {
    const a = await createTicket({ title: "Alpha" });
    const b = await createTicket({ title: "Beta" });

    await app.request(`/api/projects/TEST/tickets/${b.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ priority: "high" }),
    });

    const res = await app.request("/api/projects/TEST/activity", { method: "GET", headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.activity.length).toBeGreaterThanOrEqual(3);

    const newest = body.activity[0];
    expect(newest.action).toBe("updated");
    expect(newest.fieldName).toBe("priority");
    expect(newest.ticket).toEqual({ id: b.id, number: b.number, title: "Beta" });

    const oldest = body.activity[body.activity.length - 1];
    expect(oldest.action).toBe("created");
    expect(oldest.ticket).toEqual({ id: a.id, number: a.number, title: "Alpha" });
  });

  it("excludes activity for soft-deleted tickets", async () => {
    const visible = await createTicket({ title: "Visible" });
    const deleted = await createTicket({ title: "Deleted" });

    await app.request(`/api/projects/TEST/tickets/${deleted.number}`, {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    const res = await app.request("/api/projects/TEST/activity", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    const ticketIDs = new Set(body.activity.map((row: { ticket: { id: string } }) => row.ticket.id));
    expect(ticketIDs.has(visible.id)).toBe(true);
    expect(ticketIDs.has(deleted.id)).toBe(false);
  });

  it("leaves out activity from other projects", async () => {
    const own = await createTicket({ title: "Own" });
    await createProject(cookies, { key: "OTHER", name: "Other project" });
    const other = await createTicketInProject(cookies, "OTHER", "Elsewhere");

    const res = await app.request("/api/projects/TEST/activity", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    const ticketIDs = new Set(body.activity.map((row: { ticket: { id: string } }) => row.ticket.id));
    expect(ticketIDs.has(own.id)).toBe(true);
    expect(ticketIDs.has(other.id)).toBe(false);
  });

  it("stores each side of a cross-project link under its own ticket's project", async () => {
    const source = await createTicket({ title: "Source" });
    const otherProject = await createProject(cookies, { key: "OTHER", name: "Other project" });
    const target = await createTicketInProject(cookies, "OTHER", "Target");

    const linkRes = await app.request(`/api/projects/TEST/tickets/${source.number}/links`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ targetRef: `OTHER-${target.number}`, linkType: "relates_to", direction: "outgoing" }),
    });
    expect(linkRes.status).toBe(201);

    const linkRows = await db.select({ ticketID: ticketActivity.ticketID, projectID: ticketActivity.projectID }).from(ticketActivity).where(eq(ticketActivity.action, "link_added"));
    expect(linkRows).toHaveLength(2);
    expect(linkRows.find(row => row.ticketID === source.id)?.projectID).toBe(projectID);
    expect(linkRows.find(row => row.ticketID === target.id)?.projectID).toBe(otherProject.id);
  });

  it("respects the limit query param", async () => {
    for (let i = 0; i < 5; i++) await createTicket({ title: `T${i}` });

    const res = await app.request("/api/projects/TEST/activity?limit=2", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.activity).toHaveLength(2);
  });
});

describe("GET /api/feed", () => {
  beforeEach(setupFixture);

  async function seedProjectStatusID(pid: string, slug = "backlog"): Promise<string> {
    const [row] = await db
      .select({ id: statuses.id })
      .from(statuses)
      .where(and(eq(statuses.projectID, pid), eq(statuses.slug, slug)))
      .limit(1);
    return row.id;
  }

  async function createTicketIn(projectKey: string, title: string, projectStatusID: string, visibility?: "public" | "private") {
    const res = await app.request(`/api/projects/${projectKey}/tickets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title, statusID: projectStatusID, visibility }),
    });
    const body = await res.json();
    return body.ticket;
  }

  it("returns only public-project events when unauthenticated", async () => {
    const publicProject = await createProject(cookies, { key: "PUB", visibility: "public" });
    const privateProject = await createProject(cookies, { key: "PRIV", visibility: "private" });
    const publicStatus = await seedProjectStatusID(publicProject.id);
    const privateStatus = await seedProjectStatusID(privateProject.id);
    await createTicketIn("PUB", "Public visible", publicStatus);
    await createTicketIn("PRIV", "Private hidden", privateStatus);

    const res = await app.request("/api/feed");
    const body = await res.json();
    const projectKeys = new Set(body.events.map((event: { project: { key: string } }) => event.project.key));
    expect(projectKeys.has("PUB")).toBe(true);
    expect(projectKeys.has("PRIV")).toBe(false);
  });

  it("returns events from all projects when authenticated", async () => {
    const publicProject = await createProject(cookies, { key: "PUB", visibility: "public" });
    const privateProject = await createProject(cookies, { key: "PRIV", visibility: "private" });
    const publicStatus = await seedProjectStatusID(publicProject.id);
    const privateStatus = await seedProjectStatusID(privateProject.id);
    await createTicketIn("PUB", "Public visible", publicStatus);
    await createTicketIn("PRIV", "Private visible to author", privateStatus);

    const res = await app.request("/api/feed", { headers: { Cookie: cookies } });
    const body = await res.json();
    const projectKeys = new Set(body.events.map((event: { project: { key: string } }) => event.project.key));
    expect(projectKeys.has("PUB")).toBe(true);
    expect(projectKeys.has("PRIV")).toBe(true);
  });

  it("returns events newest-first across every project", async () => {
    const projectOne = await createProject(cookies, { key: "ONE", name: "One" });
    const projectTwo = await createProject(cookies, { key: "TWO", name: "Two" });
    const statusOne = await seedProjectStatusID(projectOne.id);
    const statusTwo = await seedProjectStatusID(projectTwo.id);

    await createTicketIn("ONE", "First", statusOne);
    await createTicketIn("TWO", "Second", statusTwo);
    await createTicketIn("ONE", "Third", statusOne);

    const res = await app.request("/api/feed", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();

    const titles = body.events.map((event: { ticket: { title: string } }) => event.ticket.title);
    expect(titles).toEqual(["Third", "Second", "First"]);
  });

  it("applies the default limit of 20", async () => {
    for (let i = 0; i < 25; i++) await createTicket({ title: `Ticket ${i}` });

    const res = await app.request("/api/feed", { headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.events).toHaveLength(20);
  });

  it("honours the limit query parameter", async () => {
    for (let i = 0; i < 10; i++) await createTicket({ title: `Ticket ${i}` });

    const res = await app.request("/api/feed?limit=5", { headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.events).toHaveLength(5);
  });

  it("rejects a limit above the max", async () => {
    const res = await app.request("/api/feed?limit=51", { headers: { Cookie: cookies } });
    expect(res.status).toBe(400);
  });

  it("excludes activity rows for soft-deleted tickets", async () => {
    const kept = await createTicket({ title: "Kept" });
    const deleted = await createTicket({ title: "Deleted" });

    await app.request(`/api/projects/TEST/tickets/${deleted.number}`, {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    const res = await app.request("/api/feed", { headers: { Cookie: cookies } });
    const body = await res.json();

    const ticketIDs = body.events.map((event: { ticket: { id: string } }) => event.ticket.id);
    expect(ticketIDs).toContain(kept.id);
    expect(ticketIDs).not.toContain(deleted.id);
  });

  it("populates project.key on every event", async () => {
    const projectOne = await createProject(cookies, { key: "ONE", name: "One" });
    const projectTwo = await createProject(cookies, { key: "TWO", name: "Two" });
    const statusOne = await seedProjectStatusID(projectOne.id);
    const statusTwo = await seedProjectStatusID(projectTwo.id);
    await createTicketIn("ONE", "From one", statusOne);
    await createTicketIn("TWO", "From two", statusTwo);

    const res = await app.request("/api/feed", { headers: { Cookie: cookies } });
    const body = await res.json();

    const keysByTitle = new Map<string, string>(body.events.map((event: { project: { key: string }; ticket: { title: string } }) => [event.ticket.title, event.project.key]));
    expect(keysByTitle.get("From one")).toBe("ONE");
    expect(keysByTitle.get("From two")).toBe("TWO");
  });

  it("hides events on private tickets from anonymous viewers", async () => {
    await createTicket({ title: "Public ticket" });
    await createTicket({ title: "Private ticket", visibility: "private" });

    const res = await app.request("/api/feed");
    const body = await res.json();
    const titles = body.events.map((event: { ticket: { title: string } }) => event.ticket.title);
    expect(titles).toContain("Public ticket");
    expect(titles).not.toContain("Private ticket");
  });

  it("hides events on private tickets in non-member public projects from authed viewers", async () => {
    await createTicket({ title: "Public ticket" });
    await createTicket({ title: "Private ticket", visibility: "private" });
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");

    const res = await app.request("/api/feed", { headers: { Cookie: outsider } });
    const body = await res.json();
    const titles = body.events.map((event: { ticket: { title: string } }) => event.ticket.title);
    expect(titles).not.toContain("Private ticket");
  });

  it("shows events on private tickets in member projects", async () => {
    await createTicket({ title: "Public ticket" });
    await createTicket({ title: "Private ticket", visibility: "private" });

    const res = await app.request("/api/feed", { headers: { Cookie: cookies } });
    const body = await res.json();
    const titles = body.events.map((event: { ticket: { title: string } }) => event.ticket.title);
    expect(titles).toEqual(expect.arrayContaining(["Public ticket", "Private ticket"]));
  });

  it("returns each feed project's status categories and label colours in lookups", async () => {
    const project = await createProject(cookies, { key: "ONE", name: "One" });
    const doneStatusID = await seedProjectStatusID(project.id, "done");
    const [label] = await db.select({ id: labels.id, colour: labels.colour }).from(labels).where(eq(labels.projectID, project.id)).limit(1);
    await createTicketIn("ONE", "Finished", doneStatusID);

    const res = await app.request("/api/feed", { headers: { Cookie: cookies } });
    const body = await res.json();

    expect(body.lookups.ONE.statuses).toContainEqual({ id: doneStatusID, category: "done" });
    expect(body.lookups.ONE.labels).toContainEqual({ id: label.id, colour: label.colour });
  });

  it("returns lookup members without email addresses", async () => {
    const project = await createProject(cookies, { key: "ONE", name: "One" });
    await createTicketIn("ONE", "Finished", await seedProjectStatusID(project.id));

    const res = await app.request("/api/feed");
    const body = await res.json();

    expect(body.lookups.ONE.members.length).toBeGreaterThan(0);
    for (const member of body.lookups.ONE.members) {
      expect(Object.keys(member.user).sort()).toEqual(["avatarURL", "id"]);
    }
  });

  it("leaves private projects out of the lookups for anonymous viewers", async () => {
    const privateProject = await createProject(cookies, { key: "PRIV", visibility: "private" });
    await createTicketIn("PRIV", "Private hidden", await seedProjectStatusID(privateProject.id));

    const res = await app.request("/api/feed");
    const body = await res.json();

    expect(body.lookups).not.toHaveProperty("PRIV");
  });
});

describe("description and comment text in activity", () => {
  const textActions = ["updated", "comment_added", "comment_edited", "comment_deleted"];
  let ticketNumber: number;

  function changeTicket(path: string, method: "POST" | "PATCH" | "DELETE", body?: object) {
    return app.request(`/api/projects/TEST/tickets/${ticketNumber}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: body && JSON.stringify(body),
    });
  }

  beforeEach(async () => {
    await setupFixture();
    const ticket = await createTicket({ description: "secret-old-description", visibility: "private" });
    ticketNumber = ticket.number;
    await changeTicket("", "PATCH", { description: "secret-new-description" });
    const created = await changeTicket("/comments", "POST", { body: "secret-first-comment" });
    const { comment } = await created.json();
    await changeTicket(`/comments/${comment.id}`, "PATCH", { body: "secret-edited-comment" });
    await changeTicket(`/comments/${comment.id}`, "DELETE");
    await changeTicket("", "PATCH", { visibility: "public" });
  });

  const feeds = [
    { name: "ticket", path: () => `/api/projects/TEST/tickets/${ticketNumber}/activity`, field: "activity" },
    { name: "project", path: () => "/api/projects/TEST/activity", field: "activity" },
    { name: "home", path: () => "/api/feed", field: "events" },
  ];

  it.each(feeds)("leaves the text out of the $name feed for an anonymous viewer", async ({ path, field }) => {
    const res = await app.request(path());
    const text = await res.text();
    const rows: { action: string; user: { name: string } | null }[] = JSON.parse(text)[field];

    expect(text).not.toContain("secret-");
    expect(rows.map(row => row.action)).toEqual(expect.arrayContaining(textActions));
    expect(rows.every(row => row.user?.name === "Test User")).toBe(true);
  });

  it.each(feeds)("leaves the text out of the $name feed for a signed-in non-member", async ({ path }) => {
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");
    const res = await app.request(path(), { headers: { Cookie: outsider } });
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("secret-");
  });

  it.each(feeds)("keeps the text in the $name feed for a member", async ({ path }) => {
    const res = await app.request(path(), { headers: { Cookie: cookies } });
    const text = await res.text();
    expect(text).toContain("secret-old-description");
    expect(text).toContain("secret-first-comment");
  });
});

describe("link and clone activity visibility", () => {
  let viewerCookies: string;

  const hiddenTitles = ["Hidden in a private project", "Hidden in a public project"];

  async function linkSourceTo(targetRef: string) {
    await app.request("/api/projects/TEST/tickets/1/links", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ targetRef, linkType: "relates_to", direction: "outgoing" }),
    });
  }

  async function fetchActivity(path: string, headers: Record<string, string> = {}) {
    const res = await app.request(path, { headers });
    const body = await res.json();
    const rows: { action: string; newValue: { title?: string } | null }[] = body.activity ?? body.events;
    return { text: JSON.stringify(body), rows };
  }

  function linkedTitles(rows: { action: string; newValue: { title?: string } | null }[]) {
    return rows.filter(row => row.action === "link_added").map(row => row.newValue?.title);
  }

  beforeEach(async () => {
    await setupFixture();
    ({ viewerCookies } = await createLinkTargets(cookies, projectID));
    await createTicket({ title: "Source" });
    await linkSourceTo("PUB-1");
    await linkSourceTo("PRIV-1");
    await linkSourceTo("PUB-2");
  });

  describe("ticket activity", () => {
    it("leaves out link entries that name a ticket the caller cannot see", async () => {
      const { text, rows } = await fetchActivity("/api/projects/TEST/tickets/1/activity", { Cookie: viewerCookies });

      expect(linkedTitles(rows)).toEqual(["Visible public ticket"]);
      for (const title of hiddenTitles) expect(text).not.toContain(title);
    });

    it("leaves out link entries that name a ticket an anonymous viewer cannot see", async () => {
      const { text, rows } = await fetchActivity("/api/projects/TEST/tickets/1/activity");

      expect(linkedTitles(rows)).toEqual(["Visible public ticket"]);
      for (const title of hiddenTitles) expect(text).not.toContain(title);
    });

    it("keeps entries that are not links", async () => {
      const { rows } = await fetchActivity("/api/projects/TEST/tickets/1/activity", { Cookie: viewerCookies });

      expect(rows.some(row => row.action === "created")).toBe(true);
    });

    it("shows every link entry to a member of the other projects", async () => {
      const { rows } = await fetchActivity("/api/projects/TEST/tickets/1/activity", { Cookie: cookies });

      expect(linkedTitles(rows).sort()).toEqual(["Hidden in a private project", "Hidden in a public project", "Visible public ticket"]);
    });

    it("hides an entry when its ticket is made private and shows it again when made public", async () => {
      const setVisibility = (visibility: "public" | "private") =>
        app.request("/api/projects/PUB/tickets/1", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: cookies },
          body: JSON.stringify({ visibility }),
        });

      await setVisibility("private");
      expect(linkedTitles((await fetchActivity("/api/projects/TEST/tickets/1/activity", { Cookie: viewerCookies })).rows)).toEqual([]);

      await setVisibility("public");
      expect(linkedTitles((await fetchActivity("/api/projects/TEST/tickets/1/activity", { Cookie: viewerCookies })).rows)).toEqual(["Visible public ticket"]);
    });
  });

  describe("project feed", () => {
    it("leaves out link entries that name a ticket the caller cannot see", async () => {
      const { text, rows } = await fetchActivity("/api/projects/TEST/activity", { Cookie: viewerCookies });

      expect(linkedTitles(rows)).toEqual(["Visible public ticket"]);
      for (const title of hiddenTitles) expect(text).not.toContain(title);
    });

    it("still returns a full page when the newest entries are hidden", async () => {
      const { rows } = await fetchActivity("/api/projects/TEST/activity?limit=2", { Cookie: viewerCookies });

      expect(rows.map(row => row.action)).toEqual(["link_added", "created"]);
    });
  });

  describe("home feed", () => {
    it("leaves out link entries that name a ticket the caller cannot see", async () => {
      const { text } = await fetchActivity("/api/feed", { Cookie: viewerCookies });

      for (const title of hiddenTitles) expect(text).not.toContain(title);
    });

    it("leaves out link entries that name a ticket an anonymous viewer cannot see", async () => {
      const { text } = await fetchActivity("/api/feed");

      for (const title of hiddenTitles) expect(text).not.toContain(title);
    });
  });

  describe("cloned from entries", () => {
    async function cloneHiddenTicket() {
      const [publicProject] = await db.select({ id: projects.id }).from(projects).where(eq(projects.key, "PUB")).limit(1);
      const [status] = await db.select({ id: statuses.id }).from(statuses).where(eq(statuses.projectID, publicProject.id)).limit(1);
      await app.request("/api/projects/PUB/tickets/2/clone", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookies },
        body: JSON.stringify({ ticket: { title: "Public clone", statusID: status.id } }),
      });
    }

    it("leaves out the clone entries when the caller cannot see the source ticket", async () => {
      await cloneHiddenTicket();

      const { text, rows } = await fetchActivity("/api/projects/PUB/tickets/3/activity", { Cookie: viewerCookies });

      expect(rows.some(row => row.action === "cloned_from" || row.action === "link_added")).toBe(false);
      expect(text).not.toContain("Hidden in a public project");
    });

    it("shows the clone entries to a member of the source ticket's project", async () => {
      await cloneHiddenTicket();

      const { rows } = await fetchActivity("/api/projects/PUB/tickets/3/activity", { Cookie: cookies });

      expect(rows.some(row => row.action === "cloned_from")).toBe(true);
    });
  });
});
