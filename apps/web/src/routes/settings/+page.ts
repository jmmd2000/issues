// Load function for the per-user account settings page
import type { PageLoad } from "./$types";
import { requireAuth } from "$lib/auth";
import { createClient } from "$lib/api/client";
import type { ApiKey, BuildInfo } from "@issues/api";

export const load: PageLoad = async ({ parent, url, fetch }) => {
  const { user } = await parent();
  requireAuth(user, url);

  const api = createClient(fetch);

  const keysRes = await api.api.keys.$get();
  const keysData = keysRes.ok ? ((await keysRes.json()) as { apiKeys: ApiKey[] }) : { apiKeys: [] };

  const buildRes = await api.api.build.$get().catch(() => null);
  const apiBuild = buildRes && buildRes.ok ? ((await buildRes.json()) as { build: BuildInfo }).build : null;

  return { user, apiKeys: keysData.apiKeys, apiBuild };
};
