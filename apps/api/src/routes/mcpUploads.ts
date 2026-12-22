import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { takeUpload, UPLOAD_ADDRESS_PATH } from "../lib/uploadAddresses";
import { validationHook } from "../lib/validation";
import { McpService } from "../services/mcpService";

const uploadQuerySchema = z.object({ token: z.string() });

/** Takes a file for an `add_attachment` call. The address is the only permission it needs, so it reads no cookie or key. */
export const mcpUploads = new Hono().post(UPLOAD_ADDRESS_PATH, zValidator("query", uploadQuerySchema, validationHook), async c => {
  const upload = takeUpload(c.req.valid("query").token);
  const bytes = Buffer.from(await c.req.arrayBuffer());
  const attachment = await McpService.saveUpload(upload, bytes);
  return c.json({ attachment }, 201);
});
