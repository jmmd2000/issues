<script lang="ts">
  import { resolve } from "$app/paths";
  import { invalidateAll } from "$app/navigation";
  import { Pencil, X } from "@lucide/svelte";
  import type { Attachment, Comment, ProjectDetail, TicketActivity, TicketDetail, TicketLink } from "@issues/api";
  import { formatAbsolute, timeAgo } from "$lib/time";
  import UserAvatar from "$lib/components/UserAvatar.svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import LabelChip from "$lib/components/tickets/LabelChip.svelte";
  import PriorityChip from "$lib/components/tickets/PriorityChip.svelte";
  import StatusChip from "$lib/components/tickets/StatusChip.svelte";
  import StatusPicker from "$lib/components/tickets/StatusPicker.svelte";
  import TicketAttachments from "$lib/components/tickets/TicketAttachments.svelte";
  import TicketChildren from "$lib/components/tickets/TicketChildren.svelte";
  import TicketDescription from "$lib/components/tickets/TicketDescription.svelte";
  import TicketHistory from "$lib/components/tickets/TicketHistory.svelte";
  import TicketLinks from "$lib/components/tickets/TicketLinks.svelte";

  interface OverviewTicketProps {
    ticket: TicketDetail;
    project: ProjectDetail;
    comments: Comment[];
    activity: TicketActivity[];
    links: TicketLink[];
    attachments: Attachment[];
    /** Whether the viewer may change the ticket's status. Every other field is read-only here. */
    canEdit: boolean;
    /** The overview address one distance further out, for the close button. */
    closeHref: string;
    /** Saves the new status. Resolves false when the save fails, so the picker goes back to the old status. */
    onstatuschange?: (number: number, statusID: string) => Promise<boolean>;
  }

  let { ticket, project, comments, activity, links, attachments, canEdit, closeHref, onstatuschange }: OverviewTicketProps = $props();

  const ticketKey = $derived(`${project.key}-${ticket.number}`);
  const ticketPage = $derived(resolve("/projects/[key]/tickets/[num]", { key: project.key, num: String(ticket.number) }));

  let statusID = $derived(ticket.status.id);
  let saving = $state(false);

  async function saveStatus(nextStatusID: string, previousStatusID: string) {
    if (saving || !onstatuschange) return;
    if (nextStatusID === previousStatusID) return;

    saving = true;
    const saved = await onstatuschange(ticket.number, nextStatusID);
    saving = false;
    if (!saved) statusID = previousStatusID;
  }
</script>

<article class="ticket-full" aria-current="true" aria-labelledby="open-ticket-title" data-open-ticket={ticket.number}>
  <header class="head">
    <span class="key">{ticketKey}</span>
    <h2 id="open-ticket-title" tabindex="-1">{ticket.title}</h2>
    <span class="actions">
      <Button variant="secondary" size="sm" href={ticketPage}>
        <Pencil size={14} strokeWidth={2.5} /> Edit
      </Button>
      <Button variant="secondary" size="sm" href={closeHref} data-sveltekit-noscroll aria-label="Close {ticketKey}" title="Close">
        <X size={16} strokeWidth={2.5} />
      </Button>
    </span>
  </header>

  <div class="body">
    <div class="main">
      <TicketDescription description={ticket.description} readonly />
      <TicketChildren
        children={ticket.children}
        projectKey={project.key}
        projectVisibility={project.visibility}
        parentTicketID={ticket.id}
        parentTicketNumber={ticket.number}
        parentTicketTitle={ticket.title}
        statuses={project.statuses}
        labels={project.labels}
        members={project.members}
        onmutated={() => invalidateAll()}
      />
      <TicketAttachments {attachments} projectKey={project.key} ticketNumber={ticket.number} onmutated={() => invalidateAll()} readonly />
      <TicketLinks {links} projectKey={project.key} ticketNumber={ticket.number} onmutated={() => invalidateAll()} readonly />
      <TicketHistory
        {comments}
        {activity}
        statuses={project.statuses}
        labels={project.labels}
        members={project.members}
        projectKey={project.key}
        ticketNumber={ticket.number}
        onmutated={() => invalidateAll()}
      />
    </div>

    <dl class="fields">
      <div>
        <dt>Status</dt>
        <dd data-status-ticket={ticket.number}>
          {#if canEdit}
            <StatusPicker
              statuses={project.statuses}
              bind:value={statusID}
              disabled={saving}
              loading={saving}
              size="sm"
              ariaLabel="Status of {ticketKey}"
              onselect={(nextStatusID, previousStatusID) => void saveStatus(nextStatusID, previousStatusID)}
            />
          {:else}
            <StatusChip name={ticket.status.name} category={ticket.status.category} />
          {/if}
        </dd>
      </div>
      <div>
        <dt>Priority</dt>
        <dd><PriorityChip priority={ticket.priority} variant="chip" /></dd>
      </div>
      <div>
        <dt>Assignee</dt>
        <dd>
          {#if ticket.assignee}
            <span class="person">
              <UserAvatar name={ticket.assignee.name} avatarURL={ticket.assignee.avatarURL} size="sm" />
              {ticket.assignee.name}
            </span>
          {:else}
            <span class="muted">Unassigned</span>
          {/if}
        </dd>
      </div>
      <div>
        <dt>Labels</dt>
        <dd>
          {#each ticket.labels as label (label.id)}
            <LabelChip name={label.name} colour={label.colour} />
          {:else}
            <span class="muted">None</span>
          {/each}
        </dd>
      </div>
      {#if ticket.parent}
        <div>
          <dt>Parent</dt>
          <dd>
            <a class="parent" href={resolve("/projects/[key]/tickets/[num]", { key: project.key, num: String(ticket.parent.number) })}>
              <span class="key">{project.key}-{ticket.parent.number}</span>
              <span class="title">{ticket.parent.title}</span>
            </a>
          </dd>
        </div>
      {/if}
      <div>
        <dt>Reporter</dt>
        <dd>
          <span class="person">
            <UserAvatar name={ticket.reporter.name} avatarURL={ticket.reporter.avatarURL} size="sm" />
            {ticket.reporter.name}
          </span>
        </dd>
      </div>
      <div>
        <dt>Last change</dt>
        <dd><time datetime={ticket.updatedAt} title={formatAbsolute(ticket.updatedAt)}>{timeAgo(ticket.updatedAt)}</time></dd>
      </div>
    </dl>
  </div>
</article>

<style>
  .ticket-full {
    display: grid;
    gap: 1.5rem;
    margin-block: 0.5rem;
    padding: 1.75rem;
    border: var(--border);
    border-radius: var(--border-radius-outer);
    background: var(--colour-bg-lighter);
    box-shadow: var(--box-shadow);
    scroll-margin-top: 6rem;
  }

  .head {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.35rem 1rem;
    align-items: start;

    & h2 {
      grid-column: 1;
      font-size: 1.6rem;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.2;
      text-wrap: balance;
      scroll-margin-top: 6rem;
    }
  }

  .actions {
    display: flex;
    grid-row: 1 / span 2;
    grid-column: 2;
    gap: 0.4rem;
  }

  .key {
    color: var(--accent-base);
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 700;
    white-space: nowrap;
  }

  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 15rem;
    gap: 2.5rem;
    align-items: start;
  }

  .main {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.75rem;
    min-width: 0;
  }

  .fields {
    display: grid;
    gap: 1.1rem;
    min-width: 0;

    & > div {
      min-width: 0;
    }

    & dt {
      margin-bottom: 0.35rem;
      color: var(--colour-muted);
      font-size: 0.8rem;
      font-weight: 500;
      letter-spacing: -0.02em;
    }

    & dd {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.35rem;
      min-width: 0;
      font-size: 0.85rem;
    }
  }

  .person {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 600;
  }

  .muted {
    color: var(--colour-muted);
  }

  .parent {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
    max-width: 100%;
    padding: 0.2rem 0.4rem;
    border-radius: var(--border-radius-inner);
    background: var(--colour-bg);
    color: inherit;
    text-decoration: none;

    &:hover {
      background: var(--colour-bg-hover);
    }

    & .title {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  @media (max-width: 50rem) {
    .ticket-full {
      padding: 1.1rem;
    }

    .body {
      grid-template-columns: minmax(0, 1fr);
      gap: 1.75rem;
    }
  }
</style>
