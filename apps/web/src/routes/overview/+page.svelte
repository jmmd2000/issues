<script lang="ts">
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import type { AfterNavigate } from "@sveltejs/kit";
  import type { PageProps } from "./$types";
  import { sortProjects } from "$lib/homeProjects";
  import { allProjects, overviewQuery, readOverviewAddress, stepBack, type OverviewAddress, type OverviewDistance } from "$lib/overviewAddress";
  import OverviewBand from "$lib/components/overview/OverviewBand.svelte";
  import OverviewProject from "$lib/components/overview/OverviewProject.svelte";
  import SegmentedControl, { type SegmentedOption } from "$lib/components/ui/SegmentedControl.svelte";

  let { data }: PageProps = $props();

  const projects = $derived(sortProjects(data.projects, "recent"));

  const openProjectName = $derived(data.openProject ? projects.find(project => project.key === data.openProject?.key)?.name : undefined);

  const address: OverviewAddress = $derived(
    data.openProject ? { distance: data.openProject.distance, projectKey: data.openProject.key, label: page.url.searchParams.get("label") || null } : allProjects
  );

  /** The distances from furthest to closest. */
  const distanceOrder: OverviewDistance[] = ["projects", "project", "tickets"];

  const distanceOptions: SegmentedOption<OverviewDistance>[] = $derived.by(() => {
    const options: SegmentedOption<OverviewDistance>[] = [{ value: "projects", label: "All projects" }];
    if (!openProjectName) return options;
    options.push({ value: "project", label: openProjectName }, { value: "tickets", label: "Tickets" });
    return options;
  });

  function chooseDistance(distance: OverviewDistance) {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the href is resolve() plus a query string
    void goto(`${resolve("/overview")}${overviewQuery({ ...address, distance })}`, { noScroll: true, keepFocus: true });
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    if (document.querySelector('[aria-expanded="true"], dialog[open], .lightbox')) return;
    if (address.distance === "projects") return;
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the href is resolve() plus a query string
    void goto(`${resolve("/overview")}${overviewQuery(stepBack(address))}`, { noScroll: true });
  }

  /** The overview address of one side of a navigation, or null when that side is another page. */
  function addressOf(target: AfterNavigate["from"]): OverviewAddress | null {
    if (!target || target.route.id !== "/overview") return null;
    return readOverviewAddress(target.url.searchParams);
  }

  afterNavigate(({ from, to, type }) => {
    const fromAddress = addressOf(from);
    const toAddress = addressOf(to);
    if (!toAddress) return;

    const projectJustOpened = toAddress.projectKey !== null && fromAddress?.projectKey !== toAddress.projectKey;
    if (projectJustOpened) {
      // Back and Forward restore the scroll position the user left, so only a fresh step closer scrolls.
      if (type === "popstate") return;
      document.getElementById(`project-${toAddress.projectKey}`)?.scrollIntoView({ block: "start" });
      return;
    }

    if (!fromAddress?.projectKey) return;
    const steppedBack = distanceOrder.indexOf(toAddress.distance) < distanceOrder.indexOf(fromAddress.distance);
    if (!steppedBack) return;
    const band = document.querySelector<HTMLElement>(`[data-band="${fromAddress.projectKey}"]`);
    if (!band) return;
    band.focus({ preventScroll: true });
    band.scrollIntoView({ block: "nearest" });
  });
</script>

<svelte:window onkeydown={handleKeydown} />

<svelte:head>
  <title>Overview · Issues</title>
</svelte:head>

<div class="overview">
  <header class="head">
    <h1>Overview</h1>
    {#if projects.length > 0}
      <SegmentedControl options={distanceOptions} value={address.distance} label="Distance" size="sm" onchange={chooseDistance} />
    {/if}
  </header>

  {#if projects.length === 0}
    <p class="empty">No projects yet.</p>
  {:else}
    <div class="project-list">
      {#each projects as project (project.id)}
        {@const open = data.openProject?.key === project.key}
        <div class="project" id="project-{project.key}">
          <OverviewBand {project} {open} />
          {#if open && data.openProject}
            <OverviewProject projectKey={project.key} tickets={data.openProject.tickets} {address} statuses={data.openProject.statuses} canEdit={data.openProject.canEdit} />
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

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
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

  .empty {
    color: var(--colour-muted);
  }
</style>
