// Load function for "/overview"
import { error } from "@sveltejs/kit";
import type { ProjectWithCount, PublicProject } from "@issues/api";
import { requireAuth } from "$lib/auth";
import { createClient } from "$lib/api/client";
import type { PageLoad } from "./$types";

export const load: PageLoad = async ({ fetch, parent, url }) => {
  const { user } = await parent();
  requireAuth(user, url);

  const res = await createClient(fetch).api.projects["with-counts"].$get();
  if (!res.ok) error(res.status, "Failed to load projects");
  const { projects }: { projects: (ProjectWithCount | PublicProject)[] } = await res.json();

  return { projects };
};
