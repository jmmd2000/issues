import { beforeEach, describe, expect, it } from "vitest";
import app from "../index";
import { db } from "../db";
import { statuses } from "../db/schema";
import { and, eq } from "drizzle-orm";
import { createAuthenticatedUser, createExtraUser, createProject, resetDatabase, updateProject } from "./helpers";

type Viewer = "anon" | "nonMember" | "member";

type Fixture = {
  memberCookies: string;
  nonMemberCookies: string;
  pubProjectID: string;
  pubPublicTicket: { id: string; number: number };
  pubPrivateTicket: { id: string; number: number };
  privProjectID: string;
  privTicket: { id: string; number: number };
};

let fixture: Fixture;

async function statusIDFor(projectID: string, slug = "backlog"): Promise<string> {
  const [row] = await db
    .select({ id: statuses.id })
    .from(statuses)
    .where(and(eq(statuses.projectID, projectID), eq(statuses.slug, slug)))
    .limit(1);
  return row.id;
}

async function createTicket(cookies: string, projectKey: string, title: string, visibility: "public" | "private" | undefined, statusID: string, description = "") {
  const res = await app.request(`/api/projects/${projectKey}/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({ title, description, statusID, visibility }),
  });
  const body = await res.json();
  return body.ticket as { id: string; number: number };
}

async function addComment(cookies: string, projectKey: string, num: number, body: string) {
  await app.request(`/api/projects/${projectKey}/tickets/${num}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({ body }),
  });
}

function viewerInit(viewer: Viewer): RequestInit {
  if (viewer === "anon") return {};
  const cookies = viewer === "member" ? fixture.memberCookies : fixture.nonMemberCookies;
  return { headers: { Cookie: cookies } };
}

beforeEach(async () => {
  await resetDatabase();

  const { cookies: memberCookies } = await createAuthenticatedUser("Owner", "owner@test.com");
  const { cookies: nonMemberCookies } = await createExtraUser("Outsider", "outsider@test.com");

  const pubProject = await createProject(memberCookies, { key: "PUB", visibility: "public" });
  const privProject = await createProject(memberCookies, { key: "PRIV", visibility: "private" });

  const pubStatusID = await statusIDFor(pubProject.id);
  const privStatusID = await statusIDFor(privProject.id);

  const pubPublicTicket = await createTicket(memberCookies, "PUB", "Public ticket text", "public", pubStatusID);
  const pubPrivateTicket = await createTicket(memberCookies, "PUB", "Private ticket text", "private", pubStatusID);
  const privTicket = await createTicket(memberCookies, "PRIV", "Private project ticket", undefined, privStatusID);

  // Seed at least one comment on each ticket so list endpoints have data
  await addComment(memberCookies, "PUB", pubPublicTicket.number, "Hello on public");
  await addComment(memberCookies, "PUB", pubPrivateTicket.number, "Hello on private");
  await addComment(memberCookies, "PRIV", privTicket.number, "Hello on priv");

  fixture = {
    memberCookies,
    nonMemberCookies,
    pubProjectID: pubProject.id,
    pubPublicTicket,
    pubPrivateTicket,
    privProjectID: privProject.id,
    privTicket,
  };
});

describe("access matrix: project detail GET /api/projects/:key", () => {
  it("anon sees public project, 404s on private", async () => {
    const pub = await app.request("/api/projects/PUB", viewerInit("anon"));
    expect(pub.status).toBe(200);
    const priv = await app.request("/api/projects/PRIV", viewerInit("anon"));
    expect(priv.status).toBe(404);
  });

  it("non-member sees public project, 404s on private", async () => {
    const pub = await app.request("/api/projects/PUB", viewerInit("nonMember"));
    expect(pub.status).toBe(200);
    const priv = await app.request("/api/projects/PRIV", viewerInit("nonMember"));
    expect(priv.status).toBe(404);
  });

  it("member sees both projects", async () => {
    const pub = await app.request("/api/projects/PUB", viewerInit("member"));
    expect(pub.status).toBe(200);
    const priv = await app.request("/api/projects/PRIV", viewerInit("member"));
    expect(priv.status).toBe(200);
  });
});

describe("access matrix: ticket list GET /api/projects/:key/tickets", () => {
  it("anon sees public tickets only on public project, 404 on private project", async () => {
    const pub = await app.request("/api/projects/PUB/tickets", viewerInit("anon"));
    expect(pub.status).toBe(200);
    const pubBody = await pub.json();
    const titles = pubBody.tickets.map((t: { title: string }) => t.title);
    expect(titles).toContain("Public ticket text");
    expect(titles).not.toContain("Private ticket text");

    const priv = await app.request("/api/projects/PRIV/tickets", viewerInit("anon"));
    expect(priv.status).toBe(404);
  });

  it("non-member sees public tickets only on public project, 404 on private project", async () => {
    const pub = await app.request("/api/projects/PUB/tickets", viewerInit("nonMember"));
    expect(pub.status).toBe(200);
    const titles = (await pub.json()).tickets.map((t: { title: string }) => t.title);
    expect(titles).toContain("Public ticket text");
    expect(titles).not.toContain("Private ticket text");

    const priv = await app.request("/api/projects/PRIV/tickets", viewerInit("nonMember"));
    expect(priv.status).toBe(404);
  });

  it("member sees every ticket on owned projects", async () => {
    const pub = await app.request("/api/projects/PUB/tickets", viewerInit("member"));
    const titles = (await pub.json()).tickets.map((t: { title: string }) => t.title);
    expect(titles).toEqual(expect.arrayContaining(["Public ticket text", "Private ticket text"]));
  });
});

describe("access matrix: ticket detail GET /api/projects/:key/tickets/:num", () => {
  it("anon opens public ticket, 404s on private ticket and private project", async () => {
    const pub = await app.request(`/api/projects/PUB/tickets/${fixture.pubPublicTicket.number}`, viewerInit("anon"));
    expect(pub.status).toBe(200);

    const privTicketOnPubProject = await app.request(`/api/projects/PUB/tickets/${fixture.pubPrivateTicket.number}`, viewerInit("anon"));
    expect(privTicketOnPubProject.status).toBe(404);

    const ticketOnPrivProject = await app.request(`/api/projects/PRIV/tickets/${fixture.privTicket.number}`, viewerInit("anon"));
    expect(ticketOnPrivProject.status).toBe(404);
  });

  it("non-member opens public ticket only", async () => {
    const pub = await app.request(`/api/projects/PUB/tickets/${fixture.pubPublicTicket.number}`, viewerInit("nonMember"));
    expect(pub.status).toBe(200);
    const priv = await app.request(`/api/projects/PUB/tickets/${fixture.pubPrivateTicket.number}`, viewerInit("nonMember"));
    expect(priv.status).toBe(404);
  });

  it("member opens every ticket on owned project", async () => {
    const pub = await app.request(`/api/projects/PUB/tickets/${fixture.pubPublicTicket.number}`, viewerInit("member"));
    expect(pub.status).toBe(200);
    const priv = await app.request(`/api/projects/PUB/tickets/${fixture.pubPrivateTicket.number}`, viewerInit("member"));
    expect(priv.status).toBe(200);
  });
});

describe("access matrix: private parents and sub-tickets of public tickets", () => {
  const visitors: Viewer[] = ["anon", "nonMember"];

  async function setParent(child: { number: number }, parent: { id: string } | null) {
    const res = await app.request(`/api/projects/PUB/tickets/${child.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: fixture.memberCookies },
      body: JSON.stringify({ parentTicketID: parent?.id ?? null }),
    });
    if (res.status !== 200) throw new Error(`Setting the parent answered ${res.status}`);
  }

  async function getPublicTicket(viewer: Viewer) {
    const res = await app.request(`/api/projects/PUB/tickets/${fixture.pubPublicTicket.number}`, viewerInit(viewer));
    const { ticket } = await res.json();
    return ticket;
  }

  async function readFeeds(viewer: Viewer) {
    const paths = [`/api/projects/PUB/tickets/${fixture.pubPublicTicket.number}/activity`, "/api/projects/PUB/activity", "/api/feed"];
    return await Promise.all(paths.map(async path => (await app.request(path, viewerInit(viewer))).text()));
  }

  it.each(visitors)("%s does not see a private sub-ticket", async viewer => {
    const publicChild = await createTicket(fixture.memberCookies, "PUB", "Public child", "public", await statusIDFor(fixture.pubProjectID));
    await setParent(fixture.pubPrivateTicket, fixture.pubPublicTicket);
    await setParent(publicChild, fixture.pubPublicTicket);

    const ticket = await getPublicTicket(viewer);
    expect(ticket.children.map((child: { number: number }) => child.number)).toEqual([publicChild.number]);
  });

  it.each(visitors)("%s does not see a private parent", async viewer => {
    await setParent(fixture.pubPublicTicket, fixture.pubPrivateTicket);

    const ticket = await getPublicTicket(viewer);
    expect(ticket.parent).toBeNull();
    expect(ticket.parentTicketID).toBeNull();
  });

  it.each(visitors)("%s does not see a private parent's title in activity, after it is set or removed", async viewer => {
    await setParent(fixture.pubPublicTicket, fixture.pubPrivateTicket);
    await setParent(fixture.pubPublicTicket, null);

    for (const feed of await readFeeds(viewer)) expect(feed).not.toContain("Private ticket text");
  });

  it("anon sees a public parent and its activity", async () => {
    const publicParent = await createTicket(fixture.memberCookies, "PUB", "Public parent", "public", await statusIDFor(fixture.pubProjectID));
    await setParent(fixture.pubPublicTicket, publicParent);

    const ticket = await getPublicTicket("anon");
    expect(ticket.parent.number).toBe(publicParent.number);
    const [ticketFeed] = await readFeeds("anon");
    expect(ticketFeed).toContain('"fieldName":"parentID"');
  });

  it("member sees a private sub-ticket, a private parent and its activity", async () => {
    await setParent(fixture.pubPrivateTicket, fixture.pubPublicTicket);
    expect((await getPublicTicket("member")).children).toHaveLength(1);

    await setParent(fixture.pubPrivateTicket, null);
    await setParent(fixture.pubPublicTicket, fixture.pubPrivateTicket);
    expect((await getPublicTicket("member")).parent.number).toBe(fixture.pubPrivateTicket.number);
    for (const feed of await readFeeds("member")) expect(feed).toContain("Private ticket text");
  });
});

describe("access matrix: comments GET /api/projects/:key/tickets/:num/comments", () => {
  it("anon reads comments on public ticket, 404 on private ticket", async () => {
    const ok = await app.request(`/api/projects/PUB/tickets/${fixture.pubPublicTicket.number}/comments`, viewerInit("anon"));
    expect(ok.status).toBe(200);
    expect((await ok.json()).comments).toHaveLength(1);

    const denied = await app.request(`/api/projects/PUB/tickets/${fixture.pubPrivateTicket.number}/comments`, viewerInit("anon"));
    expect(denied.status).toBe(404);
  });

  it("non-member reads comments on public ticket, 404 on private ticket", async () => {
    const ok = await app.request(`/api/projects/PUB/tickets/${fixture.pubPublicTicket.number}/comments`, viewerInit("nonMember"));
    expect(ok.status).toBe(200);
    const denied = await app.request(`/api/projects/PUB/tickets/${fixture.pubPrivateTicket.number}/comments`, viewerInit("nonMember"));
    expect(denied.status).toBe(404);
  });

  it("member reads comments on every owned ticket", async () => {
    const priv = await app.request(`/api/projects/PUB/tickets/${fixture.pubPrivateTicket.number}/comments`, viewerInit("member"));
    expect(priv.status).toBe(200);
    expect((await priv.json()).comments).toHaveLength(1);
  });
});

describe("access matrix: activity GET /api/projects/:key/activity", () => {
  it("anon sees activity for public tickets only", async () => {
    const res = await app.request("/api/projects/PUB/activity", viewerInit("anon"));
    expect(res.status).toBe(200);
    const ticketIDs = new Set((await res.json()).activity.map((row: { ticketID: string }) => row.ticketID));
    expect(ticketIDs.has(fixture.pubPublicTicket.id)).toBe(true);
    expect(ticketIDs.has(fixture.pubPrivateTicket.id)).toBe(false);
  });

  it("non-member sees activity for public tickets only", async () => {
    const res = await app.request("/api/projects/PUB/activity", viewerInit("nonMember"));
    const ticketIDs = new Set((await res.json()).activity.map((row: { ticketID: string }) => row.ticketID));
    expect(ticketIDs.has(fixture.pubPublicTicket.id)).toBe(true);
    expect(ticketIDs.has(fixture.pubPrivateTicket.id)).toBe(false);
  });

  it("member sees activity for every owned ticket", async () => {
    const res = await app.request("/api/projects/PUB/activity", viewerInit("member"));
    const ticketIDs = new Set((await res.json()).activity.map((row: { ticketID: string }) => row.ticketID));
    expect(ticketIDs.has(fixture.pubPrivateTicket.id)).toBe(true);
  });
});

describe("access matrix: search GET /api/search", () => {
  it("anon search excludes private tickets and private projects", async () => {
    const res = await app.request("/api/search?q=ticket", viewerInit("anon"));
    expect(res.status).toBe(200);
    const titles = (await res.json()).tickets.map((t: { title: string }) => t.title);
    expect(titles).toContain("Public ticket text");
    expect(titles).not.toContain("Private ticket text");
    expect(titles).not.toContain("Private project ticket");
  });

  it("non-member search excludes private tickets and private projects", async () => {
    const res = await app.request("/api/search?q=ticket", viewerInit("nonMember"));
    const titles = (await res.json()).tickets.map((t: { title: string }) => t.title);
    expect(titles).toContain("Public ticket text");
    expect(titles).not.toContain("Private ticket text");
    expect(titles).not.toContain("Private project ticket");
  });

  it("member search includes private tickets on owned projects", async () => {
    const res = await app.request("/api/search?q=ticket", viewerInit("member"));
    const titles = (await res.json()).tickets.map((t: { title: string }) => t.title);
    expect(titles).toEqual(expect.arrayContaining(["Public ticket text", "Private ticket text", "Private project ticket"]));
  });
});

describe("access matrix: private project listed on the home page", () => {
  type FeedEvent = {
    action: string;
    fieldName: string | null;
    oldValue: unknown;
    newValue: { name?: string } | null;
    ticket: { number: number; title: string };
    project: { key: string; isLocked: boolean };
  };

  let secretTicket: { id: string; number: number };

  async function getFeedEvents(viewer: Viewer): Promise<{ events: FeedEvent[]; text: string }> {
    const res = await app.request("/api/feed?limit=50", viewerInit(viewer));
    const text = await res.text();
    return { events: JSON.parse(text).events, text };
  }

  beforeEach(async () => {
    await updateProject(fixture.memberCookies, "PRIV", { name: "Priv", visibility: "private", showOnHomePage: true });
    const backlogID = await statusIDFor(fixture.privProjectID);
    const inProgressID = await statusIDFor(fixture.privProjectID, "in-progress");

    secretTicket = await createTicket(fixture.memberCookies, "PRIV", "Secret title", undefined, backlogID, "Secret description");
    await addComment(fixture.memberCookies, "PRIV", secretTicket.number, "Secret comment");
    await app.request(`/api/projects/PRIV/tickets/${secretTicket.number}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: fixture.memberCookies },
      body: JSON.stringify({ title: "Secret renamed", description: "Secret edited", statusID: inProgressID }),
    });
  });

  it.each(["anon", "nonMember"] as const)("%s still cannot open the project or read any ticket", async viewer => {
    const paths = [
      "/api/projects/PRIV",
      "/api/projects/PRIV/tickets",
      `/api/projects/PRIV/tickets/${secretTicket.number}`,
      `/api/projects/PRIV/tickets/${secretTicket.number}/comments`,
      `/api/projects/PRIV/tickets/${secretTicket.number}/activity`,
      "/api/projects/PRIV/activity",
      "/api/projects/PRIV/stats",
    ];
    for (const path of paths) {
      const res = await app.request(path, viewerInit(viewer));
      expect(res.status, path).toBe(404);
    }

    const search = await app.request("/api/search?q=Secret", viewerInit(viewer));
    expect((await search.json()).tickets).toEqual([]);
  });

  it.each(["anon", "nonMember"] as const)("%s sees the listed project in the feed without any ticket text", async viewer => {
    const { events, text } = await getFeedEvents(viewer);

    const listedEvents = events.filter(event => event.project.key === "PRIV");
    expect(listedEvents.length).toBeGreaterThan(0);
    for (const event of listedEvents) {
      expect(event.project.isLocked).toBe(true);
      expect(event.ticket.title).toBe("");
    }
    expect(text).not.toContain("Secret");
    expect(text).not.toContain("Private project ticket");
    expect(text).not.toContain("Hello on priv");
  });

  it("keeps status changes in the redacted feed", async () => {
    const { events } = await getFeedEvents("anon");

    const statusChange = events.find(event => event.project.key === "PRIV" && event.fieldName === "statusID");
    expect(statusChange?.newValue?.name).toBe("In Progress");
    expect(statusChange?.ticket.number).toBe(secretTicket.number);
  });

  it("shows members the full events of the listed project", async () => {
    const { events } = await getFeedEvents("member");

    const listedEvents = events.filter(event => event.project.key === "PRIV");
    expect(listedEvents.every(event => !event.project.isLocked)).toBe(true);
    expect(listedEvents.some(event => event.ticket.title === "Secret renamed")).toBe(true);
  });

  it("leaves the project out of the feed when show on home page is off", async () => {
    await updateProject(fixture.memberCookies, "PRIV", { name: "Priv", visibility: "private", showOnHomePage: false });

    const { events } = await getFeedEvents("anon");

    expect(events.some(event => event.project.key === "PRIV")).toBe(false);
  });

  it("does not expose private tickets of a public project that has show on home page on", async () => {
    await updateProject(fixture.memberCookies, "PUB", { name: "Pub", visibility: "public", showOnHomePage: true });

    const { events, text } = await getFeedEvents("anon");

    const publicEvents = events.filter(event => event.project.key === "PUB");
    expect(publicEvents.length).toBeGreaterThan(0);
    expect(publicEvents.every(event => !event.project.isLocked)).toBe(true);
    expect(text).toContain("Public ticket text");
    expect(text).not.toContain("Private ticket text");
  });
});
