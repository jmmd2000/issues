import { describe, it, expect } from "vitest";
import app from "../index";

describe("GET /api/health", () => {
  it("answers without a session, with the build and nothing else", async () => {
    const res = await app.request("/api/health");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Object.keys(body).toSorted()).toEqual(["builtAt", "gitSHA", "status", "version"]);
    expect(body.status).toBe("ok");
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
  });
});
