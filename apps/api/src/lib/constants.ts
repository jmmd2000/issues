export { PRIORITIES, STATUS_CATEGORIES, LINK_TYPES, ACTIVITY_ACTIONS, VISIBILITIES, KEY_ACCESS_LEVELS } from "@issues/shared";

export const SEARCH_SORT_COLUMNS = ["relevance", "updatedAt", "createdAt", "title"] as const;
export const SEARCH_SORT_DIRECTIONS = ["asc", "desc"] as const;
