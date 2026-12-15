import type { StatusCategory, TicketOutline } from "@issues/api";

export interface StatusGroup {
  status: TicketOutline["status"];
  tickets: TicketOutline[];
}

const categoryOrder: StatusCategory[] = ["active", "backlog", "done", "cancelled"];

function isClosed(ticket: TicketOutline) {
  return ticket.status.category === "done" || ticket.status.category === "cancelled";
}

function compareStatuses(first: TicketOutline["status"], second: TicketOutline["status"]) {
  const categoryDifference = categoryOrder.indexOf(first.category) - categoryOrder.indexOf(second.category);
  if (categoryDifference !== 0) return categoryDifference;
  return first.position - second.position;
}

/**
 * Puts a project's tickets into one group per status. Groups run active, backlog, done, then cancelled,
 * and by the project's status order inside each category. Statuses with no tickets get no group.
 * Open tickets come lowest number first, and closed tickets newest number first.
 */
export function statusGroups(tickets: TicketOutline[]): StatusGroup[] {
  const groupsByStatusID = new Map<string, StatusGroup>();
  for (const ticket of tickets) {
    const group = groupsByStatusID.get(ticket.status.id);
    if (group) {
      group.tickets.push(ticket);
    } else {
      groupsByStatusID.set(ticket.status.id, { status: ticket.status, tickets: [ticket] });
    }
  }

  const groups = [...groupsByStatusID.values()].sort((first, second) => compareStatuses(first.status, second.status));
  return groups.map(group => ({
    status: group.status,
    tickets: [...group.tickets].sort((first, second) => (isClosed(first) ? second.number - first.number : first.number - second.number)),
  }));
}
