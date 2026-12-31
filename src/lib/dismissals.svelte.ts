// A signal that a dismissal was made, of an opened document or of the overview's offer of
// notifications. Dismissals are kept in settings, outside Svelte's reach, so whatever shows them
// reads `dismissals.version` to be told to read them again.
export const dismissals = $state({ version: 0 });
