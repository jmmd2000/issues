import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import app from "../index";
import { db } from "../db";
import { ticketActivity } from "../db/schema";
import { resetUploadsDir } from "../lib/storage";
import { resetToolRateLimit } from "../mcp/rateLimit";
import { KeyService } from "../services/keyService";
import { callTool, callToolForJSON, createAuthenticatedUser, createKeyForUser, createProject, createTicketInProject, resetDatabase, updateProject } from "./helpers";

const TEST_UPLOADS_DIR = path.join(os.tmpdir(), `issues-test-mcp-uploads-${process.pid}`);
const originalUploadsDir = process.env.UPLOADS_DIR;

let cookies: string;
let userID: string;
let keyID: string;
let keyHeaders: Record<string, string>;

async function requestAddress(filename = "notes.txt"): Promise<string> {
  const { uploadURL } = await callToolForJSON("add_attachment", { ref: "TEST-1", filename }, keyHeaders);
  return uploadURL;
}

function sendFile(uploadURL: string, body: string | Uint8Array<ArrayBuffer> = "some notes") {
  const { pathname, search } = new URL(uploadURL);
  return app.request(pathname + search, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
}

async function attachmentCount(): Promise<number> {
  const { attachments } = await callToolForJSON("list_attachments", { ref: "TEST-1" }, keyHeaders);
  return attachments.length;
}

beforeAll(() => {
  process.env.UPLOADS_DIR = TEST_UPLOADS_DIR;
  fs.mkdirSync(TEST_UPLOADS_DIR, { recursive: true });
  resetUploadsDir();
});

afterAll(() => {
  fs.rmSync(TEST_UPLOADS_DIR, { recursive: true, force: true });
  process.env.UPLOADS_DIR = originalUploadsDir;
  resetUploadsDir();
});

beforeEach(async () => {
  resetToolRateLimit();
  await resetDatabase();
  const auth = await createAuthenticatedUser();
  cookies = auth.cookies;
  userID = auth.user.id;
  await createProject(cookies);
  await createTicketInProject(cookies, "TEST", "Ticket");
  const { key, record } = await createKeyForUser(userID, { name: "Laptop assistant" });
  keyID = record.id;
  keyHeaders = { Authorization: `Bearer ${key}` };
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.MAX_FILE_BYTES;
});

describe("add_attachment", () => {
  it("refuses a ticket the key can't see the same way as a missing one", async () => {
    await createProject(cookies, { key: "SECRET", name: "Hidden project" });
    await createTicketInProject(cookies, "SECRET", "Hidden ticket");
    await updateProject(cookies, "SECRET", { hiddenFromKeys: true });

    const hidden = await callTool("add_attachment", { ref: "SECRET-1", filename: "notes.txt" }, keyHeaders);
    const missing = await callTool("add_attachment", { ref: "NONE-1", filename: "notes.txt" }, keyHeaders);
    expect(hidden.isError).toBe(true);
    expect(missing.isError).toBe(true);
    expect(hidden.text.replace("SECRET", "NONE")).toBe(missing.text);
  });
});

describe("POST /api/mcp-uploads", () => {
  it("attaches a picture sent as raw bytes and records the key in the ticket's history", async () => {
    const picture = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } })
      .png()
      .toBuffer();
    const res = await sendFile(await requestAddress("home-page.png"), new Uint8Array(picture));
    expect(res.status).toBe(201);
    const { attachment } = await res.json();
    expect(attachment).toEqual({ id: expect.any(String), filename: "home-page.png" });

    const { attachments } = await callToolForJSON("list_attachments", { ref: "TEST-1" }, keyHeaders);
    expect(attachments).toEqual([expect.objectContaining({ id: attachment.id, isImage: true, mimeType: "image/webp" })]);
    const rows = await db.select({ keyID: ticketActivity.keyID }).from(ticketActivity).where(eq(ticketActivity.action, "attachment_added"));
    expect(rows).toEqual([{ keyID }]);
  });

  it("refuses an unknown address", async () => {
    const res = await sendFile(`http://localhost/api/mcp-uploads?token=${"0".repeat(64)}`);
    expect(res.status).toBe(404);
  });

  it("refuses a used address", async () => {
    const address = await requestAddress();
    expect((await sendFile(address)).status).toBe(201);
    expect((await sendFile(address)).status).toBe(404);
    expect(await attachmentCount()).toBe(1);
  });

  it("accepts only one of two uploads sent at the same moment", async () => {
    const address = await requestAddress();
    const responses = await Promise.all([sendFile(address, "first"), sendFile(address, "second")]);
    expect(responses.map(res => res.status).sort()).toEqual([201, 404]);
    expect(await attachmentCount()).toBe(1);
  });

  it("refuses an expired address", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const address = await requestAddress();
    vi.setSystemTime(Date.now() + 5 * 60 * 1000);
    expect((await sendFile(address)).status).toBe(404);
    expect(await attachmentCount()).toBe(0);
  });

  it("refuses an address whose key was revoked", async () => {
    const address = await requestAddress();
    await KeyService.revokeKey(userID, keyID);
    expect((await sendFile(address)).status).toBe(404);
    const rows = await db.select().from(ticketActivity).where(eq(ticketActivity.action, "attachment_added"));
    expect(rows).toEqual([]);
  });

  it("refuses an address once its project is hidden from keys", async () => {
    const address = await requestAddress();
    await updateProject(cookies, "TEST", { hiddenFromKeys: true });
    expect((await sendFile(address)).status).toBe(404);
    const rows = await db.select().from(ticketActivity).where(eq(ticketActivity.action, "attachment_added"));
    expect(rows).toEqual([]);
  });

  it("uses up the address when the file is over the limit", async () => {
    process.env.MAX_FILE_BYTES = "5";
    const address = await requestAddress();
    expect((await sendFile(address, "too long")).status).toBe(413);
    expect((await sendFile(address, "ok")).status).toBe(404);
  });
});
