import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { KEY_ACCESS_LEVELS } from "../lib/constants";
import { validationHook } from "../lib/validation";
import { requireAuth } from "../middleware/auth";
import { KeyService } from "../services/keyService";

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    access: z.enum(KEY_ACCESS_LEVELS).optional().default("read"),
  })
  .strict();

const idParamSchema = z.object({ id: z.uuid() });

export const keys = new Hono()
  .get("/api/keys", requireAuth, async c => {
    const apiKeys = await KeyService.listKeys(c.get("userID"));
    return c.json({ apiKeys });
  })
  .post("/api/keys", requireAuth, zValidator("json", createSchema, validationHook), async c => {
    const { name, access } = c.req.valid("json");
    const result = await KeyService.createKey(c.get("userID"), name, access);
    return c.json(result, 201);
  })
  .delete("/api/keys/:id", requireAuth, zValidator("param", idParamSchema, validationHook), async c => {
    const { id } = c.req.valid("param");
    await KeyService.revokeKey(c.get("userID"), id);
    return c.body(null, 204);
  });
