<script lang="ts">
  import type { StatusCounts } from "@issues/api";

  let { counts }: { counts: StatusCounts } = $props();

  const categories = ["backlog", "active", "done", "cancelled"] as const;

  const colours: Record<keyof StatusCounts, string> = {
    backlog: "var(--colour-status-backlog)",
    active: "var(--colour-status-active)",
    done: "var(--colour-status-done)",
    cancelled: "var(--colour-status-cancelled)",
  };

  const segments = $derived(categories.filter(category => counts[category] > 0));
  const label = $derived(categories.map(category => `${counts[category]} ${category}`).join(", "));
</script>

<span class="status-bar" role="img" aria-label={label}>
  {#each segments as category (category)}
    <span class="segment" style:--tint={colours[category]} style:--share={counts[category]}></span>
  {/each}
</span>

<style>
  .status-bar {
    display: flex;
    gap: 2px;
    height: 8px;
  }

  .segment {
    flex: var(--share) 1 0px;
    min-width: 3px;
    border-radius: 999px;
    background: color-mix(in oklab, var(--tint) 60%, var(--colour-paper) 40%);
  }
</style>
