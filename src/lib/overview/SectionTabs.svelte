<script lang="ts">
  // The app's sections as a bar at the bottom, where the screen is too narrow for the sidebar.
  import { page } from '$app/state';
  import { resolve } from '$app/paths';
  import Icon from '#lib/ui/Icon.svelte';
  import { appState } from '#lib/state.svelte.js';
  import { notifications } from '#lib/notifications/list.svelte.js';
  import { waitingCount } from './model.js';

  const waiting = $derived(waitingCount(appState.state));
  const path = $derived(page.url.pathname);
  // Files has pages of its own below it, which are Files too.
  const files = $derived(path === '/files' || path.startsWith('/files/'));
</script>

<div class="tabs">
  <a href={resolve('/')} aria-current={path === '/' ? 'page' : undefined}>
    <Icon name="overview" size={24} stroke={path === '/' ? 2 : 1.5} />Overview
  </a>
  <a href={resolve('/waiting')} aria-current={path === '/waiting' ? 'page' : undefined}>
    <Icon name="waiting" size={24} stroke={path === '/waiting' ? 2 : 1.5} />Waiting
    {#if waiting > 0}<span class="badge">{waiting}</span>{/if}
  </a>
  {#if notifications.status !== 'unsupported'}
    <a
      href={resolve('/notifications')}
      aria-current={path === '/notifications' ? 'page' : undefined}
    >
      <Icon name="bell" size={24} stroke={path === '/notifications' ? 2 : 1.5} />Alerts
      {#if notifications.unread > 0}
        <span class="badge unread">
          {notifications.unread > 99 ? '99+' : notifications.unread}<span class="visually-hidden">
            &nbsp;unread
          </span>
        </span>
      {/if}
    </a>
  {/if}
  <a href={resolve('/files')} aria-current={files ? 'page' : undefined}>
    <Icon name="document" size={24} stroke={files ? 2 : 1.5} />Files
  </a>
  <a href={resolve('/machine')} aria-current={path === '/machine' ? 'page' : undefined}>
    <Icon name="device" size={24} stroke={path === '/machine' ? 2 : 1.5} />Machine
  </a>
</div>

<style>
  .tabs {
    display: flex;
    padding: 6px 8px var(--pwa-inset-bottom);
  }

  a {
    position: relative;
    /* All as wide as each other, whatever their words. */
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    min-height: 48px;
    padding-top: 6px;
    color: var(--nh-muted);
    font-size: 11px;
    text-decoration: none;
  }

  a[aria-current='page'] {
    color: var(--nh-accent);
    font-weight: 600;
  }

  a:focus-visible {
    outline: 2px solid var(--nh-accent);
    outline-offset: -2px;
    border-radius: var(--nh-radius-m);
  }

  .badge {
    position: absolute;
    top: 2px;
    left: 54%;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--pwa-starting);
    color: var(--pwa-on-warn);
    font-size: 11px;
    font-weight: 600;
  }

  .badge.unread {
    background: var(--nh-accent);
    color: var(--nh-accent-ink);
  }

  /* "99+" stays within its own section on the narrowest screens. */
  @media (max-width: 359px) {
    .badge {
      left: auto;
      right: 0;
    }
  }
</style>
