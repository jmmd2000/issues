import { describe, it, expect, beforeEach } from "vitest";
import app from "../index";
import { db } from "../db";
import { labels, projectMembers, sessions, statuses } from "../db/schema";
import { and, eq } from "drizzle-orm";
import { createAuthenticatedUser, createExtraUser, createProject, resetDatabase, updateProject } from "./helpers";

let cookies: string;

async function getStatusID(projectID: string, slug: string): Promise<string> {
  const [row] = await db
    .select({ id: statuses.id })
    .from(statuses)
    .where(and(eq(statuses.projectID, projectID), eq(statuses.slug, slug)))
    .limit(1);
  return row.id;
}

describe("POST /api/projects/create", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
  });

  it("creates project", async () => {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ key: "TEST", name: "Test Project", description: "This is a new project", visibility: "public" }),
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.project.name).toBe("Test Project");
    expect(body.project.repo).toBeNull();
    expect(body.project.stack).toEqual([]);
  });

  it("returns 401 for non-authenticated requests", async () => {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "TEST", name: "Test Project", description: "This is a new project", visibility: "public" }),
    });
    expect(res.status).toBe(401);
  });

  async function createWithKey(requestCookies: string, key: string) {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: requestCookies },
      body: JSON.stringify({ key, name: "Second", description: "", visibility: "public" }),
    });
    return { status: res.status, body: await res.json() };
  }

  it("refuses a key that is in use and names the project that has it", async () => {
    await createProject(cookies, { key: "DUPE", name: "First" });

    const { status, body } = await createWithKey(cookies, "dupe");

    expect(status).toBe(409);
    expect(body.message).toBe("DUPE is already used by First.");
  });

  it("does not name a private project the caller cannot see", async () => {
    await createProject(cookies, { key: "HIDE", name: "Secret plans", visibility: "private", showOnHomePage: false });
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const { status, body } = await createWithKey(otherCookies, "HIDE");

    expect(status).toBe(409);
    expect(body.message).toBe("HIDE is already in use.");
  });

  it("names a private project that is listed on the home page", async () => {
    await createProject(cookies, { key: "LIST", name: "Listed", visibility: "private", showOnHomePage: true });
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const { body } = await createWithKey(otherCookies, "LIST");

    expect(body.message).toBe("LIST is already used by Listed.");
  });

  it("rejects key shorter than 2 characters", async () => {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ key: "A", name: "Short Key", description: "Too short", visibility: "public" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects key longer than 6 characters", async () => {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ key: "TOOLONG", name: "Long Key", description: "Too long", visibility: "public" }),
    });
    expect(res.status).toBe(400);
  });

  it("uppercases the project key", async () => {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ key: "test", name: "Uppercase Test", description: "Should uppercase", visibility: "public" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.project.key).toBe("TEST");
  });

  it("assigns creator as project owner", async () => {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ key: "OWN", name: "Owner Test", description: "Check ownership", visibility: "public" }),
    });
    const body = await res.json();
    const projectID = body.project.id;

    const members = await db.select().from(projectMembers).where(eq(projectMembers.projectID, projectID));
    expect(members).toHaveLength(1);
    expect(members[0].role).toBe("owner");
  });

  it("persists private visibility", async () => {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ key: "PRIV", name: "Private Project", description: "Should be private", visibility: "private" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.project.visibility).toBe("private");
  });

  it("turns show on home page off by default", async () => {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ key: "PRIV", name: "Private Project", description: "No setting given", visibility: "private" }),
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.project.showOnHomePage).toBe(false);
  });

  it("persists show on home page", async () => {
    const project = await createProject(cookies, { key: "PRIV", visibility: "private", showOnHomePage: true });
    expect(project.showOnHomePage).toBe(true);
  });

  it("rejects invalid repo URL", async () => {
    const res = await app.request("/api/projects/create", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({
        key: "BAD",
        name: "Bad Repo",
        description: "Invalid URL",
        visibility: "public",
        repo: "not-a-url",
        stack: [],
      }),
    });

    expect(res.status).toBe(400);
  });
});

describe("GET /api/projects/", () => {
  let cookies: string;

  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
  });

  it("returns public projects for anonymous users", async () => {
    await createProject(cookies, { key: "PUB", name: "Public", visibility: "public" });
    await createProject(cookies, { key: "PRIV", name: "Private", visibility: "private" });

    const res = await app.request("/api/projects", { method: "GET" });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.projects).toHaveLength(1);
    expect(body.projects[0].name).toBe("Public");
  });

  it("returns public and member projects for authenticated users", async () => {
    await createProject(cookies, { key: "PUB", name: "Public", visibility: "public" });
    await createProject(cookies, { key: "PRIV", name: "Private", visibility: "private" });

    const res = await app.request("/api/projects", {
      method: "GET",
      headers: { Cookie: cookies },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.projects).toHaveLength(2);
  });

  it("returns public projects but not non-member private ones for authed users", async () => {
    await createProject(cookies, { key: "PUB", visibility: "public" });
    await createProject(cookies, { key: "PRIV", visibility: "private" });
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const res = await app.request("/api/projects", {
      method: "GET",
      headers: { Cookie: otherCookies },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.projects).toHaveLength(1);
    expect(body.projects[0].key).toBe("PUB");
  });

  it("returns 401 for expired session cookie", async () => {
    // eslint-disable-next-line drizzle/enforce-delete-with-where -- the test removes every session so the cookie no longer matches one
    await db.delete(sessions);

    const res = await app.request("/api/projects", {
      method: "GET",
      headers: { Cookie: cookies },
    });

    expect(res.status).toBe(401);
  });
});

describe("GET /api/projects/with-counts", () => {
  let cookies: string;

  async function createTicket(projectKey: string, statusID: string, title = "Ticket", visibility?: "public" | "private") {
    const res = await app.request(`/api/projects/${projectKey}/tickets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title, statusID, visibility }),
    });
    const body = await res.json();
    return body.ticket;
  }

  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
  });

  it("rejects unauthenticated requests with 401", async () => {
    const res = await app.request("/api/projects/with-counts", { method: "GET" });
    expect(res.status).toBe(401);
  });

  it("returns projects with openCount = 0 when there are no tickets", async () => {
    await createProject(cookies, { key: "ALPHA", name: "Alpha" });
    await createProject(cookies, { key: "BETA", name: "Beta" });

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.projects).toHaveLength(2);
    for (const project of body.projects) {
      expect(project.openCount).toBe(0);
    }
  });

  it("counts only tickets in backlog or active status categories", async () => {
    const project = await createProject(cookies, { key: "MIX" });
    const backlog = await getStatusID(project.id, "backlog");
    const inProgress = await getStatusID(project.id, "in-progress");
    const done = await getStatusID(project.id, "done");
    const cancelled = await getStatusID(project.id, "cancelled");

    await createTicket("MIX", backlog, "Backlog A");
    await createTicket("MIX", backlog, "Backlog B");
    await createTicket("MIX", inProgress, "Active");
    await createTicket("MIX", done, "Closed");
    await createTicket("MIX", cancelled, "Cancelled");

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    const mix = body.projects.find((p: { key: string; openCount: number }) => p.key === "MIX");
    expect(mix.openCount).toBe(3);
  });

  it("gives a non-member only the home page details of a listed private project", async () => {
    const project = await createProject(cookies, { key: "PRIV", name: "Private", visibility: "private", showOnHomePage: true, repo: "https://example.com/repo", stack: ["ts"] });
    const backlog = await getStatusID(project.id, "backlog");
    await createTicket("PRIV", backlog, "Private ticket");
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: otherCookies } });
    const body = await res.json();

    expect(body.projects).toHaveLength(1);
    expect(Object.keys(body.projects[0]).sort()).toEqual(["description", "id", "isLocked", "key", "name", "openCount"]);
    expect(body.projects[0]).toMatchObject({ key: "PRIV", openCount: 1, isLocked: true });
  });

  it("gives a member the full listed private project, unlocked", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private", showOnHomePage: true, repo: "https://example.com/repo" });

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();

    expect(body.projects[0]).toMatchObject({ key: "PRIV", isLocked: false, repo: "https://example.com/repo", showOnHomePage: true });
  });

  it("hides a private project with show on home page off from a non-member", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private", showOnHomePage: false });
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: otherCookies } });
    const body = await res.json();

    expect(body.projects).toEqual([]);
  });

  it("excludes soft-deleted tickets from the count", async () => {
    const project = await createProject(cookies, { key: "DEL" });
    const [{ id: backlog }] = await db
      .select({ id: statuses.id })
      .from(statuses)
      .where(and(eq(statuses.projectID, project.id), eq(statuses.slug, "backlog")));
    await createTicket("DEL", backlog, "Kept");
    const deleted = await createTicket("DEL", backlog, "Deleted");

    await app.request(`/api/projects/DEL/tickets/${deleted.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    const del = body.projects.find((p: { key: string; openCount: number }) => p.key === "DEL");
    expect(del.openCount).toBe(1);
  });

  it("returns public projects and member private projects, omits non-member private", async () => {
    await createProject(cookies, { key: "PUB", visibility: "public" });
    await createProject(cookies, { key: "MINE", visibility: "private" });
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");
    await createProject(otherCookies, { key: "THEIRS", visibility: "private" });

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    const keys = body.projects.map((p: { key: string }) => p.key).sort();
    expect(keys).toEqual(["MINE", "PUB"]);
  });

  it("excludes private tickets from openCount on non-member public projects", async () => {
    const project = await createProject(cookies, { key: "PUB", visibility: "public" });
    const [{ id: backlog }] = await db
      .select({ id: statuses.id })
      .from(statuses)
      .where(and(eq(statuses.projectID, project.id), eq(statuses.slug, "backlog")));
    await createTicket("PUB", backlog, "Public ticket");
    await createTicket("PUB", backlog, "Private ticket", "private");

    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");
    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: outsider } });
    const body = await res.json();
    const pub = body.projects.find((p: { key: string }) => p.key === "PUB");
    expect(pub.openCount).toBe(1);
  });

  it("includes private tickets in openCount on member projects", async () => {
    const project = await createProject(cookies, { key: "PUB", visibility: "public" });
    const [{ id: backlog }] = await db
      .select({ id: statuses.id })
      .from(statuses)
      .where(and(eq(statuses.projectID, project.id), eq(statuses.slug, "backlog")));
    await createTicket("PUB", backlog, "Public ticket");
    await createTicket("PUB", backlog, "Private ticket", "private");

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    const pub = body.projects.find((p: { key: string }) => p.key === "PUB");
    expect(pub.openCount).toBe(2);
  });

  it("returns the latest ticket update as lastActivityAt, or null when a project has no tickets", async () => {
    const project = await createProject(cookies, { key: "BUSY" });
    await createProject(cookies, { key: "IDLE" });
    const backlog = await getStatusID(project.id, "backlog");
    await createTicket("BUSY", backlog, "Older");
    const newest = await createTicket("BUSY", backlog, "Newest");

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    const busy = body.projects.find((p: { key: string }) => p.key === "BUSY");
    const idle = body.projects.find((p: { key: string }) => p.key === "IDLE");

    expect(Date.parse(busy.lastActivityAt)).toBe(Date.parse(newest.updatedAt));
    expect(idle.lastActivityAt).toBeNull();
  });

  it("ignores soft-deleted tickets in lastActivityAt", async () => {
    const project = await createProject(cookies, { key: "DEL" });
    const backlog = await getStatusID(project.id, "backlog");
    const kept = await createTicket("DEL", backlog, "Kept");
    const deleted = await createTicket("DEL", backlog, "Deleted");
    await app.request(`/api/projects/DEL/tickets/${deleted.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();

    expect(Date.parse(body.projects[0].lastActivityAt)).toBe(Date.parse(kept.updatedAt));
  });

  it("leaves private ticket activity out of lastActivityAt for a non-member and includes it for a member", async () => {
    const project = await createProject(cookies, { key: "PUB", visibility: "public" });
    const backlog = await getStatusID(project.id, "backlog");
    const publicTicket = await createTicket("PUB", backlog, "Public ticket");
    const privateTicket = await createTicket("PUB", backlog, "Private ticket", "private");
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");

    const asOutsider = await (await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: outsider } })).json();
    const asMember = await (await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } })).json();

    expect(Date.parse(asOutsider.projects[0].lastActivityAt)).toBe(Date.parse(publicTicket.updatedAt));
    expect(Date.parse(asMember.projects[0].lastActivityAt)).toBe(Date.parse(privateTicket.updatedAt));
  });

  it("counts tickets in each status category, leaving out soft-deleted ones", async () => {
    const project = await createProject(cookies, { key: "MIX" });
    const backlog = await getStatusID(project.id, "backlog");
    const inProgress = await getStatusID(project.id, "in-progress");
    const done = await getStatusID(project.id, "done");
    const cancelled = await getStatusID(project.id, "cancelled");
    await createTicket("MIX", backlog, "Backlog A");
    await createTicket("MIX", backlog, "Backlog B");
    await createTicket("MIX", inProgress, "Active");
    await createTicket("MIX", done, "Closed");
    await createTicket("MIX", cancelled, "Cancelled");
    const deleted = await createTicket("MIX", inProgress, "Deleted");
    await app.request(`/api/projects/MIX/tickets/${deleted.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    const [mix] = (await res.json()).projects;

    expect(mix.statusCounts).toEqual({ backlog: 2, active: 1, done: 1, cancelled: 1 });
    expect(mix.openCount).toBe(mix.statusCounts.backlog + mix.statusCounts.active);
  });

  it("lists tickets in play in board order with their status, leaving out soft-deleted ones", async () => {
    const project = await createProject(cookies, { key: "PLAY" });
    const backlog = await getStatusID(project.id, "backlog");
    const inProgress = await getStatusID(project.id, "in-progress");
    const inReview = await getStatusID(project.id, "in-review");
    await createTicket("PLAY", backlog, "Waiting");
    const reviewing = await createTicket("PLAY", inReview, "Reviewing");
    const building = await createTicket("PLAY", inProgress, "Building");
    const deleted = await createTicket("PLAY", inProgress, "Deleted");
    await app.request(`/api/projects/PLAY/tickets/${deleted.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: cookies } });
    const [play] = (await res.json()).projects;

    expect(play.ticketsInPlay).toEqual([
      { number: building.number, title: "Building", status: { name: "In Progress", category: "active" } },
      { number: reviewing.number, title: "Reviewing", status: { name: "In Review", category: "active" } },
    ]);
  });

  it("gives a non-member of a public project counts and tickets in play for its public tickets only", async () => {
    const project = await createProject(cookies, { key: "PUB", visibility: "public" });
    const backlog = await getStatusID(project.id, "backlog");
    const inProgress = await getStatusID(project.id, "in-progress");
    await createTicket("PUB", inProgress, "Public work");
    await createTicket("PUB", inProgress, "Private work", "private");
    await createTicket("PUB", backlog, "Private idea", "private");
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");

    const res = await app.request("/api/projects/with-counts", { method: "GET", headers: { Cookie: outsider } });
    const [pub] = (await res.json()).projects;

    expect(pub.statusCounts).toEqual({ backlog: 0, active: 1, done: 0, cancelled: 0 });
    expect(pub.ticketsInPlay.map((ticket: { title: string }) => ticket.title)).toEqual(["Public work"]);
  });
});

describe("GET /api/projects/public", () => {
  let cookies: string;

  async function createTicket(projectKey: string, statusID: string, title = "Ticket", visibility?: "public" | "private") {
    const res = await app.request(`/api/projects/${projectKey}/tickets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title, statusID, visibility }),
    });
    const body = await res.json();
    return body.ticket;
  }

  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
  });

  it("returns identical payload with or without a session cookie", async () => {
    await createProject(cookies, { key: "PUB", name: "Public", visibility: "public" });

    const anon = await app.request("/api/projects/public", { method: "GET" });
    const authed = await app.request("/api/projects/public", { method: "GET", headers: { Cookie: cookies } });

    expect(anon.status).toBe(200);
    expect(authed.status).toBe(200);
    const anonBody = await anon.json();
    const authedBody = await authed.json();
    expect(anonBody).toEqual(authedBody);
  });

  it("omits private projects entirely", async () => {
    await createProject(cookies, { key: "PUB", name: "Public", visibility: "public" });
    await createProject(cookies, { key: "PRIV", name: "Private", visibility: "private" });

    const res = await app.request("/api/projects/public", { method: "GET" });
    const body = await res.json();
    const keys = body.projects.map((p: { key: string }) => p.key);
    expect(keys).toEqual(["PUB"]);
  });

  it("counts only open tickets and excludes soft-deleted", async () => {
    const project = await createProject(cookies, { key: "PUB", visibility: "public" });
    const backlog = await getStatusID(project.id, "backlog");
    const done = await getStatusID(project.id, "done");
    await createTicket("PUB", backlog, "Open");
    await createTicket("PUB", done, "Closed");
    const deleted = await createTicket("PUB", backlog, "Deleted");
    await app.request(`/api/projects/PUB/tickets/${deleted.number}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await app.request("/api/projects/public", { method: "GET" });
    const body = await res.json();
    expect(body.projects[0].openCount).toBe(1);
  });

  it("lists a private project with show on home page as locked and counts all its open tickets", async () => {
    const project = await createProject(cookies, { key: "PRIV", name: "Private", visibility: "public", showOnHomePage: true });
    const backlog = await getStatusID(project.id, "backlog");
    await createTicket("PRIV", backlog, "Public ticket", "public");
    await createTicket("PRIV", backlog, "Private ticket", "private");
    await updateProject(cookies, "PRIV", { name: "Private", visibility: "private", showOnHomePage: true });

    const res = await app.request("/api/projects/public", { method: "GET" });
    const body = await res.json();

    expect(body.projects).toHaveLength(1);
    expect(body.projects[0]).toMatchObject({ key: "PRIV", openCount: 2, isLocked: true });
    expect(body.projects[0]).not.toHaveProperty("lastActivityAt");
  });

  it("does not list a private project with show on home page off", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private", showOnHomePage: false });

    const res = await app.request("/api/projects/public", { method: "GET" });
    const body = await res.json();

    expect(body.projects).toEqual([]);
  });

  it("counts only public tickets of a public project even when show on home page is on", async () => {
    const project = await createProject(cookies, { key: "PUB", visibility: "public", showOnHomePage: true });
    const backlog = await getStatusID(project.id, "backlog");
    await createTicket("PUB", backlog, "Public ticket", "public");
    await createTicket("PUB", backlog, "Private ticket", "private");

    const res = await app.request("/api/projects/public", { method: "GET" });
    const body = await res.json();

    expect(body.projects[0]).toMatchObject({ key: "PUB", openCount: 1, isLocked: false });
  });

  it("returns only the whitelisted fields", async () => {
    await createProject(cookies, { key: "PUB", name: "Public", description: "Hello", visibility: "public", repo: "https://example.com/repo", stack: ["ts"] });

    const res = await app.request("/api/projects/public", { method: "GET" });
    const body = await res.json();
    const project = body.projects[0];

    expect(Object.keys(project).sort()).toEqual(["description", "id", "isLocked", "key", "lastActivityAt", "name", "openCount"]);
    expect(project).not.toHaveProperty("repo");
    expect(project).not.toHaveProperty("stack");
    expect(project).not.toHaveProperty("ownerID");
    expect(project).not.toHaveProperty("visibility");
    expect(project).not.toHaveProperty("metadata");
    expect(project).not.toHaveProperty("createdAt");
    expect(project).not.toHaveProperty("updatedAt");
  });

  it("excludes private tickets from openCount", async () => {
    const project = await createProject(cookies, { key: "PUB", visibility: "public" });
    const [{ id: backlog }] = await db
      .select({ id: statuses.id })
      .from(statuses)
      .where(and(eq(statuses.projectID, project.id), eq(statuses.slug, "backlog")));
    await createTicket("PUB", backlog, "Public ticket");
    await createTicket("PUB", backlog, "Private ticket", "private");

    const res = await app.request("/api/projects/public", { method: "GET" });
    const body = await res.json();
    expect(body.projects[0].openCount).toBe(1);
  });

  it("returns lastActivityAt from public tickets only, and null for a project with no tickets", async () => {
    const project = await createProject(cookies, { key: "BUSY", name: "Busy", visibility: "public" });
    await createProject(cookies, { key: "IDLE", name: "Idle", visibility: "public" });
    const backlog = await getStatusID(project.id, "backlog");
    const publicTicket = await createTicket("BUSY", backlog, "Public ticket");
    await createTicket("BUSY", backlog, "Private ticket", "private");

    const res = await app.request("/api/projects/public", { method: "GET" });
    const body = await res.json();
    const busy = body.projects.find((p: { key: string }) => p.key === "BUSY");
    const idle = body.projects.find((p: { key: string }) => p.key === "IDLE");

    expect(Date.parse(busy.lastActivityAt)).toBe(Date.parse(publicTicket.updatedAt));
    expect(idle.lastActivityAt).toBeNull();
  });
});

describe("GET /api/projects/:key", () => {
  let cookies: string;

  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
  });

  it("returns project with statuses, labels, and members", async () => {
    await createProject(cookies, { key: "PROJ" });

    const res = await app.request("/api/projects/PROJ", { method: "GET" });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.project.key).toBe("PROJ");
    expect(body.project.statuses).toHaveLength(7);
    expect(body.project.labels).toHaveLength(6);
    expect(body.project.members).toHaveLength(1);
  });

  it("returns member user details", async () => {
    await createProject(cookies, { key: "PROJ" });

    const res = await app.request("/api/projects/PROJ", {
      method: "GET",
      headers: { Cookie: cookies },
    });

    const body = await res.json();
    const member = body.project.members[0];
    expect(member.role).toBe("owner");
    expect(member.user.name).toBe("Test User");
    expect(member.user.email).toBe("test@test.com");
    expect(member.user).not.toHaveProperty("passwordHash");
  });

  it("hides member email from anonymous viewers", async () => {
    await createProject(cookies, { key: "PUB", visibility: "public" });

    const res = await app.request("/api/projects/PUB", { method: "GET" });

    const body = await res.json();
    const member = body.project.members[0];
    expect(member.user.name).toBe("Test User");
    expect(member.user).not.toHaveProperty("email");
  });

  it("returns 404 for non-existent project", async () => {
    const res = await app.request("/api/projects/NOPE", { method: "GET" });

    expect(res.status).toBe(404);
  });

  it("uppercases key param for lookup", async () => {
    await createProject(cookies, { key: "UP" });

    const res = await app.request("/api/projects/up", { method: "GET" });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.project.key).toBe("UP");
  });

  it("returns 400 for key shorter than 2 characters", async () => {
    const res = await app.request("/api/projects/A", { method: "GET" });

    expect(res.status).toBe(400);
  });
});

describe("PATCH /api/projects/:key", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
  });

  it("updates name, description, repo, stack, metadata, and visibility", async () => {
    await createProject(cookies, { key: "PROJ", visibility: "public" });

    const res = await app.request("/api/projects/PROJ", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({
        name: "New Name",
        description: "New description",
        repo: "https://github.com/x/y",
        stack: ["Hono", "Drizzle"],
        metadata: { docs: "https://docs.example.com", notes: "main side project" },
        visibility: "private",
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.project.name).toBe("New Name");
    expect(body.project.description).toBe("New description");
    expect(body.project.repo).toBe("https://github.com/x/y");
    expect(body.project.stack).toEqual(["Hono", "Drizzle"]);
    expect(body.project.metadata).toEqual({ docs: "https://docs.example.com", notes: "main side project" });
    expect(body.project.visibility).toBe("private");
  });

  it("returns 401 when not authenticated", async () => {
    await createProject(cookies, { key: "PROJ" });

    const res = await app.request("/api/projects/PROJ", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "X", description: "X", repo: null, stack: [], metadata: {}, visibility: "public" }),
    });

    expect(res.status).toBe(401);
  });

  it("returns 404 for non-existent project", async () => {
    const res = await app.request("/api/projects/NOPE", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ name: "X", description: "X", repo: null, stack: [], metadata: {}, visibility: "public" }),
    });

    expect(res.status).toBe(404);
  });

  it("returns 404 when authed user is not a member of a public project", async () => {
    await createProject(cookies, { key: "PUB", visibility: "public" });
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const res = await app.request("/api/projects/PUB", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: otherCookies },
      body: JSON.stringify({ name: "Hacked", description: "X", repo: null, stack: [], metadata: {}, visibility: "public" }),
    });

    expect(res.status).toBe(404);
  });

  it("returns 404 when authed user is not a member of a private project", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private" });
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const res = await app.request("/api/projects/PRIV", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: otherCookies },
      body: JSON.stringify({ name: "Hacked", description: "X", repo: null, stack: [], metadata: {}, visibility: "private" }),
    });

    expect(res.status).toBe(404);
  });

  it("allows members to update private projects", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private" });

    const updated = await updateProject(cookies, "PRIV", { name: "Renamed", visibility: "private" });

    expect(updated.name).toBe("Renamed");
    expect(updated.visibility).toBe("private");
  });

  it("updates show on home page", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private" });

    const turnedOn = await updateProject(cookies, "PRIV", { visibility: "private", showOnHomePage: true });
    expect(turnedOn.showOnHomePage).toBe(true);

    const turnedOff = await updateProject(cookies, "PRIV", { visibility: "private", showOnHomePage: false });
    expect(turnedOff.showOnHomePage).toBe(false);
  });

  it("keeps show on home page when the field is left out", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private", showOnHomePage: true });

    const updated = await updateProject(cookies, "PRIV", { name: "Renamed", visibility: "private" });

    expect(updated.name).toBe("Renamed");
    expect(updated.showOnHomePage).toBe(true);
  });

  it("rejects a show on home page value that is not a boolean", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private" });

    const res = await app.request("/api/projects/PRIV", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ name: "X", description: "X", repo: null, stack: [], metadata: {}, visibility: "private", showOnHomePage: "yes" }),
    });

    expect(res.status).toBe(400);
  });

  it("rejects attempt to change key via body", async () => {
    await createProject(cookies, { key: "PROJ" });

    const res = await app.request("/api/projects/PROJ", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({
        name: "X",
        description: "X",
        repo: null,
        stack: [],
        metadata: {},
        visibility: "public",
        key: "HACK",
      }),
    });

    expect(res.status).toBe(400);
  });

  it("clears repo when set to null", async () => {
    await createProject(cookies, { key: "PROJ", repo: "https://github.com/x/y" });

    const updated = await updateProject(cookies, "PROJ", { repo: null });

    expect(updated.repo).toBeNull();
  });
});

describe("DELETE /api/projects/:key", () => {
  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
  });

  it("deletes project as owner", async () => {
    await createProject(cookies, { key: "PROJ" });

    const res = await app.request("/api/projects/PROJ", {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    expect(res.status).toBe(204);

    const getRes = await app.request("/api/projects/PROJ", {
      method: "GET",
      headers: { Cookie: cookies },
    });
    expect(getRes.status).toBe(404);
  });

  it("cascades deletion to statuses, labels, and members", async () => {
    const project = await createProject(cookies, { key: "PROJ" });

    await app.request("/api/projects/PROJ", {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    const remainingStatuses = await db.select().from(statuses).where(eq(statuses.projectID, project.id));
    const remainingLabels = await db.select().from(labels).where(eq(labels.projectID, project.id));
    const remainingMembers = await db.select().from(projectMembers).where(eq(projectMembers.projectID, project.id));
    expect(remainingStatuses).toHaveLength(0);
    expect(remainingLabels).toHaveLength(0);
    expect(remainingMembers).toHaveLength(0);
  });

  it("returns 401 when not authenticated", async () => {
    await createProject(cookies, { key: "PROJ" });

    const res = await app.request("/api/projects/PROJ", { method: "DELETE" });

    expect(res.status).toBe(401);
  });

  it("returns 404 for non-existent project", async () => {
    const res = await app.request("/api/projects/NOPE", {
      method: "DELETE",
      headers: { Cookie: cookies },
    });

    expect(res.status).toBe(404);
  });

  it("returns 404 when authed user is not a member", async () => {
    await createProject(cookies, { key: "PROJ" });
    const { cookies: otherCookies } = await createExtraUser("Other", "other@test.com");

    const res = await app.request("/api/projects/PROJ", {
      method: "DELETE",
      headers: { Cookie: otherCookies },
    });

    expect(res.status).toBe(404);
  });

  it("returns 403 when authed member is not owner", async () => {
    const project = await createProject(cookies, { key: "PROJ" });
    const { user: otherUser, cookies: otherCookies } = await createExtraUser("Other", "other@test.com");
    await db.insert(projectMembers).values({ projectID: project.id, userID: otherUser.id, role: "member" });

    const res = await app.request("/api/projects/PROJ", {
      method: "DELETE",
      headers: { Cookie: otherCookies },
    });

    expect(res.status).toBe(403);
  });
});

describe("GET /api/projects/:key/stats", () => {
  let projectID: string;
  let backlogStatusID: string;
  let doneStatusID: string;

  async function createTicket(authCookies: string, statusID: string, overrides: Partial<{ title: string; assigneeID: string | null; visibility: "public" | "private" }> = {}) {
    const res = await app.request("/api/projects/STATS/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookies },
      body: JSON.stringify({ title: "Stat", statusID, ...overrides }),
    });
    const body = await res.json();
    return body.ticket;
  }

  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
    const project = await createProject(cookies, { key: "STATS" });
    projectID = project.id;
    backlogStatusID = await getStatusID(projectID, "backlog");
    doneStatusID = await getStatusID(projectID, "done");
  });

  it("returns zero counts for a fresh project", async () => {
    const res = await app.request("/api/projects/STATS/stats", { method: "GET", headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stats).toMatchObject({
      totalTickets: 0,
      openTickets: 0,
      closedTickets: 0,
      lastActivityAt: null,
      byMember: {},
    });
  });

  it("counts open vs closed tickets and tracks last activity", async () => {
    await createTicket(cookies, backlogStatusID, { title: "Open A" });
    await createTicket(cookies, backlogStatusID, { title: "Open B" });
    await createTicket(cookies, doneStatusID, { title: "Closed" });

    const res = await app.request("/api/projects/STATS/stats", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.stats.totalTickets).toBe(3);
    expect(body.stats.openTickets).toBe(2);
    expect(body.stats.closedTickets).toBe(1);
    expect(body.stats.lastActivityAt).not.toBeNull();
  });

  it("aggregates per-member assignee and reporter counts", async () => {
    const { user: other } = await createExtraUser("Other", "other@test.com");
    await db.insert(projectMembers).values({ projectID, userID: other.id, role: "member" });

    await createTicket(cookies, backlogStatusID, { title: "Self assigned" });
    await createTicket(cookies, backlogStatusID, { title: "Other assigned", assigneeID: other.id });
    await createTicket(cookies, doneStatusID, { title: "Other closed", assigneeID: other.id });

    const res = await app.request("/api/projects/STATS/stats", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();

    const reporter = Object.entries(body.stats.byMember).find(([id]) => id !== other.id)?.[1];
    expect(reporter.reported).toBe(3);
    expect(reporter.assignedOpen).toBe(0);

    const otherStats = body.stats.byMember[other.id];
    expect(otherStats.assignedOpen).toBe(1);
    expect(otherStats.assignedTotal).toBe(2);
    expect(otherStats.reported).toBe(0);
  });

  it("allows non-member reads when the project is public", async () => {
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");
    const res = await app.request("/api/projects/STATS/stats", { method: "GET", headers: { Cookie: outsider } });
    expect(res.status).toBe(200);
  });

  it("rejects non-member reads when the project is private", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private" });
    const { cookies: outsider } = await createExtraUser("Outsider", "outsider@test.com");
    const res = await app.request("/api/projects/PRIV/stats", { method: "GET", headers: { Cookie: outsider } });
    expect(res.status).toBe(404);
  });

  it("allows anonymous reads when the project is public", async () => {
    const res = await app.request("/api/projects/STATS/stats", { method: "GET" });
    expect(res.status).toBe(200);
  });

  it("rejects anonymous reads when the project is private", async () => {
    await createProject(cookies, { key: "PRIV", visibility: "private" });
    const res = await app.request("/api/projects/PRIV/stats", { method: "GET" });
    expect(res.status).toBe(404);
  });

  it("counts only public tickets for non-members", async () => {
    await createTicket(cookies, backlogStatusID, { title: "Public" });
    await createTicket(cookies, backlogStatusID, { title: "Private", visibility: "private" });

    const res = await app.request("/api/projects/STATS/stats");
    const body = await res.json();
    expect(body.stats.totalTickets).toBe(1);
    expect(body.stats.openTickets).toBe(1);
  });

  it("counts all tickets for members", async () => {
    await createTicket(cookies, backlogStatusID, { title: "Public" });
    await createTicket(cookies, backlogStatusID, { title: "Private", visibility: "private" });

    const res = await app.request("/api/projects/STATS/stats", { headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.stats.totalTickets).toBe(2);
  });
});
