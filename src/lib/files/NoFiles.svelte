<script lang="ts">
  // No files yet: what will show up here.
  import Icon from '#lib/ui/Icon.svelte';
</script>

<div class="empty">
  <span class="icon"><Icon name="document" size={44} /></span>
  <h2>No files yet</h2>
  <p>Documents, images, video and audio that an agent shows you appear here.</p>
</div>

<style>
  .empty {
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

  h2 {
    margin: 0;
    color: var(--nh-text);
    font-family: var(--nh-font-display);
    font-size: 22px;
    font-weight: 600;
  }

  p {
    margin: 0;
    max-width: 420px;
    color: var(--nh-body);
    line-height: 1.55;
  }
</style>
