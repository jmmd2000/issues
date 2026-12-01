import { describe, it, expect, beforeEach } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import app from "../index";
import { db } from "../db";
import { comments, ticketActivity, ticketLinks, tickets } from "../db/schema";
import { callTool, callToolForJSON, createAuthenticatedUser, createKeyForUser, createProject, resetDatabase } from "./helpers";

let cookies: string;
let keyHeaders: Record<string, string>;
let keyID: string;
let userID: string;

async function waitAMoment() {
  await new Promise(resolve => setTimeout(resolve, 5));
}

async function undoRequest(path: "/api/keys/undo" | "/api/keys/undo/preview", body: Record<string, unknown>) {
  const res = await app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  return await res.json();
}

async function ticketDetail(ref: string) {
  return await callTool("get_ticket", { ref }, keyHeaders);
}

beforeEach(async () => {
  await resetDatabase();
  const auth = await createAuthenticatedUser();
  cookies = auth.cookies;
  userID = auth.user.id;
  await createProject(cookies);
  const { key, record } = await createKeyForUser(userID, { name: "Assistant" });
  keyID = record.id;
  keyHeaders = { Authorization: `Bearer ${key}` };
});

describe("undo writes by keys", () => {
  it("lists what will change without changing anything", async () => {
    const since = new Date().toISOString();
    await waitAMoment();
    await callToolForJSON("create_ticket", { project: "TEST", title: "Made by the key" }, keyHeaders);

    const preview = await undoRequest("/api/keys/undo/preview", { since });
    expect(preview.changes).toHaveLength(1);
    expect(preview.changes[0]).toContain("TEST-1");

    const detail = await ticketDetail("TEST-1");
    expect(detail.isError).toBe(false);
  });

  it("undoes created tickets, field and label changes, comments and links", async () => {
    await callToolForJSON("create_ticket", { project: "TEST", title: "Before" }, keyHeaders);
    await callToolForJSON("create_ticket", { project: "TEST", title: "Other" }, keyHeaders);
    await waitAMoment();
    const since = new Date().toISOString();
    await waitAMoment();

    await callToolForJSON("update_ticket", { ref: "TEST-1", title: "Changed by the key", statusSlug: "in-progress", addLabels: ["Bug"] }, keyHeaders);
    await callToolForJSON("add_comment", { ref: "TEST-1", body: "A comment from the key" }, keyHeaders);
    await callToolForJSON("add_link", { ref: "TEST-1", target: "TEST-2", linkType: "blocks" }, keyHeaders);
    await callToolForJSON("create_ticket", { project: "TEST", title: "New from the key" }, keyHeaders);

    const result = await undoRequest("/api/keys/undo", { since });
    expect(result.skipped).toEqual([]);

    const detail = await ticketDetail("TEST-1");
    expect(detail.text).toContain("# TEST-1  Before");
    expect(detail.text).toContain("Status: Backlog");
    expect(detail.text).toContain("Labels: (none)");

    const liveComments = await db.select().from(comments).where(isNull(comments.deletedAt));
    expect(liveComments).toEqual([]);
    const links = await db.select().from(ticketLinks);
    expect(links).toEqual([]);
    const [created] = await db.select({ deletedAt: tickets.deletedAt }).from(tickets).where(eq(tickets.number, 3));
    expect(created.deletedAt).toBeInstanceOf(Date);
  });

  it("records the undo as the user's own change", async () => {
    await callToolForJSON("create_ticket", { project: "TEST", title: "Before" }, keyHeaders);
    await waitAMoment();
    const since = new Date().toISOString();
    await waitAMoment();
    await callToolForJSON("update_ticket", { ref: "TEST-1", title: "After" }, keyHeaders);

    await undoRequest("/api/keys/undo", { since });

    const titleRows = await db
      .select({ keyID: ticketActivity.keyID, userID: ticketActivity.userID, newValue: ticketActivity.newValue })
      .from(ticketActivity)
      .where(and(eq(ticketActivity.action, "updated"), eq(ticketActivity.fieldName, "title")));
    const undoRow = titleRows.find(row => row.newValue?.value === "Before");
    expect(undoRow).toEqual({ keyID: null, userID, newValue: { value: "Before" } });
  });

  it("leaves a field alone when the user changed it after the key, and shows it as skipped", async () => {
    await callToolForJSON("create_ticket", { project: "TEST", title: "Before" }, keyHeaders);
    await waitAMoment();
    const since = new Date().toISOString();
    await waitAMoment();
    await callToolForJSON("update_ticket", { ref: "TEST-1", title: "From the key" }, keyHeaders);
    await waitAMoment();
    const patch = await app.request("/api/projects/TEST/tickets/1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ title: "From the user" }),
    });
    expect(patch.status).toBe(200);

    const preview = await undoRequest("/api/keys/undo/preview", { since });
    expect(preview.changes).toEqual([]);
    expect(preview.skipped).toHaveLength(1);

    const result = await undoRequest("/api/keys/undo", { since });
    expect(result.skipped).toHaveLength(1);
    const detail = await ticketDetail("TEST-1");
    expect(detail.text).toContain("# TEST-1  From the user");
  });

  it("leaves writes from before the chosen time alone", async () => {
    await callToolForJSON("create_ticket", { project: "TEST", title: "Earlier" }, keyHeaders);
    await waitAMoment();
    const since = new Date().toISOString();

    const result = await undoRequest("/api/keys/undo", { since });
    expect(result.done).toEqual([]);
    const detail = await ticketDetail("TEST-1");
    expect(detail.isError).toBe(false);
  });

  it("undoes only the chosen key's writes", async () => {
    const other = await createKeyForUser(userID, { name: "Other assistant" });
    const since = new Date().toISOString();
    await waitAMoment();
    await callToolForJSON("create_ticket", { project: "TEST", title: "From the chosen key" }, keyHeaders);
    await callToolForJSON("create_ticket", { project: "TEST", title: "From the other key" }, { Authorization: `Bearer ${other.key}` });

    const result = await undoRequest("/api/keys/undo", { since, keyID });
    expect(result.done).toHaveLength(1);
    expect((await ticketDetail("TEST-1")).isError).toBe(true);
    expect((await ticketDetail("TEST-2")).isError).toBe(false);
  });

  it("refuses a key that belongs to someone else", async () => {
    const res = await app.request("/api/keys/undo/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ since: new Date().toISOString(), keyID: "00000000-0000-4000-8000-000000000000" }),
    });
    expect(res.status).toBe(404);
  });
});
