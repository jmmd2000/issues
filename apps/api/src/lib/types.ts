import { db } from "../db";
import { apiKeys, attachments, comments, labels, projectMembers, projects, statuses, ticketActivity, ticketCounters, ticketLabels, ticketLinks, tickets, users } from "../db/schema";
import { ACTIVITY_ACTIONS, KEY_ACCESS_LEVELS, LINK_TYPES, PRIORITIES, SEARCH_SORT_COLUMNS, SEARCH_SORT_DIRECTIONS, STATUS_CATEGORIES } from "./constants";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type StatusCategory = (typeof STATUS_CATEGORIES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type SearchSortColumn = (typeof SEARCH_SORT_COLUMNS)[number];
export type SearchSortDirection = (typeof SEARCH_SORT_DIRECTIONS)[number];
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];
export type LinkType = (typeof LINK_TYPES)[number];
export type KeyAccess = (typeof KEY_ACCESS_LEVELS)[number];

export type Jsonified<T> = T extends Date ? string : T extends (infer U)[] ? Jsonified<U>[] : T extends object ? { [K in keyof T]: Jsonified<T[K]> } : T;

export type UserRow = typeof users.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type ProjectMemberRow = typeof projectMembers.$inferSelect;
export type StatusRow = typeof statuses.$inferSelect;
export type LabelRow = typeof labels.$inferSelect;
export type TicketRow = typeof tickets.$inferSelect;
export type TicketCounterRow = typeof ticketCounters.$inferSelect;
export type TicketLabelRow = typeof ticketLabels.$inferSelect;

export type ActivityInsert = typeof ticketActivity.$inferInsert;
export type ActivityRow = typeof ticketActivity.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;
export type TicketLinkRow = typeof ticketLinks.$inferSelect;
export type AttachmentRow = typeof attachments.$inferSelect;
export type ApiKeyRow = typeof apiKeys.$inferSelect;

export type Visibility = "public" | "private";

/** What the API is running on. `builtAt` is `null` for a local run. */
export type BuildInfo = {
  gitSha: string;
  builtAt: string | null;
  nodeVersion: string;
  postgresVersion: string | null;
  packages: { name: string; version: string | null }[];
};

export type User = Jsonified<UserRow>;
export type Project = Jsonified<ProjectRow>;
/** The number of a project's tickets in each status category. */
export type StatusCounts = Record<Status["category"], number>;
/** A ticket whose status is in the active category. */
export interface TicketInPlay {
  number: number;
  title: string;
  status: Pick<Status, "name" | "category">;
}
export type ProjectWithCount = Project & { openCount: number; isLocked: false; lastActivityAt: string | null; statusCounts: StatusCounts; ticketsInPlay: TicketInPlay[] };
/** The home page details of a project. `isLocked` is true for a private project the viewer cannot open. */
export type PublicProject = Pick<Project, "id" | "key" | "name" | "description"> & { openCount: number; isLocked: boolean; lastActivityAt?: string | null };
export type CurrentUser = Jsonified<Pick<UserRow, "id" | "name" | "email" | "avatarURL" | "createdAt">>;
export type ApiKey = Jsonified<Pick<ApiKeyRow, "id" | "name" | "access" | "lastUsedAt" | "createdAt">>;
export type CreatedApiKey = { key: string; apiKey: ApiKey };
export type Status = Jsonified<StatusRow>;
export type Label = Jsonified<LabelRow>;
/** A label with the number of tickets that carry it. */
export type LabelWithCount = Label & { ticketCount: number };
export type Ticket = Jsonified<TicketRow>;

export type ProjectMemberUser = Jsonified<Pick<UserRow, "id" | "name" | "avatarURL" | "createdAt" | "updatedAt">>;
export type ProjectMember = Jsonified<Omit<ProjectMemberRow, "projectID">> & { user: ProjectMemberUser };

export type ProjectDetail = Project & {
  statuses: Status[];
  labels: Label[];
  members: ProjectMember[];
};

export type TicketUser = Jsonified<Pick<UserRow, "id" | "name" | "avatarURL">>;

export type Comment = Jsonified<Pick<CommentRow, "id" | "ticketID" | "authorID" | "createdAt" | "editedAt">> & {
  body: string | null;
  isDeleted: boolean;
  author: TicketUser;
};

export type TicketActivity = Jsonified<Pick<ActivityRow, "id" | "ticketID" | "userID" | "fieldName" | "oldValue" | "newValue" | "createdAt">> & {
  action: ActivityAction;
  user: TicketUser;
  /** The key the write came through, or `null` when it came from the web app. */
  key: { name: string } | null;
};

export type ProjectActivity = TicketActivity & {
  ticket: { id: string; number: number; title: string };
};

export type GlobalActivity = ProjectActivity & {
  project: { key: string; isLocked: boolean };
};

/** The parts of a project an activity card needs to colour status and label chips and show member avatars. */
export type ActivityLookup = {
  statuses: Pick<Status, "id" | "category">[];
  labels: Pick<Label, "id" | "colour">[];
  members: { user: Pick<ProjectMemberUser, "id" | "avatarURL"> }[];
};

export type LinkedTicketRef = {
  id: string;
  number: number;
  title: string;
  projectKey: string;
  status: { name: string; category: StatusCategory };
  priority: Priority;
  assignee: TicketUser | null;
};

export type TicketLink = {
  id: string;
  linkType: LinkType;
  /**
   * Logical direction relative to the ticket whose detail page is being viewed.
   * Outgoing means the viewing ticket is the source (uses the canonical link
   * type label). Incoming means the viewing ticket is the target (the renderer
   * should pick the inverse label).
   */
  direction: "outgoing" | "incoming";
  /** The ticket on the other side of the link relative to the viewer. */
  ticket: LinkedTicketRef;
  createdAt: string;
};

export type MemberStats = {
  assignedOpen: number;
  assignedTotal: number;
  reported: number;
};

export type ProjectStats = {
  totalTickets: number;
  openTickets: number;
  closedTickets: number;
  lastActivityAt: string | null;
  byMember: Record<string, MemberStats>;
};

export type Attachment = Jsonified<
  Pick<AttachmentRow, "id" | "ticketID" | "commentID" | "uploaderID" | "filename" | "storageKey" | "contentHash" | "sizeBytes" | "width" | "height" | "mimeType" | "isImage" | "createdAt">
> & {
  url: string;
  uploader: TicketUser;
};

export type TicketSummary = Jsonified<Pick<TicketRow, "id" | "number" | "title" | "priority" | "position" | "statusID" | "createdAt" | "updatedAt">> & {
  labels: Label[];
  assignee: TicketUser | null;
};

export type TicketChild = Jsonified<Pick<TicketRow, "id" | "number" | "title" | "priority" | "statusID">> & {
  status: { id: string; name: string; category: StatusCategory };
  assignee: TicketUser | null;
};

/** A ticket in short form, for drawing every ticket of a project at once. */
export type TicketOutline = Jsonified<Pick<TicketRow, "number" | "title" | "priority" | "updatedAt">> & {
  status: { id: string; name: string; category: StatusCategory; position: number };
  labels: Pick<Label, "id" | "name" | "colour">[];
  /** Null when the ticket has no parent, or its parent is in the trash or hidden from the viewer. */
  parentNumber: number | null;
};

export type TicketDetail = Ticket & {
  status: Status;
  labels: Label[];
  reporter: TicketUser;
  assignee: TicketUser | null;
  parent: Pick<Ticket, "id" | "number" | "title"> | null;
  children: TicketChild[];
};

export type SearchHighlightPart = {
  text: string;
  highlighted: boolean;
};

export type SearchResult = Jsonified<Pick<TicketRow, "id" | "number" | "title" | "description" | "priority" | "visibility" | "createdAt" | "updatedAt">> & {
  project: Jsonified<Pick<ProjectRow, "id" | "key" | "name" | "visibility">>;
  status: Jsonified<Pick<StatusRow, "id" | "name" | "slug" | "category">>;
  assignee: TicketUser | null;
  labels: Jsonified<Pick<LabelRow, "id" | "name" | "colour">>[];
  highlights: {
    title: SearchHighlightPart[];
    description: SearchHighlightPart[];
  };
};

export type SearchFilterOptions = {
  projects: Jsonified<Pick<ProjectRow, "id" | "key" | "name" | "visibility">>[];
  statuses: Jsonified<Pick<StatusRow, "slug" | "name" | "category">>[];
  labels: Jsonified<Pick<LabelRow, "name" | "colour">>[];
  assignees: TicketUser[];
};

export type TicketFieldRef = { id: string; name: string };
export type TicketSnapshot = {
  id: string;
  number: number;
  title: string;
  description: string;
  priority: Priority;
  visibility: Visibility;
  status: TicketFieldRef;
  reporter: TicketFieldRef;
  assignee: TicketFieldRef | null;
  parent: TicketFieldRef | null;
  labels: TicketFieldRef[];
};

export type ActivityValue = {
  value?: string; // value fields
  id?: string; // any referenced entity (status/assignee/label/comment/attachment)
  name?: string; // frozen name
  body?: string; // comment_edited before/after
  excerpt?: string; // comment_added/deleted body preview
  number?: number; // link_added/removed partner ticket number
  title?: string; // link_added/removed partner ticket title
  ticketID?: string; // link_added/removed partner ticket id
  projectKey?: string; // link_added/removed partner ticket project key
  direction?: "outgoing" | "incoming"; // link_added/removed direction relative to the side this row lives on
  filename?: string; // attachment_added/removed
};

export type {
  CompactProject,
  CompactProjectDetail,
  CompactTicket,
  CompactTicketDetail,
  CompactSubticket,
  CompactTrashedTicket,
  CompactSearchPage,
  CompactComment,
  CompactActivity,
  CompactLink,
  CompactMember,
  CompactStatus,
  CompactLabel,
  CompactStats,
  CompactMemberStats,
  CompactAttachment,
} from "@issues/shared";
