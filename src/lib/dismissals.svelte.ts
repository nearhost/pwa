// A signal that a dismissal of an opened document was made. Dismissals are kept in settings, outside
// Svelte's reach, so whatever shows them reads `dismissals.version` to be told to read them again.
export const dismissals = $state({ version: 0 });
