<script lang="ts">
  import type { Status, TicketOutline } from "@issues/api";
  import { formatAbsolute, timeAgo } from "$lib/time";
  import LabelChip from "$lib/components/tickets/LabelChip.svelte";
  import PriorityChip from "$lib/components/tickets/PriorityChip.svelte";
  import StatusChip from "$lib/components/tickets/StatusChip.svelte";
  import StatusPicker from "$lib/components/tickets/StatusPicker.svelte";

  interface OverviewTicketRowProps {
    ticket: TicketOutline;
    projectKey: string;
    /** Where the key and title link to. */
    href: string;
    /** The project's statuses, offered by the status picker. */
    statuses?: Status[];
    /** Whether the viewer may change the ticket's status. */
    canEdit?: boolean;
    /** Saves the new status. Resolves false when the save fails, so the picker goes back to the old status. */
    onstatuschange?: (number: number, statusID: string) => Promise<boolean>;
  }

  let { ticket, projectKey, href, statuses = [], canEdit = false, onstatuschange }: OverviewTicketRowProps = $props();

  let statusID = $derived(ticket.status.id);
  let saving = $state(false);

  async function saveStatus(nextStatusID: string, previousStatusID: string) {
    if (saving || !onstatuschange) return;
    if (nextStatusID === previousStatusID) return;

    saving = true;
    const saved = await onstatuschange(ticket.number, nextStatusID);
    saving = false;
    if (!saved) statusID = previousStatusID;
  }
</script>

<div class="row" data-ticket={ticket.number}>
  <span class="status" data-status-ticket={ticket.number}>
    {#if canEdit}
      <StatusPicker
        {statuses}
        bind:value={statusID}
        disabled={saving}
        loading={saving}
        size="sm"
        ariaLabel="Status of {projectKey}-{ticket.number}"
        onselect={(nextStatusID, previousStatusID) => void saveStatus(nextStatusID, previousStatusID)}
      />
    {:else}
      <StatusChip name={ticket.status.name} category={ticket.status.category} />
    {/if}
  </span>
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the caller builds href from resolve() plus a query string -->
  <a class="open" {href} data-row-ticket={ticket.number} data-sveltekit-noscroll>
    <span class="key">{projectKey}-{ticket.number}</span>
    <span class="title">{ticket.title}</span>
  </a>
  <span class="meta">
    {#each ticket.labels as label (label.id)}
      <LabelChip name={label.name} colour={label.colour} />
    {/each}
    <PriorityChip priority={ticket.priority} variant="chip" />
    <time class="date" datetime={ticket.updatedAt} title={formatAbsolute(ticket.updatedAt)}>{timeAgo(ticket.updatedAt)}</time>
  </span>
</div>

<style>
  .row {
    display: grid;
    grid-template-columns: minmax(6.5rem, auto) minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    padding: 0.5rem;
    border-radius: var(--border-radius-inner);

    &:hover {
      background: var(--colour-bg-hover);
    }
  }

  .status {
    display: inline-flex;
    justify-self: start;
  }

  .open {
    display: grid;
    grid-template-columns: minmax(5rem, auto) minmax(0, 1fr);
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    color: inherit;
    text-decoration: none;

    &:hover .title {
      text-decoration: underline;
    }
  }

  .key {
    color: var(--accent-base);
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 700;
    white-space: nowrap;
  }

  .title {
    overflow: hidden;
    font-size: 0.9rem;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;

    & :global(.priority) {
      flex-shrink: 0;
      min-width: 5.25rem;
      justify-content: flex-start;
    }
  }

  .date {
    min-width: 6rem;
    color: var(--colour-muted);
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }

  @media (max-width: 40rem) {
    .row {
      grid-template-columns: auto minmax(0, 1fr);
    }

    .open {
      grid-template-columns: auto minmax(0, 1fr);
    }

    .meta {
      grid-column: 1 / -1;
      flex-wrap: wrap;
    }

    .date {
      min-width: 0;
      margin-left: auto;
    }
  }
</style>
