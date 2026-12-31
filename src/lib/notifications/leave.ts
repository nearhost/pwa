declare global {
  interface Window {
    /** Stands in for going to an address, in the end-to-end tests: location.href can't be replaced. */
    nearhostLeave?: (url: string) => void;
  }
}

/**
 * Goes to an address outside the app in the app's own window: on iOS the one way out of it, to
 * Safari through its x-safari-https scheme, which leaves the app as it is behind it.
 */
export function leave(url: string) {
  if (window.nearhostLeave) window.nearhostLeave(url);
  else location.href = url;
}
