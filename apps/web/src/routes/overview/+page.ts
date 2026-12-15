// Load function for "/overview"
import { error } from "@sveltejs/kit";
import type { ProjectWithCount, PublicProject, TicketOutline } from "@issues/api";
import { requireAuth } from "$lib/auth";
import { createClient } from "$lib/api/client";
import type { PageLoad } from "./$types";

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

  const outlineRes = await client.api.projects[":key"].tickets.outline.$get({ param: { key: openable.key } });
  if (!outlineRes.ok) return { projects, openProject: null };
  const { tickets }: { tickets: TicketOutline[] } = await outlineRes.json();

  return { projects, openProject: { key: openable.key, tickets } };
};
