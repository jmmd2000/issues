import { describe, it, expect, beforeEach } from "vitest";
import app from "../index";
import { callTool, callToolForJSON, createAuthenticatedUser, createKeyForUser, createProject, resetDatabase, updateProject } from "./helpers";

let cookies: string;
let keyHeaders: Record<string, string>;

beforeEach(async () => {
  await resetDatabase();
  const auth = await createAuthenticatedUser();
  cookies = auth.cookies;
  const { key } = await createKeyForUser(auth.user.id);
  keyHeaders = { Authorization: `Bearer ${key}` };

  await createProject(cookies, { key: "SEEN", name: "Seen", visibility: "public" });
  await createProject(cookies, { key: "HIDE", name: "Hidden", visibility: "public" });
  await callToolForJSON("create_ticket", { project: "SEEN", title: "Visible shared word" }, keyHeaders);
  await callToolForJSON("create_ticket", { project: "HIDE", title: "Hidden shared word", statusSlug: "in-progress" }, keyHeaders);
  await callToolForJSON("add_link", { ref: "SEEN-1", target: "HIDE-1", linkType: "blocks" }, keyHeaders);

  const hidden = await updateProject(cookies, "HIDE", { name: "Hidden", visibility: "public", hiddenFromKeys: true });
  expect(hidden.hiddenFromKeys).toBe(true);
});

describe("projects hidden from keys", () => {
  it("leaves the project out of list_projects", async () => {
    const body = await callToolForJSON("list_projects", {}, keyHeaders);
    expect(body.projects.map((project: { key: string }) => project.key)).toEqual(["SEEN"]);
  });

  it("leaves its tickets out of search, even though the project is public", async () => {
    const body = await callToolForJSON("search_tickets", { q: "shared" }, keyHeaders);
    expect(body.tickets.map((ticket: { ref: string }) => ticket.ref)).toEqual(["SEEN-1"]);
  });

  it("refuses a ticket read the same way as a missing ticket", async () => {
    const hidden = await callTool("get_ticket", { ref: "HIDE-1" }, keyHeaders);
    const missing = await callTool("get_ticket", { ref: "SEEN-99" }, keyHeaders);
    expect(hidden.isError).toBe(true);
    expect(hidden.text).toMatch(/not found/i);
    expect(missing.text).toMatch(/not found/i);
  });

  it("refuses the project itself", async () => {
    const result = await callTool("get_project", { key: "HIDE" }, keyHeaders);
    expect(result.isError).toBe(true);
  });

  it("leaves links to its tickets out of other tickets' results", async () => {
    const links = await callToolForJSON("list_links", { ref: "SEEN-1" }, keyHeaders);
    expect(links.links).toEqual([]);

    const detail = await callTool("get_ticket", { ref: "SEEN-1", include: ["links"] }, keyHeaders);
    expect(detail.text).not.toContain("HIDE-1");

    const activity = await callToolForJSON("get_ticket_activity", { ref: "SEEN-1" }, keyHeaders);
    expect(JSON.stringify(activity)).not.toContain("HIDE");
  });

  it("refuses a new link to one of its tickets", async () => {
    const result = await callTool("add_link", { ref: "SEEN-1", target: "HIDE-1", linkType: "relates_to" }, keyHeaders);
    expect(result.isError).toBe(true);
  });

  it("leaves the project out of the project list a key reads over the API", async () => {
    const res = await app.request("/api/projects/with-counts", { headers: keyHeaders });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.projects.map((project: { key: string }) => project.key)).toEqual(["SEEN"]);
  });

  it("leaves its tickets out of the counts and tickets in play a key reads over the API", async () => {
    const res = await app.request("/api/projects/with-counts", { headers: keyHeaders });
    const body = await res.json();

    expect(body.projects[0].statusCounts.backlog).toBe(1);
    expect(JSON.stringify(body)).not.toContain("Hidden shared word");
  });

  it("answers a key reading its statuses the same way as a missing project", async () => {
    const hidden = await app.request("/api/projects/HIDE/statuses", { headers: keyHeaders });
    const missing = await app.request("/api/projects/NOPE/statuses", { headers: keyHeaders });
    expect(hidden.status).toBe(404);
    expect(missing.status).toBe(404);
  });

  it("answers a key reading its tickets the same way as a missing project", async () => {
    const hidden = await app.request("/api/projects/HIDE/tickets", { headers: keyHeaders });
    const missing = await app.request("/api/projects/NOPE/tickets", { headers: keyHeaders });
    expect(hidden.status).toBe(404);
    expect(missing.status).toBe(404);
  });

  it("still shows the project in the web app", async () => {
    const res = await app.request("/api/projects/HIDE", { headers: { Cookie: cookies } });
    expect(res.status).toBe(200);
  });
});
