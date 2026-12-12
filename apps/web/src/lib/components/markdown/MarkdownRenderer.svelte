<script lang="ts">
  import { X } from "@lucide/svelte";
  import { findVisibleTicketRefs } from "$lib/api/ticketRefs";
  import { collectTicketRefs, decorateTicketRefs, renderMarkdown } from "$lib/markdown";

  let { source }: { source: string } = $props();
  let container: HTMLDivElement | null = $state(null);
  let lightboxSrc = $state<string | null>(null);
  let lightboxAlt = $state<string>("");
  const html = $derived(renderMarkdown(source));

  $effect(() => {
    void html;
    if (!container) return;
    const root = container;
    const removeCopyHandlers = attachCopyHandlers(root);

    let stale = false;
    const refs = collectTicketRefs(root);
    if (refs.length) {
      void findVisibleTicketRefs(refs).then(existingRefs => {
        if (!stale) decorateTicketRefs(root, existingRefs);
      });
    }

    return () => {
      stale = true;
      removeCopyHandlers();
    };
  });

  function attachCopyHandlers(root: HTMLElement) {
    const buttons = root.querySelectorAll<HTMLButtonElement>(".code-block__copy");
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local lookup used only to remove listeners, never read reactively
    const handlers = new Map<HTMLButtonElement, () => void>();
    for (const button of buttons) {
      const handler = () => void copyButtonContents(button);
      button.addEventListener("click", handler);
      handlers.set(button, handler);
    }
    return () => {
      for (const [button, handler] of handlers) button.removeEventListener("click", handler);
    };
  }

  async function copyButtonContents(button: HTMLButtonElement) {
    const body = button.closest(".code-block")?.querySelector(".code-block__body");
    const payload = body?.textContent ?? "";
    try {
      await navigator.clipboard.writeText(payload);
    } catch {
      return;
    }
    const originalText = button.textContent;
    button.classList.add("code-block__copy--copied");
    button.textContent = "Copied";
    setTimeout(() => {
      button.classList.remove("code-block__copy--copied");
      button.textContent = originalText;
    }, 1500);
  }

  $effect(() => {
    if (!lightboxSrc) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") lightboxSrc = null;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function handleClick(event: MouseEvent) {
    const target = event.target as HTMLElement | null;
    if (!target || target.tagName !== "IMG") return;
    const img = target as HTMLImageElement;
    event.preventDefault();
    lightboxSrc = img.currentSrc || img.src;
    lightboxAlt = img.alt;
  }

  function closeLightbox() {
    lightboxSrc = null;
  }
</script>

<div class="markdown-body" bind:this={container} onclick={handleClick} role="presentation">
  <!-- eslint-disable svelte/no-at-html-tags -- renderMarkdown() sanitises the HTML with DOMPurify -->
  {@html html}
</div>

{#if lightboxSrc}
  <button type="button" class="lightbox" onclick={closeLightbox} aria-label="Close image">
    <img class="lightbox-image" src={lightboxSrc} alt={lightboxAlt} />
    <span class="lightbox-close" aria-hidden="true">
      <X size={20} strokeWidth={2.5} />
    </span>
  </button>
{/if}

<style>
  .markdown-body {
    color: var(--colour-text);
    line-height: 1.6;
    font-size: 0.9em;
    overflow-wrap: anywhere;
  }

  .markdown-body > :global(* + *) {
    margin-top: 0.9em;
  }

  .markdown-body > :global(* + h1),
  .markdown-body > :global(* + h2),
  .markdown-body > :global(* + h3) {
    margin-top: 1.5em;
  }

  .markdown-body > :global(h1 + *),
  .markdown-body > :global(h2 + *),
  .markdown-body > :global(h3 + *) {
    margin-top: 0.5em;
  }

  .markdown-body :global(h1),
  .markdown-body :global(h2),
  .markdown-body :global(h3) {
    letter-spacing: -0.01em;
    font-weight: 600;
  }

  .markdown-body :global(h1) {
    font-size: 1.35em;
  }

  .markdown-body :global(h2) {
    font-size: 1.15em;
  }

  .markdown-body :global(h3) {
    font-size: 1em;
  }

  .markdown-body :global(a) {
    color: var(--accent-base);
    text-decoration: none;
  }

  .markdown-body :global(a:hover) {
    text-decoration: underline;
  }

  .markdown-body :global(ul),
  .markdown-body :global(ol) {
    padding-left: 1.25em;
  }

  .markdown-body :global(li + li) {
    margin-top: 0.25em;
  }

  /* Inline `code` only. Fenced code blocks render through .code-block in
     code-block.css; their inner <code> sits inside a <pre> so this selector
     skips them. */
  .markdown-body :global(:not(pre) > code) {
    font-family: var(--font-mono);
    font-size: 0.9em;
    padding: 0.1em 0.35em;
    border-radius: var(--border-radius-inner);
    background: var(--colour-bg);
    border: var(--border);
  }

  .markdown-body :global(blockquote) {
    padding: 0.2em 0 0.2em 0.9em;
    border-left: 3px solid var(--colour-border);
    color: var(--colour-text-secondary);
  }

  .markdown-body :global(table) {
    display: block;
    max-width: 100%;
    overflow-x: auto;
    border-collapse: collapse;
  }

  .markdown-body :global(th),
  .markdown-body :global(td) {
    padding: 0.4em 0.75em;
    border: var(--border);
    text-align: left;
  }

  .markdown-body :global(th) {
    background: var(--colour-bg);
    font-weight: 600;
  }

  .markdown-body :global(img) {
    display: block;
    max-width: 100%;
    max-height: 28rem;
    height: auto;
    border-radius: var(--border-radius-inner);
    border: var(--border);
    cursor: zoom-in;
    margin: 0.5rem 0;
  }

  .lightbox {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 2rem;
    border: 0;
    background: rgba(15, 17, 22, 0.85);
    cursor: zoom-out;
  }

  .lightbox-image {
    max-width: 95vw;
    max-height: 90vh;
    object-fit: contain;
    border-radius: var(--border-radius-inner);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.45);
  }

  .lightbox-close {
    position: absolute;
    top: 1rem;
    right: 1rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.12);
    color: white;
    pointer-events: none;
  }
</style>
