<!-- Root level layout -->
<script lang="ts">
  import "$lib/../app.css";
  import { page } from "$app/state";
  import { resolve } from "$app/paths";
  import { Rows3, Search } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import type { LayoutProps } from "./$types";
  import favicon from "$lib/assets/favicon.svg";
  import UserMenu from "$lib/components/UserMenu.svelte";
  import ThemeToggle from "$lib/components/ui/ThemeToggle.svelte";
  import Toaster from "$lib/components/ui/Toaster.svelte";

  let { data, children }: LayoutProps & { children: Snippet } = $props();

  const showNav = $derived(page.url.pathname !== "/login" && page.url.pathname !== "/register");
</script>

<svelte:head>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" />
  <link href="https://fonts.googleapis.com/css2?family=Inter:ital,opsz,wght@0,14..32,100..900;1,14..32,100..900&family=JetBrains+Mono:ital,wght@0,100..800;1,100..800&display=swap" rel="stylesheet" />
  <link rel="icon" href={favicon} type="image/svg+xml" />
</svelte:head>

{#if showNav}
  <nav>
    <span class="icon-title">
      <img src={favicon} alt="" width="24" height="24" />
      <a href={resolve("/")}>Issues</a>
    </span>

    {#if data.user}
      <a class="nav-link" href={resolve("/overview")}>
        <Rows3 size={14} strokeWidth={2.4} />
        <span class="nav-label">Overview</span>
      </a>
    {/if}

    <a class="nav-link" href={resolve("/search")}>
      <Search size={14} strokeWidth={2.4} />
      <span class="nav-label">Search</span>
    </a>

    <div class="nav-actions">
      <ThemeToggle />
      <UserMenu user={data.user} />
    </div>
  </nav>
{/if}

<main>
  {@render children()}
</main>

<Toaster />

<style>
  nav {
    min-height: var(--nav-height);
    display: flex;
    align-items: center;
    padding: 0 2rem;
    border-bottom: var(--border);
    background-color: var(--colour-bg-lighter);

    a {
      font-weight: 700;
      font-size: 1rem;
      text-decoration: none;
      color: var(--colour-text);
    }
  }

  .nav-actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .nav-link {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    margin-left: 1rem;
    padding: 0.35em 0.55em;
    border-radius: var(--border-radius-inner);
    color: var(--colour-text-secondary);
    font-size: 0.85rem;
    font-weight: 600;
    text-decoration: none;

    &:hover {
      background: var(--colour-bg-hover);
      color: var(--colour-text);
    }
  }

  @media (max-width: 40rem) {
    .nav-label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  main {
    margin: 2rem auto;
    padding: 0 2rem;
    font-size: clamp(1rem, 0.18vw + 0.85rem, 1.25rem);
  }

  .icon-title {
    display: flex;
    align-items: center;
    gap: 0.5em;
  }
</style>
