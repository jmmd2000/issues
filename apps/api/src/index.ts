import "dotenv/config";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import { HTTPException } from "hono/http-exception";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "./db";
import { getEnv } from "./lib/env";
import { reportError, startErrorReporting } from "./lib/errorReporting";
import { hideUploadToken } from "./lib/uploadAddresses";
import { auth } from "./routes/auth";
import { keys } from "./routes/keys";
import { mcp } from "./routes/mcp";
import { mcpUploads } from "./routes/mcpUploads";
import { projects } from "./routes/projects";
import { labels } from "./routes/labels";
import { statuses } from "./routes/statuses";
import { tickets } from "./routes/tickets";
import { comments } from "./routes/comments";
import { activity } from "./routes/activity";
import { ticketLinks } from "./routes/ticketLinks";
import { attachments } from "./routes/attachments";
import { uploads } from "./routes/uploads";
import { search } from "./routes/search";
import { users } from "./routes/users";
import { build } from "./routes/build";
import { health } from "./routes/health";
export type {
  Jsonified,
  UserRow,
  ProjectRow,
  ProjectMemberRow,
  StatusRow,
  LabelRow,
  User,
  Project,
  ProjectWithCount,
  PublicProject,
  CurrentUser,
  ApiKey,
  CreatedApiKey,
  KeyAccess,
  Status,
  Label,
  LabelWithCount,
  Priority,
  StatusCategory,
  ProjectMemberUser,
  ProjectMember,
  ProjectDetail,
  StatusCounts,
  TicketInPlay,
  Ticket,
  TicketDetail,
  TicketChild,
  TicketOutline,
  TicketSummary,
  TicketUser,
  SearchFilterOptions,
  SearchHighlightPart,
  SearchResult,
  SearchSortColumn,
  SearchSortDirection,
  Comment,
  TicketActivity,
  ActivityAction,
  ActivityValue,
  ProjectActivity,
  GlobalActivity,
  ActivityLookup,
  ProjectStats,
  MemberStats,
  TicketLink,
  LinkType,
  LinkedTicketRef,
  Attachment,
  AttachmentRow,
  Visibility,
  BuildInfo,
} from "./lib/types";

const app = new Hono();

if (getEnv().NODE_ENV !== "test") {
  app.use(
    "*",
    logger(line => console.log(hideUploadToken(line)))
  );
}

app.use("*", cors({ origin: getEnv().WEB_ORIGIN, credentials: true }));

// The API serves JSON and uploads, never pages, so its policy allows nothing. That also stops scripts in an uploaded SVG.
// The web app loads uploads from another port in dev, which is still the same site.
app.use(
  "*",
  secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    crossOriginResourcePolicy: "same-site",
    referrerPolicy: "strict-origin-when-cross-origin",
    xFrameOptions: "DENY",
  })
);

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ message: err.message }, err.status);
  }
  const request = { path: c.req.path, method: c.req.method };
  console.error("Unhandled error:", err, request);
  reportError(err, request);
  return c.json({ message: "Internal server error" }, 500);
});

const routes = app
  .route("", health)
  .route("", auth)
  .route("", keys)
  .route("", projects)
  .route("", labels)
  .route("", statuses)
  .route("", tickets)
  .route("", comments)
  .route("", activity)
  .route("", ticketLinks)
  .route("", attachments)
  .route("", search)
  .route("", users)
  .route("", build)
  .route("", uploads)
  .route("", mcpUploads)
  .route("", mcp);

export type AppType = typeof routes;

async function start() {
  startErrorReporting();
  console.log("Running migrations...");
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("Migrations complete...");

  const { PORT: port } = getEnv();

  serve({ fetch: routes.fetch, port }, info => {
    console.log(`Server running at http://localhost:${info.port}`);
  });
}

if (getEnv().NODE_ENV !== "test") {
  start().catch(error => {
    console.error("Failed to start:", error);
    process.exit(1);
  });
}

export default app;
