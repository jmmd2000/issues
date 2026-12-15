import type { OnNavigate } from "@sveltejs/kit";
import { readOverviewAddress, type OverviewAddress } from "./overviewAddress";

/** A ticket that opens or closes in a step, so it morphs between its forms. */
export interface MorphingTicket {
  projectKey: string;
  ticketNumber: number;
}

const ticketTransitionName = "overview-ticket";

/** Whether a navigation between two overview addresses changes the distance, the open project or the open ticket. */
export function isOverviewStep(from: OverviewAddress, to: OverviewAddress): boolean {
  return from.distance !== to.distance || from.projectKey !== to.projectKey || from.ticketNumber !== to.ticketNumber;
}

/** The ticket that opens in a step, or else the one that closes. Null when no ticket opens or closes. */
export function morphingTicket(from: OverviewAddress, to: OverviewAddress): MorphingTicket | null {
  if (to.projectKey !== null && to.ticketNumber !== null) return { projectKey: to.projectKey, ticketNumber: to.ticketNumber };
  if (from.projectKey !== null && from.ticketNumber !== null) return { projectKey: from.projectKey, ticketNumber: from.ticketNumber };
  return null;
}

/** Gives the ticket's element on the page, in whatever form it has now, the transition name. Returns that element. */
function nameTicket(ticket: MorphingTicket): HTMLElement | null {
  const project = document.getElementById(`project-${ticket.projectKey}`);
  const element = project?.querySelector<HTMLElement>(`[data-open-ticket="${ticket.ticketNumber}"], [data-ticket="${ticket.ticketNumber}"]`) ?? null;
  if (element) element.style.viewTransitionName = ticketTransitionName;
  return element;
}

/**
 * Morphs the overview from one distance to the next with a view transition. Bands carry their own
 * transition names. The ticket that opens or closes gets a name for the length of the step only, so
 * no two elements share it. Does nothing in a browser without view transitions, with reduced motion
 * set, or when the step stays at the same distance.
 * @param navigation The navigation from SvelteKit's `onNavigate`
 * @param overviewPath The overview's path, from `resolve("/overview")`
 * @returns A promise SvelteKit waits on before it updates the page, or nothing to update at once
 */
export function morphOverview(navigation: OnNavigate, overviewPath: string): Promise<void> | undefined {
  if (!document.startViewTransition) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (!navigation.from || !navigation.to) return;
  if (navigation.from.url.pathname !== overviewPath || navigation.to.url.pathname !== overviewPath) return;

  const from = readOverviewAddress(navigation.from.url.searchParams);
  const to = readOverviewAddress(navigation.to.url.searchParams);
  if (!isOverviewStep(from, to)) return;

  const ticket = morphingTicket(from, to);
  const named: HTMLElement[] = [];
  if (ticket) {
    const before = nameTicket(ticket);
    if (before) named.push(before);
  }

  return new Promise(startUpdate => {
    const transition = document.startViewTransition(async () => {
      startUpdate();
      try {
        await navigation.complete;
      } catch {
        return;
      }
      if (!ticket) return;
      for (const element of named) element.style.viewTransitionName = "";
      const after = nameTicket(ticket);
      if (after) named.push(after);
    });
    void transition.finished.finally(() => {
      for (const element of named) element.style.viewTransitionName = "";
    });
  });
}
