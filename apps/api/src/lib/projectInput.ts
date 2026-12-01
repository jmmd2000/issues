import { z } from "zod";

export const projectKeySchema = z
  .string()
  .min(2)
  .max(6)
  .transform(v => v.toUpperCase());

export const projectBaseSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(25),
  description: z.string(),
  visibility: z.enum(["public", "private"]),
});

/** The fields a new project takes. The web form and the `create_project` tool both use it. */
export const createProjectSchema = projectBaseSchema
  .extend({
    key: projectKeySchema,
    repo: z.url().nullable().default(null),
    stack: z.array(z.string()).default([]),
    showOnHomePage: z.boolean().default(false),
  })
  .strict();

export type CreateProjectInput = z.output<typeof createProjectSchema>;
