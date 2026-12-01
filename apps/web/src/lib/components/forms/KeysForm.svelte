<script lang="ts">
  import type { ApiKey, KeyAccess } from "@issues/api";
  import { Copy, Plus } from "@lucide/svelte";
  import Button from "$lib/components/ui/Button.svelte";
  import SegmentedControl, { type SegmentedOption } from "$lib/components/ui/SegmentedControl.svelte";
  import FormMessage, { type FormMessage as FormMessageType } from "./FormMessage.svelte";

  type CreateResult = { ok: true; key: string; apiKey: ApiKey } | { ok: false; message?: string; fieldErrors?: Record<string, string> };
  type RevokeResult = { ok: true } | { ok: false; message?: string };

  let {
    keys,
    onCreate,
    onRevoke,
  }: {
    keys: ApiKey[];
    onCreate: (name: string, access: KeyAccess) => Promise<CreateResult>;
    onRevoke: (id: string) => Promise<RevokeResult>;
  } = $props();

  const accessLabels: Record<KeyAccess, string> = { read: "Read", edit: "Read and edit" };
  const accessOptions: SegmentedOption<KeyAccess>[] = [
    { value: "read", label: accessLabels.read },
    { value: "edit", label: accessLabels.edit },
  ];

  // svelte-ignore state_referenced_locally
  let keyList = $state([...keys]);
  let name = $state("");
  let access = $state<KeyAccess>("read");
  let fieldErrors: Record<string, string> = $state({});
  let message = $state<FormMessageType | null>(null);
  let submitting = $state(false);

  let revealed = $state<{ id: string; name: string; value: string }[]>([]);
  let copiedID = $state<string | null>(null);

  let confirmingID = $state<string | null>(null);
  let revoking = $state(false);

  const canCreate = $derived(name.trim().length > 0 && !submitting);

  function formatDate(value: string | null): string {
    if (!value) return "Never";
    return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  async function handleCreate() {
    if (!canCreate) return;

    submitting = true;
    fieldErrors = {};
    message = null;
    try {
      const result = await onCreate(name.trim(), access);
      if (!result.ok) {
        message = { type: "error", text: result.message ?? "Failed to create key." };
        fieldErrors = result.fieldErrors ?? {};
        return;
      }
      keyList = [result.apiKey, ...keyList];
      revealed = [{ id: result.apiKey.id, name: result.apiKey.name, value: result.key }, ...revealed];
      name = "";
      access = "read";
    } catch {
      message = { type: "error", text: "Network error. Please try again." };
    } finally {
      submitting = false;
    }
  }

  async function handleCopy(item: { id: string; value: string }) {
    try {
      await navigator.clipboard.writeText(item.value);
      copiedID = item.id;
    } catch {
      copiedID = null;
    }
  }

  function dismiss(id: string) {
    revealed = revealed.filter(item => item.id !== id);
  }

  async function confirmRevoke(apiKey: ApiKey) {
    if (revoking) return;

    revoking = true;
    message = null;
    try {
      const result = await onRevoke(apiKey.id);
      if (!result.ok) {
        message = { type: "error", text: result.message ?? "Failed to revoke key." };
        return;
      }
      keyList = keyList.filter(item => item.id !== apiKey.id);
      confirmingID = null;
    } catch {
      message = { type: "error", text: "Network error. Please try again." };
    } finally {
      revoking = false;
    }
  }
</script>

<div class="keys">
  {#each revealed as item (item.id)}
    <div class="reveal" role="status">
      <div class="reveal-title">Copy the key for {item.name} now. It is not shown again.</div>
      <div class="reveal-key">
        <code>{item.value}</code>
        <Button type="button" variant="secondary" size="sm" onclick={() => void handleCopy(item)}><Copy size={13} strokeWidth={2} /> {copiedID === item.id ? "Copied" : "Copy"}</Button>
      </div>
      <Button type="button" variant="secondary" size="sm" onclick={() => dismiss(item.id)}>Dismiss</Button>
    </div>
  {/each}

  {#if keyList.length === 0}
    <p class="empty">No keys yet. Create one to connect an AI assistant.</p>
  {:else}
    <ul class="key-list">
      {#each keyList as apiKey (apiKey.id)}
        <li class="key-row">
          <div class="key-info">
            <span class="key-name">{apiKey.name}</span>
            <span class="key-meta">Created {formatDate(apiKey.createdAt)} · Last used {formatDate(apiKey.lastUsedAt)}</span>
          </div>
          <span class="access" data-access={apiKey.access}>{accessLabels[apiKey.access]}</span>
          {#if confirmingID === apiKey.id}
            <span class="confirm">
              <span>Revoke {apiKey.name}?</span>
              <Button type="button" variant="danger" size="sm" disabled={revoking} onclick={() => void confirmRevoke(apiKey)}>{revoking ? "Revoking..." : "Revoke"}</Button>
              <Button type="button" variant="secondary" size="sm" disabled={revoking} onclick={() => (confirmingID = null)}>Cancel</Button>
            </span>
          {:else}
            <Button type="button" variant="secondary" size="sm" aria-label={`Revoke key ${apiKey.name}`} onclick={() => (confirmingID = apiKey.id)}>Revoke</Button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <form
    class="create"
    novalidate
    onsubmit={e => {
      e.preventDefault();
      void handleCreate();
    }}
  >
    <div class="field">
      <label for="key-name" class="form-label">Name</label>
      <input type="text" id="key-name" class="form-input" bind:value={name} placeholder="Where the key is used, e.g. Laptop" maxlength="80" disabled={submitting} />
    </div>
    <div class="field">
      <span class="form-label">Access</span>
      <SegmentedControl bind:value={access} options={accessOptions} label="Access" size="sm" disabled={submitting} />
    </div>
    <div class="create-footer">
      <Button type="submit" disabled={!canCreate}>
        <Plus size={14} />
        {submitting ? "Creating..." : "Create key"}
      </Button>
      <FormMessage {message} />
    </div>
  </form>

  <div class="field-errors">
    {#each Object.entries(fieldErrors) as [field, error] (field)}
      <span class="field-error">{error}</span>
    {/each}
  </div>
</div>

<style>
  .keys {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .empty {
    margin: 0;
    color: var(--colour-text-secondary);
    font-size: 0.9em;
  }

  .reveal {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
    border: 1px solid var(--colour-success-border);
    border-radius: var(--border-radius-inner);
    background: var(--colour-success-bg);
  }

  .reveal-title {
    font-size: 0.875rem;
    font-weight: 600;
  }

  .reveal-key {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    max-width: 100%;

    & code {
      min-width: 0;
      padding: 0.35rem 0.6rem;
      border: var(--border);
      border-radius: var(--border-radius-inner);
      background: var(--colour-bg-lighter);
      font-family: var(--font-mono);
      font-size: 0.8125rem;
      overflow-wrap: anywhere;
    }
  }

  .key-list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .key-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 0.25rem 1rem;
    align-items: center;
    padding: 0.625rem 0;
    border-top: var(--border);

    &:first-child {
      border-top: 0;
      padding-top: 0;
    }
  }

  .key-info {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .key-name {
    font-weight: 500;
  }

  .key-meta {
    color: var(--colour-text-secondary);
    font-size: 0.8125rem;
  }

  .access {
    color: var(--colour-muted);
    font-size: 0.8125rem;
    white-space: nowrap;

    &[data-access="edit"] {
      color: var(--colour-text);
      font-weight: 600;
    }
  }

  .confirm {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.875rem;
  }

  .create {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding-top: 1rem;
    border-top: var(--border);
  }

  .field {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.375rem;

    & .form-input {
      max-width: 24rem;
    }
  }

  .create-footer {
    display: flex;
    align-items: center;
    gap: 1rem;
  }

  @media (max-width: 40rem) {
    .key-row {
      grid-template-columns: minmax(0, 1fr) auto;

      & .access {
        grid-row: 2;
      }
    }
  }
</style>
