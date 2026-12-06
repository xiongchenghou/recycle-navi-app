import {createFieldKernelClient} from './fieldKernelClient.mjs';

export function createQualifiedFieldKernelClient({pairingSession, ...options}) {
  if (!pairingSession || typeof pairingSession.getSnapshot !== 'function' || typeof pairingSession.getWorkClient !== 'function')
    throw new TypeError('field client: pairing session required');
  const revision = pairingSession.getSnapshot().revision;
  const extraGuard = options.canDispatch;
  if (extraGuard !== undefined && typeof extraGuard !== 'function')
    throw new TypeError('field client: invalid write guard');
  // The factory runs during pairing; eligibility is checked at dispatch, not
  // inferred from the receipt or restored just because a terminal pairs again.
  const client = createFieldKernelClient({...options, canDispatch() {
    const current = pairingSession.getSnapshot();
    if (current.status !== 'paired' || current.revision !== revision) return false;
    // A successful leave/re-pair does not increment the legacy public revision.
    // Match the current private capability as well; the session copies methods,
    // not their identity, and never exposes credentials through this comparison.
    try {
      return pairingSession.getWorkClient().send === client.send &&
        (extraGuard === undefined || extraGuard() === true);
    } catch { return false; }
  }});
  return client;
}
