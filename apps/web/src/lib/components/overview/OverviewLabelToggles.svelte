<script lang="ts">
  import { resolve } from "$app/paths";
  import type { TicketOutline } from "@issues/api";
  import { overviewQuery, toggleLabel, type OverviewAddress } from "$lib/overviewAddress";

  let { tickets, address }: { tickets: TicketOutline[]; address: OverviewAddress } = $props();

  const labels = $derived.by(() => {
    const used: TicketOutline["labels"] = [];
    for (const ticket of tickets) {
      for (const label of ticket.labels) {
        if (!used.some(usedLabel => usedLabel.id === label.id)) used.push(label);
      }
    }
    return used.sort((first, second) => first.name.localeCompare(second.name, undefined, { sensitivity: "base" }));
  });
</script>

{#if labels.length > 0}
  <nav class="toggles" aria-label="Highlight">
    <span class="toggles-label">Highlight</span>
    {#each labels as label (label.id)}
      {@const chosen = address.label === label.name}
      <a
        class="toggle tinted"
        style:--tint={label.colour}
        href="{resolve('/overview')}{overviewQuery(toggleLabel(address, label.name))}"
        aria-current={chosen ? "true" : undefined}
        data-sveltekit-noscroll
        data-sveltekit-keepfocus
        data-sveltekit-replacestate
      >
        {label.name}
      </a>
    {/each}
  </nav>
{/if}

<style>
  .toggles {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    padding-inline: 0.5rem;
  }

  .toggles-label {
    margin-right: 0.35rem;
    color: var(--colour-muted);
    font-size: 0.8rem;
    font-weight: 500;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    padding: 0.2rem 0.45rem;
    border: 1px solid var(--tint-border);
    border-radius: var(--border-radius-inner);
    background: var(--tint-background);
    color: var(--tint-text);
    font-size: 0.7rem;
    font-weight: 700;
    line-height: 1.1;
    text-decoration: none;
    white-space: nowrap;

    &:hover {
      background: var(--tint-background-hover);
    }

    &[aria-current="true"] {
      border-color: var(--tint);
      background: var(--tint-background-selected);
      box-shadow: 0 0 0 1px var(--tint);
    }
  }
</style>
