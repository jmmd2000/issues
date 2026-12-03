import type { Context } from "hono";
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
 * Finds who is calling from a session cookie or a key. The session decides when there is a
 * cookie, so an expired session is refused even with a valid key. Without a cookie, any
 * `Authorization` header must hold a valid key.
 * @returns The caller, or null when the request has neither a cookie nor an `Authorization` header
 * @throws HTTPException 401 when the session has expired or the key is malformed, unknown or revoked
 */
async function findSessionOrKeyCaller(c: Context): Promise<{ userID: string; role: Role } | null> {
  const sessionID = getCookie(c, "session_id");
  if (sessionID) {
    const session = await findValidSession(sessionID);
    if (!session) throw new HTTPException(401, { message: "Session expired." });
    return { userID: session.userID, role: await loadRole(session.userID) };
  }

  const authHeader = c.req.header("authorization");
  if (authHeader === undefined) return null;

  const raw = extractBearer(authHeader);
  if (!raw) throw new HTTPException(401, { message: "Send a key as a bearer token." });

  const key = await KeyService.findByRawKey(raw);
  if (!key) throw new HTTPException(401, { message: "The key is not valid or was revoked." });
  return { userID: key.userID, role: await loadKeyRole(key.userID) };
}

/**
 * Requires a valid session cookie. Keys are refused here.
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
 * An invalid session cookie is refused with 401. Without a cookie, a request that sends
 * an `Authorization` header is refused with 401, so a key never reads as an anonymous visitor.
 */
export const optionalAuth = createMiddleware<OptionalEnv>(async (c, next) => {
  const sessionID = getCookie(c, "session_id");
  if (!sessionID) {
    if (c.req.header("authorization") !== undefined) {
      throw new HTTPException(401, { message: "Keys are not accepted here." });
    }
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
 * Requires a valid session cookie or a valid key as an `Authorization: Bearer` header.
 * Only the read routes a dashboard needs use it. Sets `userID` and `role` on the context.
 * A key reads with its owner's role, without the projects hidden from keys.
 */
export const requireSessionOrKey = createMiddleware<Env>(async (c, next) => {
  const caller = await findSessionOrKeyCaller(c);
  if (!caller) throw new HTTPException(401, { message: "Not authenticated." });
  c.set("userID", caller.userID);
  c.set("role", caller.role);
  await next();
});

/**
 * Like {@link requireSessionOrKey}, but a request with neither a cookie nor an
 * `Authorization` header goes through as an anonymous visitor.
 */
export const optionalSessionOrKey = createMiddleware<OptionalEnv>(async (c, next) => {
  const caller = await findSessionOrKeyCaller(c);
  if (caller) {
    c.set("userID", caller.userID);
    c.set("role", caller.role);
  }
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
