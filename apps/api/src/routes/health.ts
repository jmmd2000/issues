import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { version } from "../../../../package.json";
import { db } from "../db";
import { getEnv } from "../lib/env";

/**
 * Healthy when the API is up and can reach the database. The deploy and the uptime checks ask it.
 * It's public, so it gives the build and nothing more.
 */
export const health = new Hono().get("/api/health", async c => {
  const { GIT_SHA, BUILT_AT } = getEnv();
  const build = { version, gitSHA: GIT_SHA, builtAt: BUILT_AT ?? null };

  try {
    await db.execute(sql`select 1`);
  } catch (error) {
    console.error("Health check failed: the database can't be reached", error);
    return c.json({ status: "unhealthy", ...build }, 503);
  }

  return c.json({ status: "ok", ...build }, 200);
});
