<script lang="ts">
  import { resolve } from "$app/paths";
  import type { StatusGroup } from "$lib/overviewGroups";
  import StatusChip from "$lib/components/tickets/StatusChip.svelte";
  import TicketRow from "$lib/components/tickets/TicketRow.svelte";

  let { group, projectKey }: { group: StatusGroup; projectKey: string } = $props();

  const inPlay = $derived(group.status.category === "active");
</script>

<section class="group" aria-label={group.status.name}>
  <div class="group-head">
    <StatusChip name={group.status.name} category={group.status.category} />
    <span class="count">{group.tickets.length}</span>
  </div>

  {#if inPlay}
    <div class="lines">
      {#each group.tickets as ticket (ticket.number)}
        <TicketRow ticket={{ number: ticket.number, title: ticket.title, projectKey }} status={ticket.status} priority={ticket.priority} />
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
  }
</style>
