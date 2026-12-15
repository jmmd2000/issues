import type { ProjectSort } from "./homeProjects";

export interface HomeView {
  query: string;
  sort: ProjectSort;
}

/**
 * The filter and sort the project list and the overview share, so they stay the same when switching views.
 * Only browser event handlers write it, so the server render always uses the defaults and no user's choice
 * reaches another user.
 */
export const homeView: HomeView = $state({ query: "", sort: "recent" });
