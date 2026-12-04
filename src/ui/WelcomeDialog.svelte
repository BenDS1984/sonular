<!--
  Welcome window: shown on the first visit, and again from the "About" button in the top bar.
  Explains what Sonular is and that it is an early-stage hobby project.
-->
<script lang="ts">
  import { loadStarterPatch } from '../patch/fileActions';
  import { isPatchEmpty } from '../patch/patch.svelte';
  import { dialogs } from './dialogs.svelte';
  import { prefs } from './prefs.svelte';

  const CONTACT_EMAIL = 'ben@sonular.app';
  const SOURCE_URL = 'https://github.com/BenDS1984/sonular';

  let dialog: HTMLDivElement | undefined = $state();

  // Whether the canvas was empty when the window opened: then the button says how you start.
  let emptyAtOpen = $state(true);

  $effect(() => {
    if (!dialogs.welcome) return;
    emptyAtOpen = isPatchEmpty();
    queueMicrotask(() => dialog?.focus());
  });

  function close() {
    dialogs.welcome = false;
    prefs.welcomed = true;
  }

  function starter() {
    close();
    void loadStarterPatch();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
    // Keep app shortcuts (Space, Delete, Ctrl+Z, ...) away from the dialog.
    e.stopPropagation();
  }
</script>

{#if dialogs.welcome}
  <div class="backdrop" role="presentation" onpointerdown={close}></div>
  <div
    class="dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="welcome-title"
    tabindex="-1"
    bind:this={dialog}
    {onkeydown}
  >
    <h2 id="welcome-title">Welcome to Sonular</h2>

    <p>
      Sonular is a modular environment for making music in your browser, online and offline. Build
      patches from oscillators, a wavetable oscillator, noise, a sampler, filters, envelopes, LFOs,
      sequencers, delay and reverb, and connect them with cables. A project holds several patches,
      which you balance in the mixer and arrange on the timeline with sequencer blocks, automation
      and audio clips. Record your sound or export the song as a WAV file.
    </p>
    <p>
      This is a hobby project, and also a way to explore what building software together with AI
      can do: Sonular is designed and tested by a person and written with the help of an AI assistant.
    </p>
    <p class="note">
      <strong>Early stage:</strong> Sonular is still young. There are not many modules yet, things
      will change, and files may not always open in later versions. Save your project as a file now
      and then.
    </p>
    <p class="note">
      <strong>Tip:</strong> drag modules in from the browser on the left (press B to show or hide
      it), or double-click an empty spot on the canvas to search for one. Samples you add to the
      Samples tab can be played by the Sampler or dragged onto the timeline.
    </p>
    <p class="note">
      <strong>Questions, ideas or bugs?</strong> Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
    </p>
    <p class="small">
      Sonular is free and open source (GPL-3.0).
      <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">Source on GitHub</a>
    </p>

    <div class="actions">
      {#if emptyAtOpen}
        <button type="button" class="btn" onclick={close}>Start with an empty patch</button>
      {:else}
        <button type="button" class="btn" onclick={close}>Close</button>
      {/if}
      <button
        type="button"
        class="btn primary"
        title={emptyAtOpen ? '' : 'Replaces the patch on the canvas (you can undo it)'}
        onclick={starter}
      >
        Load the Welcome! patch
      </button>
    </div>

    <div class="brand" aria-hidden="true">
      <img src="/favicon.svg" alt="" width="44" height="44" />
      <span>SONULAR</span>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 290000;
    background: rgb(0 0 0 / 0.55);
  }
  .dialog {
    position: fixed;
    /* Centred by layout, not by a transform: a scrolling box that is moved with a transform left a ghost of its bottom edge in Brave. */
    inset: 0;
    margin: auto;
    height: fit-content;
    z-index: 290001;
    width: min(580px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    padding: var(--space-6) var(--space-6) var(--space-5);
    background: var(--sheen-module), var(--surface-bar);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    box-shadow: 0 24px 60px rgb(0 0 0 / 0.6);
    outline: none;
  }
  h2 {
    margin: 0 0 var(--space-4);
    font-size: var(--text-xl);
    font-weight: var(--weight-bold);
    color: var(--text-strong);
  }
  p {
    margin: 0 0 var(--space-3);
    color: var(--text-secondary);
    line-height: 1.55;
  }
  .note {
    padding: var(--space-2) var(--space-3);
    border-left: 3px solid var(--signal-audio);
    background: var(--signal-audio-bg);
    border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
    color: var(--text-default);
  }
  .note strong {
    color: var(--signal-audio-soft);
    font-weight: var(--weight-bold);
  }
  .small {
    font-size: var(--text-sm);
    color: var(--text-muted);
  }
  a {
    color: var(--signal-audio-soft);
  }
  .actions {
    display: flex;
    justify-content: center;
    gap: var(--space-3);
    margin-top: var(--space-5);
  }
  .btn {
    width: 210px;
    height: 36px;
    padding: 0 var(--space-4);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--surface-control);
    color: var(--text-default);
    cursor: pointer;
  }
  .btn:hover {
    background: var(--surface-control-hover);
  }
  .btn.primary {
    background: var(--signal-audio);
    border-color: var(--signal-audio);
    color: var(--text-on-accent);
    font-weight: var(--weight-bold);
  }
  .brand {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    margin-top: var(--space-4);
    padding-top: var(--space-4);
    border-top: 1px solid var(--border-subtle);
  }
  .brand img {
    border-radius: 10px;
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.45);
  }
  .brand span {
    font-size: 26px;
    font-weight: var(--weight-bold);
    letter-spacing: 0.14em;
    color: var(--text-strong);
  }
</style>
