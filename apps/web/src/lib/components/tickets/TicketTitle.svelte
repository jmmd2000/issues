<script lang="ts">
  import { Pencil } from "@lucide/svelte";

  interface TicketTitleProps {
    ticketID: string;
    title: string;
    saving?: boolean;
    onsave?: (title: string) => boolean | Promise<boolean>;
    readonly?: boolean;
  }

  let { ticketID, title, saving = false, onsave, readonly = false }: TicketTitleProps = $props();

  let editing = $state(false);
  let draft = $state("");
  let localSaving = $state(false);
  let editedTicketID: string | null = null;
  let input: HTMLTextAreaElement | null = $state(null);
  const isSaving = $derived(saving || localSaving);
  const isValid = $derived(draft.trim().length > 0 && draft.trim().length <= 200);

  $effect(() => {
    if (!editing) draft = title;
  });

  function startEditing() {
    if (isSaving) return;
    draft = title;
    editedTicketID = ticketID;
    editing = true;
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  }

  function cancelEdit() {
    draft = title;
    editing = false;
  }

  async function save() {
    if (isSaving || !onsave) return;
    // Moving to another ticket removes the text box, which fires blur when ticketID is already the next ticket's.
    if (ticketID !== editedTicketID) return;
    const next = draft.trim();
    if (!next || next.length > 200) return;
    if (next === title) {
      editing = false;
      return;
    }

    localSaving = true;
    try {
      const saved = await onsave(next);
      if (saved) editing = false;
    } finally {
      localSaving = false;
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void save();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEdit();
    }
  }
</script>

<div class="ticket-title">
  {#if readonly}
    <h1 class="title-static">{title}</h1>
  {:else if editing}
    <textarea
      bind:this={input}
      bind:value={draft}
      class="form-input title-input"
      aria-invalid={isValid ? undefined : "true"}
      rows="1"
      maxlength="200"
      disabled={isSaving}
      onkeydown={handleKeydown}
      onblur={() => void save()}></textarea>
  {:else}
    <button type="button" class="title-button" onclick={startEditing} title="Edit title">
      <h1>{title}</h1>
      <span class="edit-icon" aria-hidden="true">
        <Pencil size={14} />
      </span>
    </button>
  {/if}
</div>

<style>
  .ticket-title {
    width: 100%;
    min-width: 0;
  }

  .title-button {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: text;
    font: inherit;

    & h1 {
      color: var(--colour-text);
      font-size: clamp(1.8rem, 1.6vw + 1.3rem, 3rem);
      line-height: 1.05;
      overflow-wrap: anywhere;
    }

    &:hover .edit-icon,
    &:focus-visible .edit-icon {
      opacity: 1;
    }
  }

  .edit-icon {
    display: inline-flex;
    color: var(--colour-muted);
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .title-input {
    padding: 0.2rem 0.4rem;
    margin: -0.2rem -0.4rem;
    font: inherit;
    font-size: clamp(1.8rem, 1.6vw + 1.3rem, 3rem);
    line-height: 1.05;
    font-weight: inherit;
    resize: none;
    overflow: hidden;
    field-sizing: content;
  }

  .title-static {
    color: var(--colour-text);
    font-size: clamp(1.8rem, 1.6vw + 1.3rem, 3rem);
    line-height: 1.05;
    overflow-wrap: anywhere;
    margin: 0;
  }
</style>
