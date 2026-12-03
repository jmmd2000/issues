import { z } from "zod";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { createProjectSchema, projectBaseSchema, projectKeySchema } from "../lib/projectInput";
import { validationHook } from "../lib/validation";
import { ProjectService } from "../services/projectService";
import { optionalAuth, requireAuth, requireSessionOrKey } from "../middleware/auth";
import { requireProjectAccess, requireProjectRead } from "../middleware/projectAccess";

const patchProjectSchema = projectBaseSchema
  .extend({
    repo: z.url().nullable(),
    stack: z.array(z.string()),
    metadata: z.record(z.string(), z.unknown()),
    showOnHomePage: z.boolean().optional(),
    hiddenFromKeys: z.boolean().optional(),
  })
  .strict();

export const projectKeyParamSchema = z.object({
  key: projectKeySchema,
});

export const projects = new Hono()
  .post("/api/projects/create", requireAuth, zValidator("json", createProjectSchema, validationHook), async c => {
    const data = c.req.valid("json");
    const project = await ProjectService.createProjectUnlessKeyTaken(data, c.get("userID"), c.get("role"));
    return c.json({ project }, 201);
  })
  .get("/api/projects", optionalAuth, async c => {
    const projects = await ProjectService.getAllProjects(c.get("role"));

    return c.json({ projects }, 200);
  })
  .get("/api/projects/with-counts", requireSessionOrKey, async c => {
    const projects = await ProjectService.getAllProjectsWithCounts(c.get("role"));

    return c.json({ projects }, 200);
  })
  .get("/api/projects/public", async c => {
    const projects = await ProjectService.getPublicProjectsWithCounts();
    return c.json({ projects }, 200);
  })
  .get("/api/projects/:key", optionalAuth, zValidator("param", projectKeyParamSchema, validationHook), async c => {
    const { key } = c.req.valid("param");
    const project = await ProjectService.getProjectByKey(c.get("role"), key);

    return c.json({ project }, 200);
  })
  .patch(
    "/api/projects/:key",
    requireAuth,
    zValidator("json", patchProjectSchema, validationHook),
    zValidator("param", projectKeyParamSchema, validationHook),
    requireProjectAccess("member"),
    async c => {
      const data = c.req.valid("json");
      const { id } = c.get("project");
      const project = await ProjectService.patchProject(id, data);

      return c.json({ project }, 200);
    }
  )
  .delete("/api/projects/:key", requireAuth, zValidator("param", projectKeyParamSchema, validationHook), requireProjectAccess("owner"), async c => {
    const { id } = c.get("project");
    await ProjectService.deleteProject(id);

    return c.body(null, 204);
  })
  .get("/api/projects/:key/stats", optionalAuth, zValidator("param", projectKeyParamSchema, validationHook), requireProjectRead, async c => {
    const { id } = c.get("project");
    const stats = await ProjectService.getStats(id, c.get("role"));
    return c.json({ stats });
  });
