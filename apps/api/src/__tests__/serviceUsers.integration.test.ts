import { describe, it, expect, beforeEach } from "vitest";
import app from "../index";
import { createAuthenticatedUser, createProject, createServiceUser, resetDatabase } from "./helpers";

describe("Registration count ignores service users", () => {
  beforeEach(resetDatabase);

  it("checkRegistrationStatus reports open when only service users exist", async () => {
    await createServiceUser("Claude");
    const res = await app.request("/api/auth/registration-status");
    const body = await res.json();
    expect(body.open).toBe(true);
  });

  it("first human can still register after a service user exists", async () => {
    await createServiceUser("Claude");
    const res = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Human", email: "human@test.com", password: "password123" }),
    });
    expect(res.status).toBe(201);
  });
});

describe("Service users absent from member views", () => {
  let humanCookies: string;

  beforeEach(async () => {
    await resetDatabase();
    ({ cookies: humanCookies } = await createAuthenticatedUser());
    await createServiceUser("Claude");
  });

  it("does not appear in /api/projects/:key members", async () => {
    await createProject(humanCookies, { key: "VIS" });

    const res = await app.request("/api/projects/VIS", { method: "GET", headers: { Cookie: humanCookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    const memberNames = body.project.members.map((member: { user: { name: string } }) => member.user.name);
    expect(memberNames).not.toContain("Claude");
  });

  it("does not appear in /api/search/filters assignees", async () => {
    await createProject(humanCookies, { key: "VIS" });

    const res = await app.request("/api/search/filters", { method: "GET", headers: { Cookie: humanCookies } });
    expect(res.status).toBe(200);
    const body = await res.json();
    const assigneeNames = body.filters.assignees.map((assignee: { name: string }) => assignee.name);
    expect(assigneeNames).not.toContain("Claude");
  });
});
