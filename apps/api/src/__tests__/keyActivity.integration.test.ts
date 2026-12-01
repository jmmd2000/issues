import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import app from "../index";
import { db } from "../db";
import { statuses, ticketActivity } from "../db/schema";
import { callToolForJSON, createAuthenticatedUser, createKeyForUser, createProject, resetDatabase } from "./helpers";

let cookies: string;
let userID: string;
let projectID: string;
let keyID: string;
let keyHeaders: Record<string, string>;

async function setup() {
  await resetDatabase();
  const auth = await createAuthenticatedUser();
  cookies = auth.cookies;
  userID = auth.user.id;
  const project = await createProject(cookies);
  projectID = project.id;
  const { key, record } = await createKeyForUser(userID, { name: "Laptop assistant" });
  keyID = record.id;
  keyHeaders = { Authorization: `Bearer ${key}` };
}

async function createTicketFromWeb(title: string) {
  const [status] = await db
    .select({ id: statuses.id })
    .from(statuses)
    .where(and(eq(statuses.projectID, projectID), eq(statuses.slug, "backlog")))
    .limit(1);
  const res = await app.request("/api/projects/TEST/tickets", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({ title, statusID: status.id }),
  });
  expect(res.status).toBe(201);
}

async function activityRows() {
  return await db.select({ action: ticketActivity.action, keyID: ticketActivity.keyID }).from(ticketActivity).where(eq(ticketActivity.projectID, projectID));
}

async function projectActivity(query = "") {
  const res = await app.request(`/api/projects/TEST/activity${query}`, { headers: { Cookie: cookies } });
  expect(res.status).toBe(200);
  const body = await res.json();
  return body.activity as Array<{ action: string; key: { name: string } | null }>;
}

describe("writes made through a key", () => {
  beforeEach(setup);

  it("records the key on ticket changes, comments, links, trash and clones", async () => {
    await callToolForJSON("create_ticket", { project: "TEST", title: "First" }, keyHeaders);
    await callToolForJSON("create_ticket", { project: "TEST", title: "Second" }, keyHeaders);
    await callToolForJSON("update_ticket", { ref: "TEST-1", title: "First, renamed", addLabels: ["Bug"] }, keyHeaders);
    const { commentID } = await callToolForJSON("add_comment", { ref: "TEST-1", body: "Looks good" }, keyHeaders);
    await callToolForJSON("update_comment", { id: commentID, body: "Looks fine" }, keyHeaders);
    await callToolForJSON("delete_comment", { id: commentID }, keyHeaders);
    await callToolForJSON("add_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, keyHeaders);
    await callToolForJSON("remove_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, keyHeaders);
    await callToolForJSON("clone_ticket", { ref: "TEST-1", title: "Copy" }, keyHeaders);
    await callToolForJSON("trash_ticket", { ref: "TEST-2" }, keyHeaders);
    await callToolForJSON("restore_ticket", { ref: "TEST-2" }, keyHeaders);

    const rows = await activityRows();
    const actions = new Set(rows.map(row => row.action));
    for (const action of ["created", "updated", "label_added", "comment_added", "comment_edited", "comment_deleted", "link_added", "link_removed", "cloned_from", "deleted", "restored"]) {
      expect(actions).toContain(action);
    }
    expect(rows.filter(row => row.keyID !== keyID)).toEqual([]);
  });

  it("records no key on writes from the web app", async () => {
    await createTicketFromWeb("From the web");

    const rows = await activityRows();
    expect(rows).toEqual([{ action: "created", keyID: null }]);
  });

  it("shows the key's name beside the user in history", async () => {
    await callToolForJSON("create_ticket", { project: "TEST", title: "From a key" }, keyHeaders);
    await createTicketFromWeb("From the web");

    const activity = await projectActivity();
    const keyNames = activity.map(row => row.key?.name ?? null).sort();
    expect(keyNames).toEqual(["Laptop assistant", null]);
  });

  it("filters project activity to writes by keys", async () => {
    await callToolForJSON("create_ticket", { project: "TEST", title: "From a key" }, keyHeaders);
    await createTicketFromWeb("From the web");

    const activity = await projectActivity("?source=keys");
    expect(activity).toHaveLength(1);
    expect(activity[0].key).toEqual({ name: "Laptop assistant" });
  });

  it("keeps the key's name on its writes after the key is revoked", async () => {
    await callToolForJSON("create_ticket", { project: "TEST", title: "From a key" }, keyHeaders);
    const revoke = await app.request(`/api/keys/${keyID}`, { method: "DELETE", headers: { Cookie: cookies } });
    expect(revoke.status).toBe(204);

    const activity = await projectActivity();
    expect(activity[0].key).toEqual({ name: "Laptop assistant" });
  });

  it("names the key in mcp activity", async () => {
    await callToolForJSON("create_ticket", { project: "TEST", title: "From a key" }, keyHeaders);

    const body = await callToolForJSON("get_activity", { project: "TEST" }, keyHeaders);
    expect(body.activity[0]).toMatchObject({ by: "Test User", via: "Laptop assistant" });
  });
});
