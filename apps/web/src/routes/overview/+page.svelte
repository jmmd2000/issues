<script lang="ts">
  import { afterNavigate, goto, onNavigate } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import type { AfterNavigate } from "@sveltejs/kit";
  import type { PageProps } from "./$types";
  import { filterProjectsKeepingOpen, sortProjects } from "$lib/homeProjects";
  import { homeView } from "$lib/homeView.svelte";
  import { morphOverview } from "$lib/overviewMorph";
  import { allProjects, overviewQuery, readOverviewAddress, stepBack, type OverviewAddress, type OverviewDistance } from "$lib/overviewAddress";
  import HomeHeader from "$lib/components/HomeHeader.svelte";
  import OverviewBand from "$lib/components/overview/OverviewBand.svelte";
  import OverviewProject from "$lib/components/overview/OverviewProject.svelte";
  import SegmentedControl, { type SegmentedOption } from "$lib/components/ui/SegmentedControl.svelte";

  let { data }: PageProps = $props();

  const visibleProjects = $derived(sortProjects(filterProjectsKeepingOpen(data.projects, homeView.query, data.openProject?.key ?? null), homeView.sort));

  const openProjectName = $derived(data.openProject ? data.projects.find(project => project.key === data.openProject?.key)?.name : undefined);

  const address: OverviewAddress = $derived(
    data.openProject
      ? {
          distance: data.openProject.distance,
          projectKey: data.openProject.key,
          label: page.url.searchParams.get("label") || null,
          ticketNumber: data.openProject.openTicket?.ticket.number ?? null,
        }
      : allProjects
  );

  /** The distances from furthest to closest. */
  const distanceOrder: OverviewDistance[] = ["projects", "project", "tickets", "ticket"];

  const distanceOptions: SegmentedOption<OverviewDistance>[] = $derived.by(() => {
    const options: SegmentedOption<OverviewDistance>[] = [{ value: "projects", label: "All projects" }];
    if (!openProjectName) return options;
    options.push({ value: "project", label: openProjectName }, { value: "tickets", label: "Tickets" });
    if (address.ticketNumber !== null) options.push({ value: "ticket", label: `${address.projectKey}-${address.ticketNumber}` });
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

  /** Moves focus to the ticket open in full and scrolls it into view. */
  function focusOpenTicket() {
    const heading = document.getElementById("open-ticket-title");
    if (!heading) return;
    heading.focus({ preventScroll: true });
    heading.closest("article")?.scrollIntoView({ block: "nearest" });
  }

  /** Moves focus to a ticket's row or line at the tickets distance and scrolls it into view. */
  function focusTicketRow(projectKey: string, ticketNumber: number) {
    const project = document.getElementById(`project-${projectKey}`);
    const target = project?.querySelector<HTMLElement>(`[data-status-ticket="${ticketNumber}"] button, [data-row-ticket="${ticketNumber}"], [data-closed-ticket="${ticketNumber}"]`);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
  }

  /** Whether the navigation opens a project or a ticket that was not open before. */
  function opensSomethingNew(fromAddress: OverviewAddress | null, toAddress: OverviewAddress) {
    if (toAddress.projectKey !== null && fromAddress?.projectKey !== toAddress.projectKey) return true;
    return toAddress.ticketNumber !== null && fromAddress?.ticketNumber !== toAddress.ticketNumber;
  }

  /** Brings the newly opened ticket into view, or else the newly opened project. */
  function showOpened(toAddress: OverviewAddress) {
    if (toAddress.ticketNumber !== null) {
      focusOpenTicket();
      return;
    }
    document.getElementById(`project-${toAddress.projectKey}`)?.scrollIntoView({ block: "start" });
  }

  /** After a step back, puts focus on the ticket's row when leaving a ticket, or else on the project's band. */
  function focusAfterStepBack(fromAddress: OverviewAddress, toAddress: OverviewAddress) {
    if (!fromAddress.projectKey) return;
    const steppedBack = distanceOrder.indexOf(toAddress.distance) < distanceOrder.indexOf(fromAddress.distance);
    if (!steppedBack) return;
    if (fromAddress.ticketNumber !== null && toAddress.distance === "tickets") {
      focusTicketRow(fromAddress.projectKey, fromAddress.ticketNumber);
      return;
    }
    const band = document.querySelector<HTMLElement>(`[data-band="${fromAddress.projectKey}"]`);
    if (!band) return;
    band.focus({ preventScroll: true });
    band.scrollIntoView({ block: "nearest" });
  }

  onNavigate(navigation => morphOverview(navigation, resolve("/overview")));

  afterNavigate(({ from, to, type }) => {
    const fromAddress = addressOf(from);
    // This page is mounted, so `to` is the overview. Its route id is null on the first load.
    if (!to) return;
    const toAddress = readOverviewAddress(to.url.searchParams);

    if (opensSomethingNew(fromAddress, toAddress)) {
      // Back and Forward restore the scroll position the user left, so only a fresh step closer scrolls.
      if (type === "popstate") return;
      showOpened(toAddress);
      return;
    }

    if (fromAddress) focusAfterStepBack(fromAddress, toAddress);
  });
</script>

<svelte:window onkeydown={handleKeydown} />

<svelte:head>
  <title>Overview · Issues</title>
</svelte:head>

<div class="overview">
  <HomeHeader projects={data.projects} signedIn view="overview">
    {#snippet extraControls()}
      <SegmentedControl options={distanceOptions} value={address.distance} label="Distance" size="sm" onchange={chooseDistance} />
    {/snippet}
  </HomeHeader>

  {#if data.projects.length === 0}
    <p class="empty">No projects yet.</p>
  {:else if visibleProjects.length === 0}
    <p class="no-match">No project matches that filter.</p>
  {:else}
    <div class="project-list">
      {#each visibleProjects as project (project.id)}
        {@const open = data.openProject?.key === project.key}
        <div class="project" id="project-{project.key}">
          <OverviewBand {project} {open} />
          {#if open && data.openProject}
            <OverviewProject
              projectKey={project.key}
              tickets={data.openProject.tickets}
              {address}
              statuses={data.openProject.statuses}
              canEdit={data.openProject.canEdit}
              openTicket={data.openProject.openTicket}
            />
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  :global(::view-transition-group(*)) {
    animation-duration: var(--motion-slow);
    animation-timing-function: var(--ease-out-quart);
  }

  .overview {
    width: min(100%, 70rem);
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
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

  .no-match {
    padding: 1rem 0;
    color: var(--colour-muted);
    font-size: 0.875rem;
  }
</style>
