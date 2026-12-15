/** How close the overview is: every project, one project's tickets as cells, one project's tickets as rows, or one ticket in full. */
export type OverviewDistance = "projects" | "project" | "tickets" | "ticket";

/** Where the user is on the overview, as the URL holds it. */
export interface OverviewAddress {
  distance: OverviewDistance;
  projectKey: string | null;
  /** The label whose tickets stay at full strength in the open project. */
  label: string | null;
  /** The number of the ticket open in full. Null at every distance but the ticket distance. */
  ticketNumber: number | null;
}

/** The address at the distance of all projects. */
export const allProjects: OverviewAddress = { distance: "projects", projectKey: null, label: null, ticketNumber: null };

/** Reads a ticket number from the `ticket` query value, or null when it is not a positive whole number. */
export function readTicketNumber(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return number;
}

/**
 * Reads the overview address from a URL's query. An empty or missing `project` means all projects, which has no label.
 * `ticket` and `distance=tickets` count only when a project is set, and a valid `ticket` wins over `distance`.
 */
export function readOverviewAddress(searchParams: URLSearchParams): OverviewAddress {
  const projectKey = searchParams.get("project");
  if (!projectKey) return allProjects;
  const label = searchParams.get("label") || null;

  const ticketNumber = readTicketNumber(searchParams.get("ticket"));
  if (ticketNumber !== null) return { distance: "ticket", projectKey, label, ticketNumber };

  const distance = searchParams.get("distance") === "tickets" ? "tickets" : "project";
  return { distance, projectKey, label, ticketNumber: null };
}

/** Builds the query string for an address, to follow `resolve("/overview")`. All projects has no query. */
export function overviewQuery(address: OverviewAddress): string {
  if (address.distance === "projects" || !address.projectKey) return "";
  const params = new URLSearchParams({ project: address.projectKey });
  if (address.distance === "tickets") params.set("distance", "tickets");
  if (address.distance === "ticket" && address.ticketNumber !== null) params.set("ticket", String(address.ticketNumber));
  if (address.label) params.set("label", address.label);
  return `?${params.toString()}`;
}

/**
 * Returns the address one distance further out. The label stays until all projects, which is the furthest distance.
 * Only the ticket distance keeps a ticket number.
 */
export function stepBack(address: OverviewAddress): OverviewAddress {
  if (address.distance === "ticket") return { ...address, distance: "tickets", ticketNumber: null };
  if (address.distance === "tickets") return { ...address, distance: "project" };
  if (address.distance === "project") return allProjects;
  return address;
}

/** Returns the address with the label chosen, or cleared when it is already the chosen one. */
export function toggleLabel(address: OverviewAddress, label: string): OverviewAddress {
  return { ...address, label: address.label === label ? null : label };
}
