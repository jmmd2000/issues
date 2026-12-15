/** The views the home page toggles between. */
export type HomeViewName = "list" | "overview";

/** The cookie that holds the view last chosen with the toggle. */
export const homeViewCookieName = "home_view";

const oneYearInSeconds = 60 * 60 * 24 * 365;

/** The `document.cookie` string that stores the chosen view for a year. */
export function homeViewCookie(view: HomeViewName): string {
  return `${homeViewCookieName}=${view}; path=/; max-age=${oneYearInSeconds}; SameSite=Lax`;
}
