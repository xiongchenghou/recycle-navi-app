// What the connected home does on its own with the work list. A failure is not retried here: it waits for a tap.
export function homeLoadAction(state) {
  if (state.error) return null;
  if (state.status === 'idle') return 'loadFirst';
  if (state.status === 'partial' && !state.complete) return 'loadMore';
  return null;
}
