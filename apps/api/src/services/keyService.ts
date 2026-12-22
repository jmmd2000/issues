import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "../db";
import { apiKeys } from "../db/schema";
import type { KeyAccess } from "../lib/types";

const KEY_PREFIX = "issues_";
const KEY_BYTES = 32;
const KEY_PATTERN = /^issues_[a-f0-9]{64}$/;

const keyColumns = {
  id: apiKeys.id,
  name: apiKeys.name,
  access: apiKeys.access,
  lastUsedAt: apiKeys.lastUsedAt,
  createdAt: apiKeys.createdAt,
} as const;

function hashKey(raw: string) {
  return createHash("sha256").update(raw).digest("hex");
}

export class KeyService {
  /**
   * Creates a key for a user. Returns the raw key once and stores only its SHA-256 hash.
   * @param userID The user the key acts as
   * @param name A name that says where the key is used
   * @param access What the key can do
   * @returns The raw key, and the stored record without the hash
   */
  static async createKey(userID: string, name: string, access: KeyAccess) {
    const key = KEY_PREFIX + randomBytes(KEY_BYTES).toString("hex");
    const [apiKey] = await db
      .insert(apiKeys)
      .values({ userID, name, access, keyHash: hashKey(key) })
      .returning(keyColumns);
    return { key, apiKey };
  }

  /**
   * Lists a user's keys that are not revoked, newest first.
   * @param userID The owner
   * @returns The stored records without the hash
   */
  static async listKeys(userID: string) {
    return await db
      .select(keyColumns)
      .from(apiKeys)
      .where(and(eq(apiKeys.userID, userID), isNull(apiKeys.revokedAt)))
      .orderBy(desc(apiKeys.createdAt));
  }

  /**
   * Revokes a key. The row stays, so writes the key made keep its name.
   * @param userID The owner
   * @param id The key's ID
   * @throws {HTTPException} 404 when the user has no such key that is not revoked
   */
  static async revokeKey(userID: string, id: string) {
    const revoked = await db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.userID, userID), isNull(apiKeys.revokedAt)))
      .returning({ id: apiKeys.id });
    if (revoked.length === 0) throw new HTTPException(404, { message: "Key not found." });
  }

  /**
   * Finds the key for a raw bearer value and records that it was used. A malformed, unknown or
   * revoked key all give `null`, so a caller can't tell them apart.
   * @param raw The raw key from the Authorization header
   * @returns The key's ID, owner and access, or `null`
   */
  static async findByRawKey(raw: string) {
    if (!KEY_PATTERN.test(raw)) return null;
    const [row] = await db
      .select({ id: apiKeys.id, userID: apiKeys.userID, access: apiKeys.access })
      .from(apiKeys)
      .where(and(eq(apiKeys.keyHash, hashKey(raw)), isNull(apiKeys.revokedAt)))
      .limit(1);
    if (!row) return null;
    await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.id));
    return row;
  }

  /**
   * Checks that a key exists and is not revoked.
   * @param id The key's ID
   */
  static async isActive(id: string): Promise<boolean> {
    const [row] = await db
      .select({ id: apiKeys.id })
      .from(apiKeys)
      .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
      .limit(1);
    return row !== undefined;
  }
}
