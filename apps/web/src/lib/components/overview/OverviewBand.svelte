<script lang="ts">
  import { resolve } from "$app/paths";
  import type { HomeProject } from "$lib/homeProjects";
  import { overviewQuery } from "$lib/overviewAddress";
  import { formatAbsolute, timeAgo } from "$lib/time";
  import StatusChip from "$lib/components/tickets/StatusChip.svelte";
  import StatusBar from "./StatusBar.svelte";

  /** `open` marks the project whose tickets show under its band. A closed band opens that project, and the open band steps back to all projects. */
  let { project, open = false }: { project: HomeProject; open?: boolean } = $props();

  const shownTicketCount = 2;
</script>

{#if "statusCounts" in project}
  {@const total = project.statusCounts.backlog + project.statusCounts.active + project.statusCounts.done + project.statusCounts.cancelled}
  {@const shownTickets = project.ticketsInPlay.slice(0, shownTicketCount)}
  {@const moreCount = project.ticketsInPlay.length - shownTickets.length}
  {#snippet details()}
    <span class="key">{project.key}</span>
    <span class="name">{project.name}</span>
    <span class="bar"><StatusBar counts={project.statusCounts} /></span>
    <span class="counts"><strong>{project.openCount}</strong> open of {total}</span>
    <span class="date" title={formatAbsolute(project.lastActivityAt)}>
      {#if project.lastActivityAt}Changed {timeAgo(project.lastActivityAt)}{:else}No changes{/if}
    </span>
    {#if !open && shownTickets.length > 0}
      <ul class="in-play">
        {#each shownTickets as ticket (ticket.number)}
          <li>
            <StatusChip name={ticket.status.name} category={ticket.status.category} />
            <span class="ticket-key">{project.key}-{ticket.number}</span>
            <span class="title">{ticket.title}</span>
          </li>
        {/each}
        {#if moreCount > 0}
          <li class="more">and {moreCount} more in play</li>
        {/if}
      </ul>
    {/if}
  {/snippet}

  {#if open}
    <a class="band open" style:view-transition-name="band-{project.key.toLowerCase()}" href={resolve("/overview")} aria-current="true" data-band={project.key} data-sveltekit-noscroll
      >{@render details()}</a
    >
  {:else}
    <a
      class="band"
      style:view-transition-name="band-{project.key.toLowerCase()}"
      href="{resolve('/overview')}{overviewQuery({ distance: 'project', projectKey: project.key, label: null, ticketNumber: null })}"
      data-band={project.key}
      data-sveltekit-noscroll>{@render details()}</a
    >
  {/if}
{:else}
  <section class="band locked" style:view-transition-name="band-{project.key.toLowerCase()}" aria-label={project.name}>
    <span class="name">{project.name}</span>
    <span class="counts"><strong>{project.openCount}</strong> open</span>
  </section>
{/if}

<style>
  .band {
    display: grid;
    grid-template-columns: 4.25rem minmax(0, 1fr) 12rem 7.5rem 7.5rem;
    grid-template-areas:
      "key name bar counts date"
      ". play play play play";
    align-items: center;
    gap: 0.35rem 1rem;
    padding: 0.85rem 0.75rem;
    border-radius: var(--border-radius-outer);
    color: inherit;
    text-decoration: none;
    scroll-margin-block: 0.5rem;
  }

  a.band:hover {
    background: var(--colour-bg-hover);
  }

  .band.open {
    position: sticky;
    top: 0;
    z-index: 5;
    border-radius: 0;
    background: var(--colour-bg);
    box-shadow: 0 1px 0 var(--colour-border);

    & .name {
      font-size: 1.6rem;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
  }

  .band.locked {
    grid-template-areas: "key name bar counts date";

    & .name {
      color: var(--colour-text-secondary);
    }
  }

  .key {
    grid-area: key;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: var(--accent-base);
  }

  .name {
    grid-area: name;
    overflow: hidden;
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: -0.01em;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .bar {
    grid-area: bar;
  }

  .counts {
    grid-area: counts;
    color: var(--colour-text-secondary);
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;

    & strong {
      color: var(--colour-text);
      font-weight: 700;
    }
  }

  .date {
    grid-area: date;
    color: var(--colour-muted);
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }

  .in-play {
    grid-area: play;
    display: grid;
    gap: 0.3rem;
    min-width: 0;
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--colour-text-secondary);
    font-size: 0.85rem;

    & li {
      display: flex;
      align-items: center;
      gap: 0.55rem;
      min-width: 0;
    }
  }

  .ticket-key {
    font-family: var(--font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .title {
    overflow: hidden;
    color: var(--colour-text);
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (max-width: 40rem) {
    .band {
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        "key name name"
        "bar bar bar"
        "counts counts date"
        "play play play";
      padding-inline: 0.5rem;
    }

    .band.locked {
      grid-template-areas: "key name counts";
    }

    .band.open .name {
      font-size: 1.35rem;
    }
  }
</style>
