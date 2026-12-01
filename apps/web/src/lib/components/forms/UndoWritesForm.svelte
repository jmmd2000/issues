<script lang="ts">
  import type { ApiKey } from "@issues/api";
  import Button from "$lib/components/ui/Button.svelte";
  import FormMessage, { type FormMessage as FormMessageType } from "./FormMessage.svelte";

  interface SkippedWrite {
    ref: string;
    summary: string;
    reason: string;
  }
  type PreviewResult = { ok: true; changes: string[]; skipped: SkippedWrite[] } | { ok: false; message?: string };
  type ApplyResult = { ok: true; done: string[]; skipped: SkippedWrite[] } | { ok: false; message?: string };

  let {
    keys,
    onPreview,
    onApply,
  }: {
    keys: ApiKey[];
    onPreview: (since: string, keyID: string | null) => Promise<PreviewResult>;
    onApply: (since: string, keyID: string | null) => Promise<ApplyResult>;
  } = $props();

  const ONE_HOUR = 60 * 60 * 1000;

  /** Formats a time the way a `datetime-local` input wants it, in the viewer's own time zone. */
  function toLocalInputValue(date: Date): string {
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60 * 1000);
    return local.toISOString().slice(0, 16);
  }

  let since = $state(toLocalInputValue(new Date(Date.now() - ONE_HOUR)));
  let keyID = $state("");
  let preview = $state<{ changes: string[]; skipped: SkippedWrite[] } | null>(null);
  let skippedAfterApply = $state<SkippedWrite[]>([]);
  let message = $state<FormMessageType | null>(null);
  let busy = $state(false);

  function clearPreview() {
    preview = null;
    skippedAfterApply = [];
    message = null;
  }

  function sinceAsISO(): string | null {
    const date = new Date(since);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  async function handlePreview() {
    const sinceISO = sinceAsISO();
    if (!sinceISO) {
      message = { type: "error", text: "Choose a date and time." };
      return;
    }
    busy = true;
    clearPreview();
    try {
      const result = await onPreview(sinceISO, keyID || null);
      if (!result.ok) {
        message = { type: "error", text: result.message ?? "Failed to load the preview." };
        return;
      }
      preview = { changes: result.changes, skipped: result.skipped };
    } catch {
      message = { type: "error", text: "Network error. Please try again." };
    } finally {
      busy = false;
    }
  }

  async function handleApply() {
    const sinceISO = sinceAsISO();
    if (!sinceISO || !preview) return;
    busy = true;
    message = null;
    try {
      const result = await onApply(sinceISO, keyID || null);
      if (!result.ok) {
        message = { type: "error", text: result.message ?? "Failed to undo." };
        return;
      }
      preview = null;
      skippedAfterApply = result.skipped;
      message = { type: "success", text: result.done.length === 1 ? "Undid 1 change." : `Undid ${result.done.length} changes.` };
    } catch {
      message = { type: "error", text: "Network error. Please try again." };
    } finally {
      busy = false;
    }
  }
</script>

<div class="undo">
  <div class="fields">
    <div class="field">
      <label for="undo-since" class="form-label">Since</label>
      <input type="datetime-local" id="undo-since" class="form-input" bind:value={since} oninput={clearPreview} disabled={busy} />
    </div>
    <div class="field">
      <label for="undo-key" class="form-label">Key</label>
      <select id="undo-key" class="form-input" bind:value={keyID} onchange={clearPreview} disabled={busy}>
        <option value="">All keys</option>
        {#each keys as apiKey (apiKey.id)}
          <option value={apiKey.id}>{apiKey.name}</option>
        {/each}
      </select>
    </div>
  </div>

  <div class="actions">
    <Button type="button" variant="secondary" disabled={busy} onclick={() => void handlePreview()}>Preview</Button>
    {#if preview && preview.changes.length > 0}
      <Button type="button" variant="danger" disabled={busy} onclick={() => void handleApply()}>
        {busy ? "Undoing..." : preview.changes.length === 1 ? "Undo 1 change" : `Undo ${preview.changes.length} changes`}
      </Button>
    {/if}
    <FormMessage {message} />
  </div>

  {#if preview}
    {#if preview.changes.length === 0 && preview.skipped.length === 0}
      <p class="empty">Nothing to undo.</p>
    {/if}
    {#if preview.changes.length > 0}
      <div class="list">
        <span class="form-label">Will change</span>
        <ul>
          {#each preview.changes as change, index (index)}
            <li>{change}</li>
          {/each}
        </ul>
      </div>
    {/if}
  {/if}

  {#if (preview?.skipped ?? skippedAfterApply).length > 0}
    <div class="list">
      <span class="form-label">Left alone</span>
      <ul>
        {#each preview?.skipped ?? skippedAfterApply as write, index (index)}
          <li>{write.summary}. <span class="reason">{write.reason}</span></li>
        {/each}
      </ul>
    </div>
  {/if}
</div>

<style>
  .undo {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    min-width: 12rem;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  .empty {
    margin: 0;
    color: var(--colour-text-secondary);
    font-size: 0.9em;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;

    & ul {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      margin: 0;
      padding-left: 1.25rem;
      font-size: 0.875rem;
    }
  }

  .reason {
    color: var(--colour-text-secondary);
  }
</style>
