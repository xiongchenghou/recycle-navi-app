// When a person may give up a request whose outcome is unknown: the server must have answered "cannot tell"
// (RESULT_UNKNOWN or RESULT_EXPIRED) to this many consecutive queries, and this much time must have passed since the request
// was handed to the network. Both are configuration, not business logic spread over the screens.
export const ABANDON_MIN_UNKNOWN_QUERIES = 2;
export const ABANDON_MIN_AGE_MS = 5 * 60 * 1000;
const CANNOT_TELL = new Set(['RESULT_UNKNOWN', 'RESULT_EXPIRED']);

export function createAbandonTracker({ policy = {}, now = () => Date.now() } = {}) {
  const minUnknownQueries = policy.minUnknownQueries ?? ABANDON_MIN_UNKNOWN_QUERIES, minAgeMs = policy.minAgeMs ?? ABANDON_MIN_AGE_MS;
  const counts = new Map(), dispatched = new Map();
  return Object.freeze({
    // A (re)send starts a fresh count and a fresh clock.
    markDispatched(key, at) { dispatched.set(key, at); counts.delete(key); },
    // Only a definite "cannot tell" counts; any other answer resets, a temporary outage neither counts nor resets.
    noteQuery(key, result) {
      if (result?.outcome === 'unknown') { if (CANNOT_TELL.has(result.reasonCode)) counts.set(key, (counts.get(key) ?? 0) + 1); return; }
      counts.delete(key);
    },
    // How many consecutive cannot-tell answers this request has had since it was (re)sent.
    unknownCount(key) { return counts.get(key) ?? 0; },
    eligible(key) { return (counts.get(key) ?? 0) >= minUnknownQueries && now() - (dispatched.get(key) ?? -Infinity) >= minAgeMs; },
  });
}
