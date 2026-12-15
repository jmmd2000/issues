// Load function for "/overview"
import { error, redirect } from "@sveltejs/kit";
import type { Attachment, Comment, ProjectDetail, ProjectWithCount, PublicProject, TicketActivity, TicketDetail, TicketLink, TicketOutline } from "@issues/api";
import { resolve } from "$app/paths";
import { requireAuth } from "$lib/auth";
import { createClient } from "$lib/api/client";
import { overviewQuery, readTicketNumber, type OverviewDistance } from "$lib/overviewAddress";
import type { PageLoad } from "./$types";

type Client = ReturnType<typeof createClient>;

/** Everything the ticket open in full shows, apart from its project. */
interface OpenTicketParts {
  ticket: TicketDetail;
  comments: Comment[];
  activity: TicketActivity[];
  links: TicketLink[];
  attachments: Attachment[];
}

/** The open project's details, or null when they fail to load. */
async function loadProjectDetail(client: Client, key: string): Promise<ProjectDetail | null> {
  try {
    const res = await client.api.projects[":key"].$get({ param: { key } });
    if (!res.ok) return null;
    const { project }: { project: ProjectDetail } = await res.json();
    return project;
  } catch {
    return null;
  }
}

/** The ticket open in full with its comments, activity, links and attachments, as the ticket page loads them. Null when any of them fails to load. */
async function loadOpenTicket(client: Client, key: string, ticketNumber: number): Promise<OpenTicketParts | null> {
  const api = client.api.projects[":key"].tickets[":num"];
  const param = { key, num: String(ticketNumber) };
  try {
    const [ticketRes, commentsRes, activityRes, linksRes, attachmentsRes] = await Promise.all([
      api.$get({ param }),
      api.comments.$get({ param }),
      api.activity.$get({ param }),
      api.links.$get({ param }),
      api.attachments.$get({ param }),
    ]);
    if (!ticketRes.ok || !commentsRes.ok || !activityRes.ok || !linksRes.ok || !attachmentsRes.ok) return null;

    const { ticket }: { ticket: TicketDetail } = await ticketRes.json();
    const { comments }: { comments: Comment[] } = await commentsRes.json();
    const { activity }: { activity: TicketActivity[] } = await activityRes.json();
    const { links }: { links: TicketLink[] } = await linksRes.json();
    const { attachments }: { attachments: Attachment[] } = await attachmentsRes.json();
    return { ticket, comments, activity, links, attachments };
  } catch {
    return null;
  }
}

/** Reads the open project's distance. A valid ticket number opens that ticket in full. */
function readDistance(url: URL, ticketNumber: number | null): Exclude<OverviewDistance, "projects"> {
  if (ticketNumber !== null) return "ticket";
  if (url.searchParams.get("distance") === "tickets") return "tickets";
  return "project";
}

export const load: PageLoad = async ({ fetch, parent, url }) => {
  const { user } = await parent();
  requireAuth(user, url);

  const client = createClient(fetch);
  const res = await client.api.projects["with-counts"].$get();
  if (!res.ok) error(res.status, "Failed to load projects");
  const { projects }: { projects: (ProjectWithCount | PublicProject)[] } = await res.json();

  const openKey = url.searchParams.get("project");
  const openable = projects.find(project => project.key === openKey && "statusCounts" in project);
  if (!openable) return { projects, openProject: null };

  const ticketNumber = readTicketNumber(url.searchParams.get("ticket"));
  const distance = readDistance(url, ticketNumber);
  // The project distance draws cells only, so it needs no statuses or members.
  const [outlineRes, projectDetail, openTicketParts] = await Promise.all([
    client.api.projects[":key"].tickets.outline.$get({ param: { key: openable.key } }),
    distance === "project" ? null : loadProjectDetail(client, openable.key),
    ticketNumber === null ? null : loadOpenTicket(client, openable.key, ticketNumber),
  ]);
  if (!outlineRes.ok) return { projects, openProject: null };
  const { tickets }: { tickets: TicketOutline[] } = await outlineRes.json();

  let openTicket: (OpenTicketParts & { project: ProjectDetail }) | null = null;
  if (distance === "ticket") {
    const visible = tickets.some(ticket => ticket.number === ticketNumber);
    if (!visible || !projectDetail || !openTicketParts) {
      // Reading the label here only, so a label change at any other distance does not rerun this load.
      const ticketsAddress = { distance: "tickets" as const, projectKey: openable.key, label: url.searchParams.get("label") || null, ticketNumber: null };
      redirect(307, `${resolve("/overview")}${overviewQuery(ticketsAddress)}`);
    }
    openTicket = { ...openTicketParts, project: projectDetail };
  }

  const canEdit = projectDetail?.members.some(member => member.userID === user.id) ?? false;
  const statuses = projectDetail?.statuses ?? [];

  return { projects, openProject: { key: openable.key, distance, tickets, canEdit, statuses, openTicket } };
};
