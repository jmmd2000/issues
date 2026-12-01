import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { KEY_ACCESS_LEVELS } from "../lib/constants";
import { validationHook } from "../lib/validation";
import { requireAuth } from "../middleware/auth";
import { KeyService } from "../services/keyService";
import { UndoService } from "../services/undoService";

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    access: z.enum(KEY_ACCESS_LEVELS).optional().default("read"),
  })
  .strict();

const idParamSchema = z.object({ id: z.uuid() });

const undoSchema = z
  .object({
    since: z.iso.datetime({ offset: true }).transform(value => new Date(value)),
    keyID: z.uuid().optional(),
  })
  .strict();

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
  .post("/api/keys/undo/preview", requireAuth, zValidator("json", undoSchema, validationHook), async c => {
    const { since, keyID } = c.req.valid("json");
    const plan = await UndoService.preview({ userID: c.get("userID"), since, keyID });
    return c.json({ changes: plan.steps.map(step => step.summary), skipped: plan.skipped });
  })
  .post("/api/keys/undo", requireAuth, zValidator("json", undoSchema, validationHook), async c => {
    const { since, keyID } = c.req.valid("json");
    const result = await UndoService.apply({ userID: c.get("userID"), since, keyID });
    return c.json(result);
  })
  .delete("/api/keys/:id", requireAuth, zValidator("param", idParamSchema, validationHook), async c => {
    const { id } = c.req.valid("param");
    await KeyService.revokeKey(c.get("userID"), id);
    return c.body(null, 204);
  });
