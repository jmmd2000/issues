import { createMiddleware } from "hono/factory";
import { getCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { db } from "../db";
import { sessions } from "../db/schema";
import { eq, and, gt } from "drizzle-orm";
import { KeyService } from "../services/keyService";
import { loadKeyRole, loadRole, type Role } from "../lib/access";
import type { KeyAccess } from "../lib/types";

type Env = { Variables: { userID: string; role: Role } };
type OptionalEnv = { Variables: { userID?: string; role?: Role } };
type KeyEnv = { Variables: { userID: string; role: Role; keyID: string; keyAccess: KeyAccess } };

const BEARER_PREFIX = "Bearer ";

/** Looks up a valid, non-expired session by ID. Returns the userID or null. */
async function findValidSession(sessionID: string) {
  const [session] = await db
    .select({ userID: sessions.userID })
    .from(sessions)
    .where(and(eq(sessions.id, sessionID), gt(sessions.expiresAt, new Date())))
    .limit(1);

  return session ?? null;
}

/** Pulls the raw bearer value out of an Authorization header, if any. */
function extractBearer(authHeader: string | undefined) {
  if (!authHeader || !authHeader.startsWith(BEARER_PREFIX)) return null;
  const raw = authHeader.slice(BEARER_PREFIX.length).trim();
  return raw || null;
}

/**
 * Requires a valid session cookie. Keys are refused here: they work only on `/mcp`.
 * Sets `userID` and `role` on the context.
 */
export const requireAuth = createMiddleware<Env>(async (c, next) => {
  const sessionID = getCookie(c, "session_id");
  if (!sessionID) throw new HTTPException(401, { message: "Not authenticated." });

  const session = await findValidSession(sessionID);
  if (!session) throw new HTTPException(401, { message: "Session expired." });
  c.set("userID", session.userID);
  c.set("role", await loadRole(session.userID));
  await next();
});

/**
 * Resolves the session when there is one, but allows anonymous access.
 * An invalid session cookie is refused with 401. Keys are ignored, so a request with
 * only a key is anonymous.
 */
export const optionalAuth = createMiddleware<OptionalEnv>(async (c, next) => {
  const sessionID = getCookie(c, "session_id");
  if (!sessionID) {
    await next();
    return;
  }

  const session = await findValidSession(sessionID);
  if (!session) throw new HTTPException(401, { message: "Session expired." });
  c.set("userID", session.userID);
  c.set("role", await loadRole(session.userID));
  await next();
});

/**
 * Requires a valid key as an `Authorization: Bearer` header. Only `/mcp` uses it.
 * Sets `userID`, `role`, `keyID` and `keyAccess` on the context. The key acts as the user who made it.
 */
export const requireKey = createMiddleware<KeyEnv>(async (c, next) => {
  const raw = extractBearer(c.req.header("authorization"));
  if (!raw) throw new HTTPException(401, { message: "Send a key as a bearer token." });

  const key = await KeyService.findByRawKey(raw);
  if (!key) throw new HTTPException(401, { message: "The key is not valid or was revoked." });
  c.set("userID", key.userID);
  c.set("role", await loadKeyRole(key.userID));
  c.set("keyID", key.id);
  c.set("keyAccess", key.access);
  await next();
});
