<script lang="ts">
  import { resolve } from "$app/paths";
  import type { TicketOutline } from "@issues/api";
  import type { StatusGroup } from "$lib/overviewGroups";
  import PriorityChip from "$lib/components/tickets/PriorityChip.svelte";
  import StatusChip from "$lib/components/tickets/StatusChip.svelte";
  import TicketRow from "$lib/components/tickets/TicketRow.svelte";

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
  }

  let { group, projectKey, pointedTicket = null, pointedParent = null, litNumbers = null, highlightLabel = null, onpoint }: OverviewGroupProps = $props();

  const inPlay = $derived(group.status.category === "active");
  const readoutTicket = $derived(pointedTicket?.status.id === group.status.id ? pointedTicket : null);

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

  {#if inPlay}
    <div class="lines">
      {#each group.tickets as ticket (ticket.number)}
        <div class="line" data-fade={isFaded(ticket) ? "true" : undefined}>
          <TicketRow ticket={{ number: ticket.number, title: ticket.title, projectKey }} status={ticket.status} priority={ticket.priority} />
        </div>
      {/each}
    </div>
  {:else}
    <div class="cells">
      {#each group.tickets as ticket (ticket.number)}
        <a
          class="cell tinted"
          style:--tint={`var(--colour-status-${ticket.status.category})`}
          href={resolve("/projects/[key]/tickets/[num]", { key: projectKey, num: String(ticket.number) })}
          aria-label="{projectKey}-{ticket.number}, {ticket.title}, {ticket.status.name}"
          data-fade={isFaded(ticket) ? "true" : undefined}
          data-lit={isLit(ticket.number) ? "true" : undefined}
          data-hovered={pointedTicket?.number === ticket.number ? "true" : undefined}
          onpointerenter={event => pointWithPointer(event, ticket.number)}
          onpointerleave={() => onpoint?.(null)}
          onfocus={() => onpoint?.(ticket.number)}
          onblur={() => onpoint?.(null)}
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
  .cell {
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
