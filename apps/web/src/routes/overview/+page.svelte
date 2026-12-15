<script lang="ts">
  import { afterNavigate } from "$app/navigation";
  import type { PageProps } from "./$types";
  import { sortProjects } from "$lib/homeProjects";
  import { statusGroups } from "$lib/overviewGroups";
  import OverviewBand from "$lib/components/overview/OverviewBand.svelte";
  import OverviewGroup from "$lib/components/overview/OverviewGroup.svelte";

  let { data }: PageProps = $props();

  const projects = $derived(sortProjects(data.projects, "recent"));
  const openGroups = $derived(data.openProject ? statusGroups(data.openProject.tickets) : []);

  afterNavigate(() => {
    if (!data.openProject) return;
    document.getElementById(`project-${data.openProject.key}`)?.scrollIntoView({ block: "start" });
  });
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
        {@const open = data.openProject?.key === project.key}
        <div class="project" id="project-{project.key}">
          <OverviewBand {project} {open} />
          {#if open}
            <div class="groups">
              {#each openGroups as group (group.status.id)}
                <OverviewGroup {group} projectKey={project.key} />
              {/each}
              {#if openGroups.length === 0}
                <p class="empty">No tickets yet.</p>
              {/if}
            </div>
          {/if}
        </div>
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

  .project {
    min-width: 0;
  }

  .groups {
    display: grid;
    gap: 2rem;
    padding: 1.5rem 0.25rem 1.5rem;
  }

  .empty {
    color: var(--colour-muted);
  }
</style>
