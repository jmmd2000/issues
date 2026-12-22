import { describe, it, expect, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import app from "../index";
import { db } from "../db";
import { apiKeys, sessions } from "../db/schema";
import { resetToolRateLimit } from "../mcp/rateLimit";
import { callTool, callToolForJSON, createAuthenticatedUser, createExtraUser, createKeyForUser, createProject, createTicketInProject, resetDatabase } from "./helpers";

const RAW_KEY_PATTERN = /^issues_[a-f0-9]{64}$/;
const UNKNOWN_KEY = `issues_${"0".repeat(64)}`;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

// One minimal valid argument set per write tool. Refs like TEST-1 are fine because a read key is
// refused before any lookup runs.
const writeToolArgs: Record<string, Record<string, unknown>> = {
  add_link: { ref: "TEST-1", target: "TEST-2", linkType: "blocks" },
  remove_link: { ref: "TEST-1", target: "TEST-2", linkType: "blocks" },
  create_ticket: { project: "TEST", title: "x" },
  update_ticket: { ref: "TEST-1", title: "x" },
  trash_ticket: { ref: "TEST-1" },
  restore_ticket: { ref: "TEST-1" },
  clone_ticket: { ref: "TEST-1", title: "x" },
  add_attachment: { ref: "TEST-1", filename: "x.txt" },
  add_comment: { ref: "TEST-1", body: "x" },
  update_comment: { id: NIL_UUID, body: "x" },
  delete_comment: { id: NIL_UUID },
  create_project: { key: "NEW", name: "x", description: "", visibility: "private" },
};

function bearer(key: string) {
  return { Authorization: `Bearer ${key}` };
}

function mcpRequest(headers: Record<string, string>, body: unknown) {
  return app.request("/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
  });
}

function listProjectsRequest(headers: Record<string, string>) {
  return mcpRequest(headers, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_projects", arguments: {} } });
}

async function listTools(headers: Record<string, string>) {
  const res = await mcpRequest(headers, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(res.status).toBe(200);
  const body = await res.json();
  return body.result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[];
}

describe("POST /api/keys", () => {
  let cookies: string;

  beforeEach(async () => {
    await resetDatabase();
    ({ cookies } = await createAuthenticatedUser());
  });

  it("creates a key and returns the raw key once with its record", async () => {
    const res = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ name: "CLI" }),
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.key).toMatch(RAW_KEY_PATTERN);
    expect(body.apiKey).toMatchObject({ name: "CLI", lastUsedAt: null });
    expect(body.apiKey).not.toHaveProperty("keyHash");
    expect(body.apiKey).not.toHaveProperty("userID");
  });

  it("defaults access to read when omitted", async () => {
    const res = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ name: "CLI" }),
    });

    const body = await res.json();
    expect(body.apiKey.access).toBe("read");
  });

  it("creates an edit key when access is edit", async () => {
    const res = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ name: "CLI", access: "edit" }),
    });

    const body = await res.json();
    expect(body.apiKey.access).toBe("edit");
  });

  it("stores only the SHA-256 hash, never the raw key", async () => {
    const res = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ name: "CLI" }),
    });
    const { key } = await res.json();

    const rows = await db.select().from(apiKeys);
    expect(rows).toHaveLength(1);
    expect(rows[0].keyHash).toBe(createHash("sha256").update(key).digest("hex"));
    expect(rows[0].keyHash).not.toBe(key);
  });

  it("returns 400 for empty name", async () => {
    const res = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ name: "   " }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 400 for name longer than 80 chars", async () => {
    const res = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ name: "a".repeat(81) }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 400 for an unknown access value", async () => {
    const res = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies },
      body: JSON.stringify({ name: "CLI", access: "admin" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 401 without authentication", async () => {
    const res = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "CLI" }),
    });
    expect(res.status).toBe(401);
  });

  it("returns 401 when a key is sent instead of a session", async () => {
    const other = await createExtraUser("Keyed", "keyed@test.com");
    const { key } = await createKeyForUser(other.user.id);

    const res = await app.request("/api/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...bearer(key) },
      body: JSON.stringify({ name: "Another" }),
    });

    expect(res.status).toBe(401);
    expect(await db.select().from(apiKeys)).toHaveLength(1);
  });
});

describe("GET /api/keys", () => {
  let cookies: string;
  let userID: string;

  beforeEach(async () => {
    await resetDatabase();
    const auth = await createAuthenticatedUser();
    cookies = auth.cookies;
    userID = auth.user.id;
  });

  it("lists the user's keys newest first", async () => {
    await createKeyForUser(userID, { name: "First" });
    await new Promise(resolve => setTimeout(resolve, 5));
    await createKeyForUser(userID, { name: "Second" });

    const res = await app.request("/api/keys", { method: "GET", headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.apiKeys.map((key: { name: string }) => key.name)).toEqual(["Second", "First"]);
  });

  it("never includes keyHash or userID in listed keys", async () => {
    await createKeyForUser(userID);
    const res = await app.request("/api/keys", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.apiKeys[0]).not.toHaveProperty("keyHash");
    expect(body.apiKeys[0]).not.toHaveProperty("userID");
  });

  it("excludes keys owned by other users", async () => {
    await createKeyForUser(userID, { name: "Mine" });
    const other = await createExtraUser("Other", "other@test.com");
    await createKeyForUser(other.user.id, { name: "Theirs" });

    const res = await app.request("/api/keys", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.apiKeys).toHaveLength(1);
    expect(body.apiKeys[0].name).toBe("Mine");
  });

  it("excludes revoked keys", async () => {
    const { record } = await createKeyForUser(userID, { name: "Revoked" });
    await createKeyForUser(userID, { name: "Active" });
    await app.request(`/api/keys/${record.id}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await app.request("/api/keys", { method: "GET", headers: { Cookie: cookies } });
    const body = await res.json();
    expect(body.apiKeys.map((key: { name: string }) => key.name)).toEqual(["Active"]);
  });

  it("returns 401 without authentication", async () => {
    const res = await app.request("/api/keys", { method: "GET" });
    expect(res.status).toBe(401);
  });
});

describe("DELETE /api/keys/:id", () => {
  let cookies: string;
  let userID: string;

  beforeEach(async () => {
    await resetDatabase();
    const auth = await createAuthenticatedUser();
    cookies = auth.cookies;
    userID = auth.user.id;
  });

  it("revokes the key and keeps its row", async () => {
    const { record } = await createKeyForUser(userID);
    const res = await app.request(`/api/keys/${record.id}`, { method: "DELETE", headers: { Cookie: cookies } });

    expect(res.status).toBe(204);
    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, record.id));
    expect(row.revokedAt).not.toBeNull();
  });

  it("returns 404 when the key id does not exist", async () => {
    const res = await app.request(`/api/keys/${NIL_UUID}`, { method: "DELETE", headers: { Cookie: cookies } });
    expect(res.status).toBe(404);
  });

  it("returns 404 when the key belongs to another user", async () => {
    const other = await createExtraUser("Other", "other@test.com");
    const { record } = await createKeyForUser(other.user.id);

    const res = await app.request(`/api/keys/${record.id}`, { method: "DELETE", headers: { Cookie: cookies } });
    expect(res.status).toBe(404);
  });

  it("returns 404 when the key is already revoked", async () => {
    const { record } = await createKeyForUser(userID);
    await app.request(`/api/keys/${record.id}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await app.request(`/api/keys/${record.id}`, { method: "DELETE", headers: { Cookie: cookies } });
    expect(res.status).toBe(404);
  });

  it("returns 400 when the id is not a UUID", async () => {
    const res = await app.request("/api/keys/not-a-uuid", { method: "DELETE", headers: { Cookie: cookies } });
    expect(res.status).toBe(400);
  });

  it("returns 401 without authentication", async () => {
    const { record } = await createKeyForUser(userID);
    const res = await app.request(`/api/keys/${record.id}`, { method: "DELETE" });
    expect(res.status).toBe(401);
  });
});

describe("where keys work", () => {
  let cookies: string;
  let userID: string;

  beforeEach(async () => {
    await resetDatabase();
    const auth = await createAuthenticatedUser();
    cookies = auth.cookies;
    userID = auth.user.id;
  });

  it("refuses a valid key on a route that needs a session", async () => {
    const { key } = await createKeyForUser(userID);

    const res = await app.request("/api/keys", { method: "GET", headers: bearer(key) });
    expect(res.status).toBe(401);
  });

  it("refuses a session cookie alone on /mcp", async () => {
    const res = await listProjectsRequest({ Cookie: cookies });
    expect(res.status).toBe(401);
  });

  it("accepts a valid key on /mcp", async () => {
    await createProject(cookies);
    const { key } = await createKeyForUser(userID);

    const body = await callToolForJSON("list_projects", {}, bearer(key));
    expect(body.projects).toEqual([{ key: "TEST", name: "Test Project" }]);
  });

  it("refuses a malformed key on /mcp", async () => {
    const res = await listProjectsRequest(bearer("issues_too-short"));
    expect(res.status).toBe(401);
  });

  it("refuses an unknown key on /mcp", async () => {
    const res = await listProjectsRequest(bearer(UNKNOWN_KEY));
    expect(res.status).toBe(401);
  });

  it("refuses a revoked key on /mcp", async () => {
    const { key, record } = await createKeyForUser(userID);
    await app.request(`/api/keys/${record.id}`, { method: "DELETE", headers: { Cookie: cookies } });

    const res = await listProjectsRequest(bearer(key));
    expect(res.status).toBe(401);
  });

  it("refuses a valid key on a route that writes", async () => {
    await createProject(cookies);
    const { key } = await createKeyForUser(userID);

    const res = await app.request("/api/projects/TEST/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...bearer(key) },
      body: JSON.stringify({ title: "From a key" }),
    });
    expect(res.status).toBe(401);
  });

  it("refuses a valid key on a read route that is open to anonymous visitors", async () => {
    await createProject(cookies, { visibility: "public" });
    const { key } = await createKeyForUser(userID);

    const res = await app.request("/api/projects/TEST/tickets/board", { headers: bearer(key) });
    expect(res.status).toBe(401);
  });

  it("updates lastUsedAt on a successful /mcp call", async () => {
    const { key, record } = await createKeyForUser(userID);
    expect(record.lastUsedAt).toBeNull();

    await callToolForJSON("list_projects", {}, bearer(key));

    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, record.id));
    expect(row.lastUsedAt).not.toBeNull();
  });
});

describe("key reads over the API", () => {
  const readRoutes = ["/api/projects/with-counts", "/api/projects/TEST/statuses", "/api/projects/TEST/tickets"];
  let cookies: string;
  let userID: string;

  beforeEach(async () => {
    await resetDatabase();
    const auth = await createAuthenticatedUser();
    cookies = auth.cookies;
    userID = auth.user.id;
    await createProject(cookies, { visibility: "public" });
    await createTicketInProject(cookies, "TEST", "Private ticket", "private");
  });

  it.each(["read", "edit"] as const)("lets a %s key read the project list, statuses and ticket list as its owner", async access => {
    const { key } = await createKeyForUser(userID, { access });

    const projectsRes = await app.request("/api/projects/with-counts", { headers: bearer(key) });
    expect(projectsRes.status).toBe(200);
    const projectsBody = await projectsRes.json();
    expect(projectsBody.projects).toMatchObject([{ key: "TEST", openCount: 1 }]);

    const statusesRes = await app.request("/api/projects/TEST/statuses", { headers: bearer(key) });
    expect(statusesRes.status).toBe(200);
    const statusesBody = await statusesRes.json();
    expect(statusesBody.statuses.length).toBeGreaterThan(0);

    const ticketsRes = await app.request("/api/projects/TEST/tickets", { headers: bearer(key) });
    expect(ticketsRes.status).toBe(200);
    const ticketsBody = await ticketsRes.json();
    expect(ticketsBody.tickets.map((ticket: { title: string }) => ticket.title)).toEqual(["Private ticket"]);
  });

  it.each([
    ["a malformed key", "Bearer issues_too-short"],
    ["an unknown key", `Bearer ${UNKNOWN_KEY}`],
    ["an empty bearer", "Bearer "],
    ["a header that is not a bearer", "Basic dXNlcjpwYXNz"],
  ])("refuses %s on every read route instead of treating it as anonymous", async (_label, authorization) => {
    for (const route of readRoutes) {
      const res = await app.request(route, { headers: { Authorization: authorization } });
      expect(res.status, route).toBe(401);
    }
  });

  it("refuses a revoked key on every read route", async () => {
    const { key, record } = await createKeyForUser(userID);
    await app.request(`/api/keys/${record.id}`, { method: "DELETE", headers: { Cookie: cookies } });

    for (const route of readRoutes) {
      const res = await app.request(route, { headers: bearer(key) });
      expect(res.status, route).toBe(401);
    }
  });

  it("refuses an expired session even when a valid key comes with it", async () => {
    const { key } = await createKeyForUser(userID);
    await db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.userID, userID));

    for (const route of readRoutes) {
      const res = await app.request(route, { headers: { Cookie: cookies, ...bearer(key) } });
      expect(res.status, route).toBe(401);
    }
  });
});

describe("MCP read keys", () => {
  let readHeaders: Record<string, string>;

  beforeEach(async () => {
    await resetDatabase();
    const { cookies, user } = await createAuthenticatedUser();
    await createProject(cookies);
    const { key } = await createKeyForUser(user.id, { access: "read" });
    readHeaders = bearer(key);
  });

  it("refuses every write tool for a read key", async () => {
    const writeToolNames = (await listTools(readHeaders)).filter(tool => tool.annotations?.readOnlyHint !== true).map(tool => tool.name);

    expect(writeToolNames.length).toBeGreaterThan(0);
    expect(writeToolNames.filter(name => !(name in writeToolArgs))).toEqual([]);
    for (const name of writeToolNames) {
      const result = await callTool(name, writeToolArgs[name], readHeaders);
      expect(result.isError, name).toBe(true);
      expect(result.text, name).toMatch(/can only read/);
    }
  });

  it("lets a read key call a read tool", async () => {
    const body = await callToolForJSON("list_projects", {}, readHeaders);
    expect(body.projects).toEqual([{ key: "TEST", name: "Test Project" }]);
  });
});

describe("MCP key rate limit", () => {
  let headers: Record<string, string>;

  beforeEach(async () => {
    resetToolRateLimit();
    await resetDatabase();
    const { cookies, user } = await createAuthenticatedUser();
    await createProject(cookies);
    const { key } = await createKeyForUser(user.id);
    headers = bearer(key);
  });

  it("rate limits a key", async () => {
    for (let call = 1; call <= 120; call++) {
      const result = await callTool("list_projects", {}, headers);
      expect(result.isError, `call ${call}`).toBe(false);
    }

    const overLimit = await callTool("list_projects", {}, headers);
    expect(overLimit.isError).toBe(true);
    expect(overLimit.text).toMatch(/too many calls/i);
  });
});
