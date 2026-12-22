import { randomBytes } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import { getEnv } from "./env";

/** The route that takes a file sent to an upload address. */
export const UPLOAD_ADDRESS_PATH = "/api/mcp-uploads";

/** The answer to an upload address that is unknown, used, expired, or was made with a key that is now revoked. */
export const UPLOAD_ADDRESS_REFUSED_MESSAGE = "This upload address is not valid. It may be used or expired. Call add_attachment for a new one.";

const LIFETIME_MS = 5 * 60 * 1000;
const TOKEN_BYTES = 32;

/** The file an upload address accepts, and the key that asked for it. */
export interface PendingUpload {
  userID: string;
  keyID: string;
  ref: string;
  filename: string;
}

const uploadsByToken = new Map<string, PendingUpload & { expiresAt: number }>();

function removeExpiredUploads(now: number) {
  for (const [token, upload] of uploadsByToken) {
    if (upload.expiresAt <= now) uploadsByToken.delete(token);
  }
}

/**
 * Makes an address that accepts one file within five minutes. Addresses live in memory, so a
 * restart clears them.
 * @param upload The file the address accepts
 * @returns The full address, and when it stops working
 */
export function createUploadAddress(upload: PendingUpload): { uploadURL: string; expiresAt: string } {
  const now = Date.now();
  removeExpiredUploads(now);

  const token = randomBytes(TOKEN_BYTES).toString("hex");
  const expiresAt = now + LIFETIME_MS;
  uploadsByToken.set(token, { ...upload, expiresAt });

  const url = new URL(UPLOAD_ADDRESS_PATH, getEnv().API_ORIGIN);
  url.searchParams.set("token", token);
  return { uploadURL: url.href, expiresAt: new Date(expiresAt).toISOString() };
}

/**
 * Uses up an upload address. It finds and removes the address in one step, so of two requests at
 * the same moment only one gets the upload.
 * @param token The token from the address
 * @returns The file the address accepts
 * @throws HTTPException 404 when the address is unknown, used or expired
 */
export function takeUpload(token: string): PendingUpload {
  removeExpiredUploads(Date.now());
  const upload = uploadsByToken.get(token);
  if (!upload) throw new HTTPException(404, { message: UPLOAD_ADDRESS_REFUSED_MESSAGE });
  uploadsByToken.delete(token);
  return upload;
}

/**
 * Hides the token in a request log line.
 * @param line The line to log
 * @returns The line without the token
 */
export function hideUploadToken(line: string): string {
  return line.replace(/([?&]token=)[^&\s]*/g, "$1[redacted]");
}
