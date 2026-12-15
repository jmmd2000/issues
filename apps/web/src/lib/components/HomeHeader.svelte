<!--
  @component
  The header the project list and the overview share: the title, the summary, New project, and the filter,
  sort and view toggle. The filter and sort live in the shared home view state. `extraControls` sits beside the toggle.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { List, Plus, Rows3 } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import type { HomeProject, ProjectSort } from "$lib/homeProjects";
  import { homeView } from "$lib/homeView.svelte";
  import { homeViewCookie, type HomeViewName } from "$lib/homeViewCookie";
  import Button from "$lib/components/ui/Button.svelte";
  import SearchInput from "$lib/components/ui/SearchInput.svelte";
  import SegmentedControl, { type SegmentedOption } from "$lib/components/ui/SegmentedControl.svelte";

  interface Props {
    projects: HomeProject[];
    signedIn: boolean;
    view: HomeViewName;
    extraControls?: Snippet;
  }

  let { projects, signedIn, view, extraControls }: Props = $props();

  const sortOptions: SegmentedOption<ProjectSort>[] = [
    { value: "recent", label: "Recent" },
    { value: "name", label: "Name" },
    { value: "open", label: "Open" },
  ];

  const viewOptions: SegmentedOption<HomeViewName>[] = [
    { value: "list", label: "List", icon: List },
    { value: "overview", label: "Overview", icon: Rows3 },
  ];

  let filterInput: HTMLInputElement | null = $state(null);

  const openTotal = $derived(projects.reduce((sum, project) => sum + project.openCount, 0));

  const summary = $derived.by(() => {
    if (projects.length === 0) return null;
    const projectWord = projects.length === 1 ? "project" : "projects";
    return `${projects.length} ${projectWord}, ${openTotal} open`;
  });

  function chooseView(next: HomeViewName) {
    // The cookie is written before the navigation, so the home page's server load already sees the new choice.
    document.cookie = homeViewCookie(next);
    const target = next === "list" ? resolve("/") : resolve("/overview");
    void goto(target, { replaceState: true, noScroll: true });
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    filterInput?.focus();
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<header class="header">
  <div class="title-row">
    <div class="title-block">
      <h1>Projects</h1>
      {#if summary}
        <p class="summary">{summary}</p>
      {/if}
    </div>
    {#if signedIn && projects.length > 0}
      <Button href={resolve("/projects/new")}>
        <Plus size={13} strokeWidth={4} />
        New project
      </Button>
    {/if}
  </div>

  {#if projects.length > 0}
    <div class="tools">
      <div class="filter">
        <SearchInput bind:value={homeView.query} bind:inputElement={filterInput} placeholder="Filter projects" shortcut="/" />
      </div>
      <div class="controls">
        <div class="sort">
          <span>Sort</span>
          <SegmentedControl bind:value={homeView.sort} options={sortOptions} label="Sort projects" size="sm" />
        </div>
        {@render extraControls?.()}
        {#if signedIn}
          <SegmentedControl options={viewOptions} value={view} label="View" size="sm" onchange={chooseView} />
        {/if}
      </div>
    </div>
  {/if}
</header>

<style>
  .header {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }

  .title-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 1rem;
  }

  .title-block {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }

  h1 {
    font-size: 1.3em;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.2;
  }

  .summary {
    font-size: 0.95rem;
    color: var(--colour-muted);
  }

  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  .filter {
    flex: 1 1 14rem;
    max-width: 20rem;
  }

  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
    margin-left: auto;
  }

  .sort {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--colour-muted);
    font-size: 0.8rem;
  }

  @media (max-width: 40rem) {
    .controls {
      margin-left: 0;
    }
  }
</style>
