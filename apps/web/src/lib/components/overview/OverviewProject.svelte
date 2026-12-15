<script lang="ts">
  import { tick } from "svelte";
  import { invalidateAll } from "$app/navigation";
  import type { Status, TicketOutline } from "@issues/api";
  import { client } from "$lib/api/client";
  import type { OverviewAddress } from "$lib/overviewAddress";
  import { statusGroups, ticketFamily } from "$lib/overviewGroups";
  import { pushToast } from "$lib/stores/toast.svelte";
  import OverviewGroup from "./OverviewGroup.svelte";
  import OverviewLabelToggles from "./OverviewLabelToggles.svelte";

  interface OverviewProjectProps {
    projectKey: string;
    tickets: TicketOutline[];
    /** The overview address. Its distance is "project" or "tickets" while a project is open. */
    address: OverviewAddress;
    /** The project's statuses. Empty at the project distance. */
    statuses: Status[];
    /** Whether the viewer may change a ticket's status at the tickets distance. */
    canEdit: boolean;
  }

  let { projectKey, tickets, address, statuses, canEdit }: OverviewProjectProps = $props();

  const groups = $derived(statusGroups(tickets));
  const distance = $derived(address.distance === "tickets" ? "tickets" : "project");

  let pointedNumber = $state<number | null>(null);
  const pointedTicket = $derived(tickets.find(ticket => ticket.number === pointedNumber) ?? null);
  const pointedParent = $derived(tickets.find(ticket => ticket.number === pointedTicket?.parentNumber) ?? null);
  const litNumbers = $derived(pointedTicket ? ticketFamily(tickets, pointedTicket.number) : null);

  async function patchStatus(number: number, statusID: string): Promise<boolean> {
    try {
      const res = await client.api.projects[":key"].tickets[":num"].$patch({
        param: { key: projectKey, num: String(number) },
        json: { statusID },
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Saves a ticket's new status, then reloads so the ticket moves to its new group, and puts focus back on its status, or on its line once it is closed. */
  async function changeStatus(number: number, statusID: string): Promise<boolean> {
    const saved = await patchStatus(number, statusID);
    if (!saved) {
      pushToast({ message: "Failed to update status.", kind: "error" });
      return false;
    }

    await invalidateAll();
    await tick();
    document.querySelector<HTMLElement>(`[data-status-ticket="${number}"] button, [data-closed-ticket="${number}"]`)?.focus();
    return true;
  }
</script>

<div class="groups">
  <OverviewLabelToggles {tickets} {address} />
  {#each groups as group (group.status.id)}
    <OverviewGroup
      {group}
      {projectKey}
      {pointedTicket}
      {pointedParent}
      {litNumbers}
      highlightLabel={address.label}
      onpoint={number => (pointedNumber = number)}
      {distance}
      {statuses}
      {canEdit}
      onstatuschange={changeStatus}
    />
  {/each}
  {#if groups.length === 0}
    <p class="empty">No tickets yet.</p>
  {/if}
</div>

<style>
  .groups {
    display: grid;
    gap: 2rem;
    padding: 1.5rem 0.25rem 1.5rem;

    & :global(a) {
      scroll-margin-top: 5rem;
    }
  }

  .empty {
    color: var(--colour-muted);
  }
</style>
