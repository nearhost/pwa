<script lang="ts">
  // What agents have had Nearhost serve, newest first: a collection of media with a row of its
  // pictures, and a folder with its documents.
  import Icon from '#lib/ui/Icon.svelte';
  import { requesterName } from '#lib/approvals/model.js';
  import { openedLabel, whereOf } from '#lib/documents/model.js';
  import Thumbs from './Thumbs.svelte';
  import { agentText, collectionHref, filesCount, nameOf, type FilesEntry } from './model.js';

  let { entries, machine }: { entries: FilesEntry[]; machine: string } = $props();
</script>

{#each entries as entry (entry.kind === 'collection' ? `c-${entry.collection.ID}` : `t-${entry.tree.id}`)}
  {#if entry.kind === 'collection'}
    {@const c = entry.collection}
    <section class="entry" aria-labelledby={`collection-${c.ID}`}>
      <div class="head titled">
        <h2 id={`collection-${c.ID}`}><bdi>{nameOf(c)}</bdi></h2>
        <p class="who">
          <bdi>{whereOf(c.Server, machine)}</bdi> ·
          <bdi>{agentText(requesterName(c.Requester))}</bdi>
        </p>
      </div>
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- collectionHref is the app's own path, escaped -->
      <a class="collection" href={collectionHref(c.ID)}>
        <span class="visually-hidden">
          <bdi>{nameOf(c)}</bdi>{#if c.Title}, {filesCount(c.Files.length)}{/if}
        </span>
        <Thumbs collection={c} />
        {#if openedLabel(c.Opened)}<time datetime={c.Opened}>{openedLabel(c.Opened)}</time>{/if}
        <span class="go"><Icon name="forward" size={18} /></span>
      </a>
    </section>
  {:else}
    {@const tree = entry.tree}
    <section class="entry" aria-labelledby={`tree-${tree.id}`}>
      <div class="head">
        <h2 id={`tree-${tree.id}`}><bdi>{agentText(tree.name)}</bdi></h2>
        <p class="who"><bdi>{tree.where}</bdi> · <bdi>{agentText(tree.requester)}</bdi></p>
        <p class="root"><bdi>{agentText(tree.root)}</bdi></p>
      </div>
      <ul>
        {#each tree.docs as doc (doc.path)}
          <li>
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- readerHref is the app's own path, escaped -->
            <a href={doc.href}>
              <span class="icon"><Icon name="document" size={22} /></span>
              <span class="name">
                <bdi class="title">{agentText(doc.title)}</bdi>
                {#if doc.folder}<bdi class="folder">{agentText(doc.folder)}</bdi>{/if}
              </span>
              {#if openedLabel(doc.opened)}
                <time datetime={doc.opened}>{openedLabel(doc.opened)}</time>
              {/if}
              <span class="go"><Icon name="forward" size={18} /></span>
            </a>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/each}

<style>
  .entry {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .head {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: baseline;
    gap: 2px 12px;
    padding: 0 4px;
  }

  /* A title may be long: who showed it goes below it rather than beside it in a sliver. */
  .titled {
    display: flex;
    flex-wrap: wrap;
  }

  h2 {
    margin: 0;
    font-family: var(--nh-font-display);
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }

  .who {
    margin: 0;
    color: var(--nh-muted);
    font-size: 14px;
  }

  .root {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--nh-muted);
    font-family: var(--nh-font-mono);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  ul {
    margin: 0;
    padding: 4px;
    list-style: none;
    border-radius: var(--nh-radius-l);
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
  }

  li + li {
    border-top: 1px solid var(--nh-line);
  }

  a {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px 12px;
    border-radius: var(--nh-radius-m);
    color: var(--nh-text);
    text-decoration: none;
    transition:
      transform 150ms ease-out,
      background-color 150ms ease-out;
  }

  a:hover {
    background: var(--nh-raised);
  }

  a:active {
    transform: scale(0.96);
  }

  a:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }

  .icon,
  .go {
    flex: none;
    display: flex;
    color: var(--nh-muted);
  }

  .name {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .title {
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .folder {
    color: var(--nh-muted);
    font-family: var(--nh-font-mono);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  time {
    flex: none;
    color: var(--nh-muted);
    font-size: 14px;
    font-variant-numeric: tabular-nums;
  }

  .collection {
    padding: 12px 16px 12px 12px;
    border-radius: var(--nh-radius-l);
    background: var(--nh-surface);
    box-shadow: var(--pwa-card);
  }

  /* A date with its year goes on two lines rather than take the pictures' room. */
  .collection time {
    max-width: 56px;
    text-align: end;
  }
</style>
