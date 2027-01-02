// What the device itself shows of the notifications outside the app: the badge on its icon, and
// those delivered to it that it still lists. Both are best effort, and neither ever fails: not every
// browser has them, and iOS keeps delivered ones in Notification Center whatever the app says.

import type { NotificationSource } from '#lib/api/types.js';

/** Puts the number of unread ones on the app's icon, or nothing for 0. */
export async function showBadge(unread: number): Promise<void> {
  // Not in every browser, whatever the types say.
  const device: Partial<Pick<Navigator, 'setAppBadge' | 'clearAppBadge'>> = navigator;
  try {
    if (unread > 0) await device.setAppBadge?.(unread);
    else await device.clearAppBadge?.();
  } catch {
    // Such as without the permission to notify.
  }
}

/** What the service worker notes on one it shows (see shown in payload.ts). */
export interface DeliveredData {
  id?: string;
  core?: string;
  source?: NotificationSource;
  approval?: string;
}

/** Closes the delivered ones that are over. */
export async function closeDelivered(isOver: (data: DeliveredData) => boolean): Promise<void> {
  const { serviceWorker }: Partial<Pick<Navigator, 'serviceWorker'>> = navigator;
  try {
    const registration = await serviceWorker?.getRegistration();
    for (const n of (await registration?.getNotifications()) ?? []) {
      if (isOver((n.data ?? {}) as DeliveredData)) n.close();
    }
  } catch {
    // They stay, as they do on iOS.
  }
}
