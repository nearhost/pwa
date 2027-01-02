/**
 * Calls run every ms while the page is in view, counted anew each time it comes back, until the
 * returned function is called. Not as it comes back: the stream attaches anew then, which is where
 * a screen reads what it shows.
 */
export function whileShown(run: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const count = () => {
    clearInterval(timer);
    if (document.visibilityState === 'visible') timer = setInterval(run, ms);
  };
  document.addEventListener('visibilitychange', count);
  count();
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', count);
  };
}
