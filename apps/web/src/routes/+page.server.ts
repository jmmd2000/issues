// Server load for "/": opens the overview when the visitor last chose it with the home page toggle.
import { redirect } from "@sveltejs/kit";
import { resolve } from "$app/paths";
import { homeViewCookieName } from "$lib/homeViewCookie";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = ({ cookies }) => {
  const signedIn = cookies.get("session_id") !== undefined;
  if (signedIn && cookies.get(homeViewCookieName) === "overview") redirect(307, resolve("/overview"));
  return {};
};
