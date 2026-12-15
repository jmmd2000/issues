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

/**
 * The tickets to keep lit while one ticket is pointed at: the ticket itself, its parent and the parent's
 * other subtickets, and its own subtickets. Returns null when the ticket has no parent and no subtickets,
 * so nothing fades.
 */
export function ticketFamily(tickets: TicketOutline[], number: number): Set<number> | null {
  const ticket = tickets.find(candidate => candidate.number === number);
  if (!ticket) return null;

  const subtickets = tickets.filter(candidate => candidate.parentNumber === number);
  if (ticket.parentNumber === null && subtickets.length === 0) return null;

  const family = new Set<number>([number]);
  for (const subticket of subtickets) family.add(subticket.number);

  const parentNumber = ticket.parentNumber;
  if (parentNumber === null) return family;

  family.add(parentNumber);
  for (const candidate of tickets) {
    if (candidate.parentNumber === parentNumber) family.add(candidate.number);
  }
  return family;
}
