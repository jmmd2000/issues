<script lang="ts">
  import { resolve } from "$app/paths";
  import type { Snippet } from "svelte";
  import type { Status, TicketOutline } from "@issues/api";
  import { overviewQuery, type OverviewDistance } from "$lib/overviewAddress";
  import type { StatusGroup } from "$lib/overviewGroups";
  import CrossedOffText from "$lib/components/tickets/CrossedOffText.svelte";
  import PriorityChip from "$lib/components/tickets/PriorityChip.svelte";
  import StatusChip from "$lib/components/tickets/StatusChip.svelte";
  import TicketRow from "$lib/components/tickets/TicketRow.svelte";
  import OverviewTicketRow from "./OverviewTicketRow.svelte";

  interface OverviewGroupProps {
    group: StatusGroup;
    projectKey: string;
    /** The ticket whose cell the pointer or focus is on, in any group. */
    pointedTicket?: TicketOutline | null;
    /** The pointed ticket's parent, when it has one. */
    pointedParent?: TicketOutline | null;
    /** The tickets that stay at full strength while a cell is pointed at. Null fades nothing. */
    litNumbers?: Set<number> | null;
    /** The label chosen in the label toggles. Tickets without it fade. */
    highlightLabel?: string | null;
    onpoint?: (number: number | null) => void;
    /**
     * The project distance draws cells and lines. The tickets distance draws rows for open tickets and lines for closed ones.
     * The ticket distance draws the group holding the open ticket as lines around it, and any other group as at the project distance.
     */
    distance?: Exclude<OverviewDistance, "projects">;
    /** The number of the ticket open in full at the ticket distance. */
    openTicketNumber?: number | null;
    /** The ticket open in full, drawn in its place when this group holds it. */
    openTicket?: Snippet;
    /** The project's statuses, for the status picker at the tickets distance. */
    statuses?: Status[];
    /** Whether the viewer may change a ticket's status at the tickets distance. */
    canEdit?: boolean;
    onstatuschange?: (number: number, statusID: string) => Promise<boolean>;
  }

  let {
    group,
    projectKey,
    pointedTicket = null,
    pointedParent = null,
    litNumbers = null,
    highlightLabel = null,
    onpoint,
    distance = "project",
    openTicketNumber = null,
    openTicket,
    statuses = [],
    canEdit = false,
    onstatuschange,
  }: OverviewGroupProps = $props();

  const inPlay = $derived(group.status.category === "active");
  const closed = $derived(group.status.category === "done" || group.status.category === "cancelled");
  const readoutTicket = $derived(pointedTicket?.status.id === group.status.id ? pointedTicket : null);
  const holdsOpenTicket = $derived(distance === "ticket" && group.tickets.some(ticket => ticket.number === openTicketNumber));

  function isClosed(ticket: TicketOutline) {
    return ticket.status.category === "done" || ticket.status.category === "cancelled";
  }

  /** The overview query with this ticket open in full, keeping the chosen label. */
  function openTicketQuery(number: number) {
    return overviewQuery({ distance: "ticket", projectKey, label: highlightLabel, ticketNumber: number });
  }

  function isLit(number: number) {
    return litNumbers?.has(number) ?? false;
  }

  function isFaded(ticket: TicketOutline) {
    if (litNumbers !== null && !litNumbers.has(ticket.number)) return true;
    if (highlightLabel === null) return false;
    return !ticket.labels.some(label => label.name === highlightLabel);
  }

  function pointWithPointer(event: PointerEvent, number: number) {
    if (event.pointerType === "touch") return;
    onpoint?.(number);
  }
</script>

{#snippet ticketLine(ticket: TicketOutline)}
  <div class="line" data-fade={isFaded(ticket) ? "true" : undefined} data-ticket={ticket.number} data-sveltekit-noscroll>
    <TicketRow ticket={{ number: ticket.number, title: ticket.title, projectKey }} status={ticket.status} priority={ticket.priority} href="{resolve('/overview')}{openTicketQuery(ticket.number)}" />
  </div>
{/snippet}

{#snippet closedLine(ticket: TicketOutline)}
  <a
    class="closed-line"
    href="{resolve('/overview')}{openTicketQuery(ticket.number)}"
    data-fade={isFaded(ticket) ? "true" : undefined}
    data-closed-ticket={ticket.number}
    data-ticket={ticket.number}
    data-sveltekit-noscroll
  >
    <span class="key">{projectKey}-{ticket.number}</span>
    <span class="title"><CrossedOffText crossed>{ticket.title}</CrossedOffText></span>
    {#if ticket.status.category === "cancelled"}
      <StatusChip name={ticket.status.name} category="cancelled" />
    {/if}
  </a>
{/snippet}

<section class="group" aria-label={group.status.name}>
  <div class="group-head">
    <StatusChip name={group.status.name} category={group.status.category} />
    <span class="count">{group.tickets.length}</span>
    {#if readoutTicket}
      <span class="readout" aria-hidden="true">
        <span class="key">{projectKey}-{readoutTicket.number}</span>
        <span class="title">{readoutTicket.title}</span>
        <PriorityChip priority={readoutTicket.priority} />
        {#if pointedParent}
          <span class="parent">{pointedParent.title}</span>
        {/if}
      </span>
    {/if}
  </div>

  {#if holdsOpenTicket}
    <div class="lines">
      {#each group.tickets as ticket (ticket.number)}
        {#if ticket.number === openTicketNumber}
          {@render openTicket?.()}
        {:else if isClosed(ticket)}
          {@render closedLine(ticket)}
        {:else}
          {@render ticketLine(ticket)}
        {/if}
      {/each}
    </div>
  {:else if distance === "tickets" && closed}
    <div class="closed-lines" data-columns={group.tickets.length > 6 ? "2" : undefined}>
      {#each group.tickets as ticket (ticket.number)}
        {@render closedLine(ticket)}
      {/each}
    </div>
  {:else if distance === "tickets"}
    <div class="lines">
      {#each group.tickets as ticket (ticket.number)}
        <div class="line" data-fade={isFaded(ticket) ? "true" : undefined} data-ticket={ticket.number}>
          <OverviewTicketRow {ticket} {projectKey} href="{resolve('/overview')}{openTicketQuery(ticket.number)}" {statuses} {canEdit} {onstatuschange} />
        </div>
      {/each}
    </div>
  {:else if inPlay}
    <div class="lines">
      {#each group.tickets as ticket (ticket.number)}
        {@render ticketLine(ticket)}
      {/each}
    </div>
  {:else}
    <div class="cells">
      {#each group.tickets as ticket (ticket.number)}
        <a
          class="cell tinted"
          data-ticket={ticket.number}
          style:--tint={`var(--colour-status-${ticket.status.category})`}
          href="{resolve('/overview')}{openTicketQuery(ticket.number)}"
          aria-label="{projectKey}-{ticket.number}, {ticket.title}, {ticket.status.name}"
          data-fade={isFaded(ticket) ? "true" : undefined}
          data-lit={isLit(ticket.number) ? "true" : undefined}
          data-hovered={pointedTicket?.number === ticket.number ? "true" : undefined}
          onpointerenter={event => pointWithPointer(event, ticket.number)}
          onpointerleave={() => onpoint?.(null)}
          onfocus={() => onpoint?.(ticket.number)}
          onblur={() => onpoint?.(null)}
          data-sveltekit-noscroll
        >
          {ticket.number}
        </a>
      {/each}
    </div>
  {/if}
</section>

<style>
  .group {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;
    min-width: 0;
  }

  .group-head {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    min-height: 1.9rem;
    padding-inline: 0.5rem;
  }

  .count {
    color: var(--colour-muted);
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }

  .readout {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 0.55rem;
    min-width: 0;
    margin-left: 0.5rem;
    font-size: 0.85rem;
    line-height: 1.25;
    white-space: nowrap;

    & .key {
      flex-shrink: 0;
      color: var(--accent-base);
      font-family: var(--font-mono);
      font-size: 0.7rem;
      font-weight: 700;
    }

    & .title {
      min-width: 0;
      overflow: hidden;
      font-weight: 600;
      text-overflow: ellipsis;
    }

    & :global(.priority) {
      flex-shrink: 0;
    }

    & .parent {
      min-width: 0;
      overflow: hidden;
      color: var(--colour-text-secondary);
      text-overflow: ellipsis;
    }
  }

  .line,
  .cell,
  .closed-line {
    transition: opacity var(--motion-fast) var(--ease-out-quart);

    &[data-fade="true"] {
      opacity: 0.25;
    }
  }

  .line {
    min-width: 0;
  }

  .lines {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .closed-lines {
    display: grid;
    gap: 2px;
    min-width: 0;

    @media (min-width: 50rem) {
      &[data-columns="2"] {
        display: block;
        column-count: 2;
        column-gap: 2rem;
      }
    }
  }

  .closed-line {
    display: grid;
    grid-template-columns: minmax(5rem, auto) minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    padding: 0.4rem 0.5rem;
    border-radius: var(--border-radius-inner);
    color: inherit;
    text-decoration: none;
    break-inside: avoid;

    &:hover {
      background: var(--colour-bg-hover);
    }

    & .key {
      color: var(--accent-base);
      font-family: var(--font-mono);
      font-size: 0.7rem;
      font-weight: 700;
      white-space: nowrap;
    }

    & .title {
      overflow: hidden;
      font-size: 0.9rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .cells {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    padding-inline: 0.5rem;
  }

  .cell {
    display: grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    border: 1px solid var(--tint-border);
    border-radius: var(--border-radius-inner);
    background: var(--tint-background);
    color: var(--tint-text);
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 700;
    text-decoration: none;

    &:hover {
      background: var(--tint-background-selected);
    }

    &[data-lit="true"] {
      border-color: var(--tint);
    }

    &[data-hovered="true"] {
      background: var(--tint-background-selected);
      box-shadow: 0 0 0 2px var(--tint);
    }
  }
</style>
