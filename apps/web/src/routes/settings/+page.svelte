<script lang="ts">
  import "$lib/styles/form.css";
  import type { PageProps } from "./$types";
  import type { ApiKey, KeyAccess } from "@issues/api";
  import { client } from "$lib/api/client";
  import AvatarForm from "$lib/components/forms/AvatarForm.svelte";
  import KeysForm from "$lib/components/forms/KeysForm.svelte";
  import UndoWritesForm from "$lib/components/forms/UndoWritesForm.svelte";
  import PasswordForm from "$lib/components/forms/PasswordForm.svelte";
  import BuildInfo from "$lib/components/settings/BuildInfo.svelte";
  import SettingsNav from "$lib/components/settings/SettingsNav.svelte";
  import SettingsRow from "$lib/components/settings/SettingsRow.svelte";
  import SettingsSection from "$lib/components/settings/SettingsSection.svelte";

  let { data }: PageProps = $props();

  const sections = $derived([
    { id: "profile", label: "Profile" },
    { id: "security", label: "Security" },
    { id: "keys", label: "Keys" },
    { id: "about", label: "About" },
  ]);

  async function createKey(name: string, access: KeyAccess) {
    const res = await client.api.keys.$post({ json: { name, access } });
    if (!res.ok) {
      const body = (await res.json()) as { message?: string; fieldErrors?: Record<string, string> };
      return { ok: false as const, message: body.message, fieldErrors: body.fieldErrors };
    }
    const body = (await res.json()) as { key: string; apiKey: ApiKey };
    return { ok: true as const, key: body.key, apiKey: body.apiKey };
  }

  async function previewUndo(since: string, keyID: string | null) {
    const res = await client.api.keys.undo.preview.$post({ json: { since, ...(keyID && { keyID }) } });
    if (!res.ok) {
      const body = (await res.json()) as { message?: string };
      return { ok: false as const, message: body.message };
    }
    const body = await res.json();
    return { ok: true as const, changes: body.changes, skipped: body.skipped };
  }

  async function applyUndo(since: string, keyID: string | null) {
    const res = await client.api.keys.undo.$post({ json: { since, ...(keyID && { keyID }) } });
    if (!res.ok) {
      const body = (await res.json()) as { message?: string };
      return { ok: false as const, message: body.message };
    }
    const body = await res.json();
    return { ok: true as const, done: body.done, skipped: body.skipped };
  }

  async function revokeKey(id: string) {
    const res = await client.api.keys[":id"].$delete({ param: { id } });
    if (!res.ok) {
      const body = (await res.json()) as { message?: string };
      return { ok: false as const, message: body.message };
    }
    return { ok: true as const };
  }
</script>

<svelte:head>
  <title>Account settings · Issues</title>
</svelte:head>

<div class="settings-shell">
  <SettingsNav {sections} />

  <div class="settings-body">
    <h1>Account settings</h1>

    <SettingsSection id="profile" title="Profile">
      <SettingsRow title="Avatar" help="Shown next to your name on tickets and comments." stacked>
        <AvatarForm user={data.user} />
      </SettingsRow>
      <SettingsRow title="Name" help="Shown on tickets and comments.">
        <span>{data.user.name}</span>
      </SettingsRow>
      <SettingsRow title="Email" help="You sign in with this.">
        <span>{data.user.email}</span>
      </SettingsRow>
    </SettingsSection>

    <SettingsSection id="security" title="Security">
      <SettingsRow title="Change password" stacked>
        <PasswordForm />
      </SettingsRow>
    </SettingsSection>

    <SettingsSection id="keys" title="Keys" lede="Keys let an AI assistant use your tickets through /mcp. A key acts as you. Read keys can only read.">
      <SettingsRow stacked>
        <KeysForm keys={data.apiKeys} onCreate={createKey} onRevoke={revokeKey} />
      </SettingsRow>
      <SettingsRow title="Undo writes" help="Roll back changes keys made since a time. Anything you changed yourself afterwards is left alone. You see the list before anything changes." stacked>
        <UndoWritesForm keys={data.apiKeys} onPreview={previewUndo} onApply={applyUndo} />
      </SettingsRow>
    </SettingsSection>

    <SettingsSection id="about" title="About" lede="The version of the site and the commits the web app and the API were built from.">
      <SettingsRow stacked>
        <BuildInfo apiBuild={data.apiBuild} />
      </SettingsRow>
    </SettingsSection>
  </div>
</div>

<style>
  :global(html) {
    scroll-behavior: smooth;
  }

  .settings-shell {
    display: grid;
    grid-template-columns: 12rem minmax(0, 1fr);
    gap: 3rem;
    max-width: 62rem;
    margin: 0 auto;
    padding: 2rem 1.5rem 3rem;
  }

  .settings-body {
    display: grid;
    gap: 2.5rem;
    min-width: 0;
    max-width: 44rem;
    align-content: start;
  }

  h1 {
    font-size: 1.3em;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.2;
  }

  @media (max-width: 46rem) {
    .settings-shell {
      grid-template-columns: minmax(0, 1fr);
      gap: 1.5rem;
    }
  }
</style>
