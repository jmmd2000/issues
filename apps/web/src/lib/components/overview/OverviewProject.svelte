<script lang="ts">
  import { tick } from "svelte";
  import { invalidateAll } from "$app/navigation";
  import { resolve } from "$app/paths";
  import type { Attachment, Comment, ProjectDetail, Status, TicketActivity, TicketDetail, TicketLink, TicketOutline } from "@issues/api";
  import { client } from "$lib/api/client";
  import { overviewQuery, stepBack, type OverviewAddress } from "$lib/overviewAddress";
  import { statusGroups, ticketFamily } from "$lib/overviewGroups";
  import { pushToast } from "$lib/stores/toast.svelte";
  import OverviewGroup from "./OverviewGroup.svelte";
  import OverviewLabelToggles from "./OverviewLabelToggles.svelte";
  import OverviewTicket from "./OverviewTicket.svelte";

  /** The ticket open in full at the ticket distance, with everything it shows. */
  interface OpenTicket {
    ticket: TicketDetail;
    project: ProjectDetail;
    comments: Comment[];
    activity: TicketActivity[];
    links: TicketLink[];
    attachments: Attachment[];
  }

  interface OverviewProjectProps {
    projectKey: string;
    tickets: TicketOutline[];
    /** The overview address. Its distance is "project", "tickets" or "ticket" while a project is open. */
    address: OverviewAddress;
    /** The project's statuses. Empty at the project distance. */
    statuses: Status[];
    /** Whether the viewer may change a ticket's status at the tickets and ticket distances. */
    canEdit: boolean;
    /** The ticket open in full. Null at every distance but the ticket distance. */
    openTicket?: OpenTicket | null;
  }

  let { projectKey, tickets, address, statuses, canEdit, openTicket = null }: OverviewProjectProps = $props();

  const groups = $derived(statusGroups(tickets));
  const distance = $derived(address.distance === "projects" ? "project" : address.distance);
  const closeHref = $derived(`${resolve("/overview")}${overviewQuery(stepBack(address))}`);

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

{#snippet fullTicket()}
  {#if openTicket}
    <OverviewTicket {...openTicket} {canEdit} {closeHref} onstatuschange={changeStatus} />
  {/if}
{/snippet}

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
      openTicketNumber={openTicket?.ticket.number ?? null}
      {statuses}
      {canEdit}
      onstatuschange={changeStatus}
      openTicket={fullTicket}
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
