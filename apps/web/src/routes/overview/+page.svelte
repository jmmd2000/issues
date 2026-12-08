<script lang="ts">
  import type { PageProps } from "./$types";
  import { sortProjects } from "$lib/homeProjects";
  import OverviewBand from "$lib/components/overview/OverviewBand.svelte";

  let { data }: PageProps = $props();

  const projects = $derived(sortProjects(data.projects, "recent"));
</script>

<svelte:head>
  <title>Overview · Issues</title>
</svelte:head>

<div class="overview">
  <h1>Overview</h1>

  {#if projects.length === 0}
    <p class="empty">No projects yet.</p>
  {:else}
    <div class="project-list">
      {#each projects as project (project.id)}
        <OverviewBand {project} />
      {/each}
    </div>
  {/if}
</div>

<style>
  .overview {
    width: min(100%, 70rem);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }

  h1 {
    font-size: 1.3em;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.2;
  }

  .project-list {
    display: grid;
    gap: 0.25rem;
  }

  .empty {
    color: var(--colour-muted);
  }
</style>
