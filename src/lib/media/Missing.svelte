<script lang="ts">
  // What a page of files says when what it is for isn't there, and where to go instead.
  import Icon from '#lib/ui/Icon.svelte';

  let { says, href, link }: { says: string; href: string; link: string } = $props();
</script>

<div class="panel">
  <span class="icon"><Icon name="document" size={44} /></span>
  <p>{says}</p>
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the app's own path, escaped -->
  <a {href}>{link}</a>
</div>

<style>
  .panel {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 24px 36px 60px;
    text-align: center;
  }

  .icon {
    display: flex;
    color: var(--nh-muted);
  }

  p {
    margin: 0;
    color: var(--nh-body);
  }

  a {
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    color: var(--nh-text);
    text-underline-offset: 3px;
    text-decoration-color: var(--nh-muted);
  }

  a:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: 2px;
  }
</style>
