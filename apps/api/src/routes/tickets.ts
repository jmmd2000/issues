import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { TICKET_REF_LOOKUP_MAX, TICKET_REF_REGEX } from "@issues/shared";
import { PRIORITIES, VISIBILITIES } from "../lib/constants";
import { validationHook } from "../lib/validation";
import { HTTPException } from "hono/http-exception";
import { optionalAuth, optionalSessionOrKey, requireAuth } from "../middleware/auth";
import { requireProjectAccess, requireProjectRead } from "../middleware/projectAccess";
import { canView } from "../lib/access";
import { TicketService } from "../services/ticketService";
import { TicketCreation } from "../services/tickets/creation";
import { TicketTrash } from "../services/tickets/trash";
import { TICKET_LIST_SORT_COLUMNS } from "../services/tickets/filters";
import { TicketListing } from "../services/tickets/listing";
import { TicketRefs } from "../services/tickets/refs";
import { projectKeyParamSchema } from "./projects";

const ticketParamSchema = projectKeyParamSchema.extend({
  num: z.coerce.number().int().positive(),
});

const createSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(50_000).optional(),
    statusID: z.uuid(),
    priority: z.enum(PRIORITIES).optional(),
    assigneeID: z.uuid().optional(),
    labelIDs: z.array(z.uuid()).optional(),
    parentTicketID: z.uuid().optional(),
    visibility: z.enum(["public", "private"]).optional(),
  })
  .strict();

const patchSchema = createSchema
  .partial()
  .extend({
    assigneeID: z.uuid().nullable().optional(),
    parentTicketID: z.uuid().nullable().optional(),
    visibility: z.enum(["public", "private"]).optional(),
  })
  .strict();

const moveSchema = z
  .object({
    statusID: z.uuid().optional(),
    beforeID: z.uuid().nullable().optional(),
    afterID: z.uuid().nullable().optional(),
  })
  .strict();

const cloneSchema = z
  .object({
    ticket: createSchema,
    copyAttachments: z.boolean().optional().default(false),
  })
  .strict();

const arrayParam = <T extends z.ZodTypeAny>(item: T) =>
  z
    .union([item, z.array(item)])
    .transform(value => (Array.isArray(value) ? value : [value]))
    .optional();

const boolParam = z
  .enum(["true", "false"])
  .transform(value => value === "true")
  .default(false);

const ticketFilterQuerySchema = z.object({
  statusID: arrayParam(z.uuid()),
  priority: arrayParam(z.enum(PRIORITIES)),
  assigneeID: arrayParam(z.uuid()),
  labelID: arrayParam(z.uuid()),
  visibility: arrayParam(z.enum(VISIBILITIES)),
  titleSearch: z.string().trim().min(1).max(200).optional(),
  includeClosed: boolParam,
});

const listQuerySchema = ticketFilterQuerySchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(25),
  sortBy: z.enum(TICKET_LIST_SORT_COLUMNS).default("updatedAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
});

const backlogQuerySchema = ticketFilterQuerySchema.pick({
  statusID: true,
  priority: true,
  assigneeID: true,
  labelID: true,
  visibility: true,
  titleSearch: true,
});

const ticketRefLookupSchema = z.object({ refs: z.array(z.string().regex(TICKET_REF_REGEX)).max(TICKET_REF_LOOKUP_MAX) }).strict();

export const tickets = new Hono()
  .post(
    "/api/projects/:key/tickets",
    requireAuth,
    zValidator("json", createSchema, validationHook),
    zValidator("param", projectKeyParamSchema, validationHook),
    requireProjectAccess("member"),
    async c => {
      const body = c.req.valid("json");
      const project = c.get("project");
      const userID = c.get("userID");

      const ticket = await TicketCreation.createTicket({
        ...body,
        projectID: project.id,
        reporterID: userID,
      });
      return c.json({ ticket }, 201);
    }
  )
  .post("/api/ticket-refs", optionalAuth, zValidator("json", ticketRefLookupSchema, validationHook), async c => {
    const { refs } = c.req.valid("json");
    const visibleRefs = await TicketRefs.findVisible(refs, c.get("role"));
    return c.json({ refs: visibleRefs }, 200);
  })
  .get(
    "/api/projects/:key/tickets",
    optionalSessionOrKey,
    zValidator("param", projectKeyParamSchema, validationHook),
    zValidator("query", listQuerySchema, validationHook),
    requireProjectRead,
    async c => {
      const project = c.get("project");
      const query = c.req.valid("query");

      const result = await TicketListing.listForProject(project.id, query, c.get("role"));
      return c.json(result);
    }
  )
  .get(
    "/api/projects/:key/tickets/trash",
    requireAuth,
    zValidator("param", projectKeyParamSchema, validationHook),
    zValidator("query", listQuerySchema, validationHook),
    requireProjectAccess("owner"),
    async c => {
      const project = c.get("project");
      const query = c.req.valid("query");

      const result = await TicketListing.listTrashForProject(project.id, query);
      return c.json(result);
    }
  )
  .get(
    "/api/projects/:key/tickets/board",
    optionalAuth,
    zValidator("param", projectKeyParamSchema, validationHook),
    zValidator("query", ticketFilterQuerySchema, validationHook),
    requireProjectRead,
    async c => {
      const project = c.get("project");
      const query = c.req.valid("query");

      const tickets = await TicketListing.listBoardForProject(project.id, query, c.get("role"));
      return c.json({ tickets });
    }
  )
  .get(
    "/api/projects/:key/tickets/backlog",
    optionalAuth,
    zValidator("param", projectKeyParamSchema, validationHook),
    zValidator("query", backlogQuerySchema, validationHook),
    requireProjectRead,
    async c => {
      const project = c.get("project");
      const query = c.req.valid("query");

      const tickets = await TicketListing.listBacklogForProject(project.id, query, c.get("role"));
      return c.json({ tickets });
    }
  )
  .get("/api/projects/:key/tickets/outline", requireAuth, zValidator("param", projectKeyParamSchema, validationHook), requireProjectRead, async c => {
    const project = c.get("project");

    const tickets = await TicketListing.listOutlineForProject(project.id, c.get("role"));
    return c.json({ tickets });
  })
  .get("/api/projects/:key/tickets/:num", optionalAuth, zValidator("param", ticketParamSchema, validationHook), requireProjectRead, async c => {
    const project = c.get("project");
    const { num } = c.req.valid("param");

    const ticket = await TicketService.getTicketByNumber(project.id, num);
    if (!canView(c.get("role"), project, ticket)) {
      throw new HTTPException(404, { message: `Ticket #${num} not found` });
    }
    return c.json({ ticket });
  })
  .patch(
    "/api/projects/:key/tickets/:num",
    requireAuth,
    zValidator("json", patchSchema, validationHook),
    zValidator("param", ticketParamSchema, validationHook),
    requireProjectAccess("member"),
    async c => {
      const project = c.get("project");
      const userID = c.get("userID");
      const { num } = c.req.valid("param");
      const body = c.req.valid("json");

      const existing = await TicketService.getTicketByNumber(project.id, num);
      const ticket = await TicketService.patchTicket(existing.id, project.id, userID, body);
      return c.json({ ticket });
    }
  )
  .patch(
    "/api/projects/:key/tickets/:num/move",
    requireAuth,
    zValidator("json", moveSchema, validationHook),
    zValidator("param", ticketParamSchema, validationHook),
    requireProjectAccess("member"),
    async c => {
      const project = c.get("project");
      const userID = c.get("userID");
      const { num } = c.req.valid("param");
      const body = c.req.valid("json");

      const existing = await TicketService.getTicketByNumber(project.id, num);
      const ticket = await TicketService.moveTicket(existing.id, project.id, userID, body);
      return c.json({ ticket });
    }
  )
  .delete("/api/projects/:key/tickets/:num", requireAuth, zValidator("param", ticketParamSchema, validationHook), requireProjectAccess("member"), async c => {
    const project = c.get("project");
    const userID = c.get("userID");
    const { num } = c.req.valid("param");

    const existing = await TicketService.getTicketByNumber(project.id, num);
    await TicketTrash.softDeleteTicket(existing.id, project.id, userID);
    return c.body(null, 204);
  })
  .post("/api/projects/:key/tickets/:num/restore", requireAuth, zValidator("param", ticketParamSchema, validationHook), requireProjectAccess("member"), async c => {
    const project = c.get("project");
    const userID = c.get("userID");
    const { num } = c.req.valid("param");

    const deleted = await TicketTrash.getDeletedByNumber(project.id, num);
    const ticket = await TicketTrash.restoreTicket(deleted.id, project.id, userID);
    return c.json({ ticket });
  })
  .delete("/api/projects/:key/tickets/:num/permanent", requireAuth, zValidator("param", ticketParamSchema, validationHook), requireProjectAccess("owner"), async c => {
    const project = c.get("project");
    const { num } = c.req.valid("param");

    const deleted = await TicketTrash.getDeletedByNumber(project.id, num);
    await TicketTrash.hardDeleteTicket(deleted.id, project.id);
    return c.body(null, 204);
  })
  .post(
    "/api/projects/:key/tickets/:num/clone",
    requireAuth,
    zValidator("json", cloneSchema, validationHook),
    zValidator("param", ticketParamSchema, validationHook),
    requireProjectAccess("member"),
    async c => {
      const project = c.get("project");
      const userID = c.get("userID");
      const { num } = c.req.valid("param");
      const { ticket: input, copyAttachments } = c.req.valid("json");

      const source = await TicketService.getTicketByNumber(project.id, num);
      const clone = await TicketCreation.cloneTicket(source.id, project.id, userID, {
        ...input,
        projectID: project.id,
        reporterID: userID,
        copyAttachments,
      });
      return c.json({ ticket: clone }, 201);
    }
  );
