// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
  /** package.json's version, defined by vite.config.ts. */
  const __NEARHOST_APP_VERSION__: string;

  namespace App {
    // interface Error {}
    // interface Locals {}
    // interface PageData {}
    interface PageState {
      /** What went wrong besides when a project was saved, shown on its page once it opens. */
      warnings?: import('#lib/api/types.js').Message[];
      /** The project was just saved: until the state has it, it is starting, not missing. */
      saved?: boolean;
      /** The files were just allowed: until the state has them, they are opening, not gone. */
      opening?: boolean;
      /** A file opened from its collection, which is the entry before this one in the history. */
      fromCollection?: boolean;
    }
    // interface Platform {}
  }
}

export {};
