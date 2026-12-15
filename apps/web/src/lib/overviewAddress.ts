/** How close the overview is: every project, or one project's tickets. */
export type OverviewDistance = "projects" | "project";

/** Where the user is on the overview, as the URL holds it. */
export interface OverviewAddress {
  distance: OverviewDistance;
  projectKey: string | null;
}

/** The address at the distance of all projects. */
export const allProjects: OverviewAddress = { distance: "projects", projectKey: null };

/** Reads the overview address from a URL's query. An empty or missing `project` means all projects. */
export function readOverviewAddress(searchParams: URLSearchParams): OverviewAddress {
  const projectKey = searchParams.get("project");
  if (!projectKey) return allProjects;
  return { distance: "project", projectKey };
}

/** Builds the query string for an address, to follow `resolve("/overview")`. All projects has no query. */
export function overviewQuery(address: OverviewAddress): string {
  if (address.distance === "projects" || !address.projectKey) return "";
  return `?project=${encodeURIComponent(address.projectKey)}`;
}

/** Returns the address one distance further out. All projects is the furthest distance. */
export function stepBack(address: OverviewAddress): OverviewAddress {
  if (address.distance === "project") return allProjects;
  return address;
}
