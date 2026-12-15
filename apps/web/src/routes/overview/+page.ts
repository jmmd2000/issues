// Load function for "/overview"
import { error } from "@sveltejs/kit";
import type { ProjectDetail, ProjectWithCount, PublicProject, TicketOutline } from "@issues/api";
import { requireAuth } from "$lib/auth";
import { createClient } from "$lib/api/client";
import type { OverviewDistance } from "$lib/overviewAddress";
import type { PageLoad } from "./$types";

/** The open project's details, or null when they fail to load. */
async function loadProjectDetail(client: ReturnType<typeof createClient>, key: string): Promise<ProjectDetail | null> {
  try {
    const res = await client.api.projects[":key"].$get({ param: { key } });
    if (!res.ok) return null;
    const { project }: { project: ProjectDetail } = await res.json();
    return project;
  } catch {
    return null;
  }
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

  const distance: OverviewDistance = url.searchParams.get("distance") === "tickets" ? "tickets" : "project";
  // The project distance draws cells only, so it needs no statuses or members.
  const [outlineRes, projectDetail] = await Promise.all([
    client.api.projects[":key"].tickets.outline.$get({ param: { key: openable.key } }),
    distance === "tickets" ? loadProjectDetail(client, openable.key) : null,
  ]);
  if (!outlineRes.ok) return { projects, openProject: null };
  const { tickets }: { tickets: TicketOutline[] } = await outlineRes.json();

  const canEdit = projectDetail?.members.some(member => member.userID === user.id) ?? false;
  const statuses = projectDetail?.statuses ?? [];

  return { projects, openProject: { key: openable.key, distance, tickets, canEdit, statuses } };
};
