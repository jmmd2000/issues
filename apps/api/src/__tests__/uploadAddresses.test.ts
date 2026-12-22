import { describe, expect, it } from "vitest";
import { createUploadAddress, hideUploadToken } from "../lib/uploadAddresses";

describe("hideUploadToken", () => {
  it("removes the token of an upload address from a log line", () => {
    const { uploadURL } = createUploadAddress({ userID: "user", keyID: "key", ref: "TEST-1", filename: "notes.txt" });
    const { pathname, search, searchParams } = new URL(uploadURL);

    const line = hideUploadToken(`--> POST ${pathname}${search} 201 5ms`);
    expect(line).not.toContain(searchParams.get("token"));
    expect(line).toBe("--> POST /api/mcp-uploads?token=[redacted] 201 5ms");
  });

  it("leaves other log lines alone", () => {
    const line = "<-- GET /api/search?q=token&page=2";
    expect(hideUploadToken(line)).toBe(line);
  });
});
