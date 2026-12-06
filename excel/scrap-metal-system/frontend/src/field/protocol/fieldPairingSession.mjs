import { decodeFieldJoinReceipt, decodeFieldQualification } from './fieldPairingCodec.mjs';

// Private lifecycle. Optional store belongs to trusted composition, never React.
// Ports still own verified network origin/authentication; disk is not authority.
// invalidate does not revoke a server qualification or delete external business/unknown queues.
const clone = value => structuredClone(value);
const failure = code => Object.assign(new Error(code), { code });
// HTTP 4xx other than 408 is the server's answer that it did not process the join (wrong/expired code, not found, throttled).
function refusedWithoutIssuing(error) {
  return error?.code === 'FIELD_HTTP_REJECTED' && Number.isInteger(error.status) && error.status >= 400 && error.status < 500 && error.status !== 408;
}
export function createFieldPairingSession({ ports, createWorkClient, qualificationStore, allocateClientSessionKey = () => crypto.randomUUID() }) {
  if (!ports || ['join', 'qualification', 'leave'].some(key => typeof ports[key] !== 'function')) {
    throw failure('FIELD_PORTS_INVALID');
  }
  if (createWorkClient !== undefined && typeof createWorkClient !== 'function') throw failure('FIELD_PORTS_INVALID');
  if (qualificationStore !== undefined && (!qualificationStore ||
    ['read','beginPairing','abandonPairing','rememberIssued','activate','markLeaving','revoke'].some(key => typeof qualificationStore[key] !== 'function') ||
    typeof allocateClientSessionKey !== 'function')) throw failure('FIELD_PORTS_INVALID');
  let generation = 0, receipt = null, workClient = null, state = Object.freeze({ status: 'idle', error: '', revision: 0 });
  let privateRow = null, workLifetime = null;
  const listeners = new Set();
  function publish(status, error = '') {
    state = Object.freeze({ status, error, revision: generation });
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* A consumer failure never changes credential/lifecycle state. */ }
    }
  }
  let pairFlight = null, leaveFlight = null, restoreFlight = null, pairCode = null;
  const current = token => { if (token !== generation) throw failure('FIELD_OPERATION_SUPERSEDED'); };
  function stopWorkLifetime() {
    const old = workLifetime; workLifetime = null; old?.abort();
  }
  function callWorkFactory(joined, token, restoring) {
    stopWorkLifetime(); current(token);
    if (qualificationStore) workLifetime = new AbortController();
    const context = qualificationStore ? Object.freeze({ clientSessionKey: privateRow.clientSessionKey,
      binding: Object.freeze(clone(privateRow.binding)), restoring, signal: workLifetime.signal }) : undefined;
    return createWorkClient(clone(joined), context);
  }
  function attachWorkClient(made, token) {
    const methods = ['prepare', 'send', 'queryOutcome', 'readSnapshotV2'];
    current(token);
    // No private store, receipt or context is included in the public capability.
    if (made && Object.hasOwn(made, 'readCatalog')) methods.push('readCatalog');
    if (made && Object.hasOwn(made, 'readDiscardEligibility')) methods.push('readDiscardEligibility');
    if (made && Object.hasOwn(made, 'readWorks')) methods.push('readWorks');
    if (made && Object.hasOwn(made, 'replay')) methods.push('replay'); // same request again after a cannot-tell query (fieldKernelClient.replay)
    if (!made || ![Object.prototype, null].includes(Object.getPrototypeOf(made)) ||
      Reflect.ownKeys(made).length !== methods.length || methods.some(key => {
        const d = Object.getOwnPropertyDescriptor(made, key);
        return !d || !d.enumerable || !Object.hasOwn(d, 'value') || typeof d.value !== 'function';
      })) throw failure('FIELD_PORTS_INVALID');
    workClient = Object.freeze({ ...made });
  }
  function makeWorkClient(joined, token) {
    if (createWorkClient) attachWorkClient(callWorkFactory(joined, token, false), token);
  }
  async function makePersistentWorkClient(joined, token, restoring = false) {
    // Native owner acquisition / journal opening may be asynchronous. Nothing
    // is published paired or attached until that private capability is ready.
    if (createWorkClient) attachWorkClient(await callWorkFactory(joined, token, restoring), token);
  }
  async function saveIssued(joined, token) {
    const saved = await qualificationStore.rememberIssued({expectedRevision: privateRow.revision, receipt: joined});
    current(token); privateRow = saved;
  }
  async function activate(token) {
    if (privateRow.phase !== 'issued-unverified') return;
    const saved = await qualificationStore.activate({expectedRevision: privateRow.revision});
    current(token); privateRow = saved;
  }
  function pair(code) {
    if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) return Promise.reject(failure('INVALID_PAIRING_CODE'));
    if (leaveFlight || restoreFlight) return Promise.reject(failure('FIELD_OPERATION_BUSY'));
    if (pairFlight) return pairCode === code ? pairFlight : Promise.reject(failure('FIELD_OPERATION_BUSY'));
    if (receipt) return state.status === 'paired' ? Promise.resolve({ status: 'paired' }) :
      Promise.reject(failure('FIELD_SESSION_REQUIRES_VERIFICATION'));
    const token = generation;
    pairCode = code;
    const operation = (async () => {
      try {
        await Promise.resolve(); // Establish flight and publish before invoking a reentrant port/listener.
        current(token);
        if (qualificationStore) {
          const stored = await qualificationStore.read(); current(token); privateRow = stored;
          if (stored && stored.phase !== 'revoked') {
            // An explicit restore or original exit is required. Never substitute
            // a new terminal/client key merely because this page has no memory.
            receipt = stored.receipt ? clone(decodeFieldJoinReceipt(stored.receipt)) : null;
            throw failure('FIELD_SESSION_REQUIRES_VERIFICATION');
          }
          const pending = await qualificationStore.beginPairing({clientSessionKey: allocateClientSessionKey()});
          current(token); privateRow = pending;
        }
        let issuedReceipt;
        try { issuedReceipt = await ports.join(code); }
        catch (error) {
          // A definite refusal means nothing was issued, so the pending row is released and the page can pair again.
          // Anything else (lost response, 5xx, timeout, unreadable body) may have issued a terminal and stays quarantined.
          if (qualificationStore && refusedWithoutIssuing(error)) {
            const released = await qualificationStore.abandonPairing({expectedRevision: privateRow.revision, reason: 'JOIN_REFUSED', at: Date.now()});
            current(token); privateRow = released;
          }
          throw error;
        }
        const joined = decodeFieldJoinReceipt(issuedReceipt);
        current(token);
        // A known issued receipt is retained even when its qualification check fails.
        receipt = clone(joined);
        if (qualificationStore) await saveIssued(joined, token);
        const qualified = decodeFieldQualification(await ports.qualification(clone(joined)));
        current(token);
        if (Object.keys(joined.qualification).some(key => qualified[key] !== joined.qualification[key])) throw failure('FIELD_RECEIPT_INVALID');
        if (qualificationStore) await activate(token);
        if (qualificationStore) await makePersistentWorkClient(joined, token);
        else makeWorkClient(joined, token);
        receipt = clone(joined); publish('paired'); current(token);
        return { status: 'paired' };
      } catch {
        current(token);
        workClient = null; stopWorkLifetime(); current(token);
        const code = receipt ? 'FIELD_QUALIFICATION_FAILED' : unknownPairing() ? 'FIELD_PAIRING_UNKNOWN' : 'FIELD_PAIRING_FAILED';
        publish('error', code);
        throw failure(code);
      }
    })();
    const flight = operation.finally(() => { if (token === generation) { pairFlight = null; pairCode = null; } });
    pairFlight = flight;
    publish('pending');
    return flight;
  }
  // A stored join whose outcome was never learned: the server may have issued a terminal this page cannot use.
  const unknownPairing = () => !!qualificationStore && privateRow?.phase === 'pairing-unknown' && !receipt;
  // A person at the device confirms (one tap) that an unknown pairing is given up. Only that state qualifies; the
  // server may keep an unused terminal, which the office can clear. Recorded in the store's audit trail, nothing deleted.
  function abandonPairing() {
    if (!qualificationStore) return Promise.reject(failure('FIELD_ABANDON_REFUSED'));
    if (pairFlight || leaveFlight || restoreFlight) return Promise.reject(failure('FIELD_OPERATION_BUSY'));
    const token = generation;
    return (async () => {
      try {
        const stored = await qualificationStore.read(); current(token); privateRow = stored;
        if (!unknownPairing()) throw failure('FIELD_ABANDON_REFUSED');
        const released = await qualificationStore.abandonPairing({ expectedRevision: stored.revision, reason: 'PAIRING_UNKNOWN_ABANDONED', at: Date.now() });
        current(token); privateRow = released; receipt = null; workClient = null; publish('idle');
        return { status: 'idle' };
      } catch (error) { throw error?.code === 'FIELD_ABANDON_REFUSED' ? error : failure('FIELD_ABANDON_FAILED'); }
    })();
  }
  function restore() {
    if (!qualificationStore) return Promise.reject(failure('FIELD_RECOVERY_UNAVAILABLE'));
    if (restoreFlight) return restoreFlight;
    if (pairFlight || leaveFlight) return Promise.reject(failure('FIELD_OPERATION_BUSY'));
    if (state.status === 'paired') return Promise.resolve({status: 'paired'});
    const token = generation;
    const operation = (async () => {
      try {
        await Promise.resolve(); current(token);
        const stored = await qualificationStore.read(); current(token); privateRow = stored;
        if (!stored || stored.phase === 'revoked') {
          receipt = null; workClient = null; stopWorkLifetime(); current(token);
          publish('idle'); current(token); return {status: 'idle'};
        }
        if (stored.phase === 'pairing-unknown') {
          // A known in-memory issued receipt may be saved after a disk failure.
          // A fresh page must never invent the receipt of an unknown join.
          if (!receipt) throw failure('FIELD_PAIRING_FAILED');
          await saveIssued(receipt, token);
        }
        receipt = clone(decodeFieldJoinReceipt(privateRow.receipt));
        if (privateRow.phase === 'leaving') throw failure('FIELD_LEAVE_FAILED');
        const joined = clone(receipt);
        const qualified = decodeFieldQualification(await ports.qualification(clone(joined))); current(token);
        if (Object.keys(joined.qualification).some(key => qualified[key] !== joined.qualification[key])) throw failure('FIELD_RECEIPT_INVALID');
        await activate(token);
        await makePersistentWorkClient(joined, token, true);
        publish('paired'); current(token); return {status: 'paired'};
      } catch {
        current(token); workClient = null; stopWorkLifetime(); current(token);
        const code = privateRow?.phase === 'leaving' ? 'FIELD_LEAVE_FAILED' :
          receipt ? 'FIELD_QUALIFICATION_FAILED' : unknownPairing() ? 'FIELD_PAIRING_UNKNOWN' : 'FIELD_PAIRING_FAILED';
        publish('error', code); throw failure(code);
      }
    })();
    const flight = operation.finally(() => {if (token === generation) restoreFlight = null;});
    restoreFlight = flight; publish('pending'); return flight;
  }
  function leave() {
    if (leaveFlight) return leaveFlight;
    if (pairFlight || restoreFlight) return Promise.reject(failure('FIELD_OPERATION_BUSY'));
    if (!receipt) return Promise.reject(failure('FIELD_SESSION_REQUIRED'));
    const token = generation, original = clone(receipt);
    const operation = (async () => {
      try {
        await Promise.resolve(); current(token);
        if (qualificationStore) {
          // If join returned but its receipt commit failed, save that SAME
          // receipt first. Failed persistence prevents exit dispatch as well.
          if (privateRow?.phase === 'pairing-unknown') await saveIssued(original, token);
          if (privateRow?.phase !== 'leaving') {
            const saved = await qualificationStore.markLeaving({expectedRevision: privateRow?.revision});
            current(token); privateRow = saved;
          }
        }
        const result = await ports.leave(clone(original)); current(token);
        if (result !== undefined) throw failure('FIELD_LEAVE_INVALID');
        if (qualificationStore) {
          const saved = await qualificationStore.revoke({expectedRevision: privateRow.revision});
          current(token); privateRow = saved;
        }
        receipt = null; workClient = null; publish('idle'); current(token);
        return { status: 'left' };
      } catch {
        current(token);
        // Keep original private receipt for an explicit same-qualification leave retry only.
        publish('error', 'FIELD_LEAVE_FAILED');
        throw failure('FIELD_LEAVE_FAILED');
      }
    })();
    const flight = operation.finally(() => { if (token === generation) leaveFlight = null; });
    leaveFlight = flight; stopWorkLifetime();
    if (token === generation) publish('leaving');
    return flight;
  }
  function invalidate() {
    generation++; receipt = null; workClient = null; privateRow = null;
    pairFlight = null; leaveFlight = null; restoreFlight = null; pairCode = null;
    stopWorkLifetime();
    publish('idle');
  }
  function subscribe(listener) {
    if (typeof listener !== 'function') throw failure('FIELD_LISTENER_INVALID');
    listeners.add(listener); return () => listeners.delete(listener);
  }
  function getWorkClient() {
    if (state.status !== 'paired' || !workClient) throw failure('FIELD_WORK_CLIENT_UNAVAILABLE');
    return workClient;
  }
  // Read-only: which shift this terminal is working in ('TEST' | 'LIVE'), so the home can say it. null until paired.
  const getShiftMode = () => (state.status === 'paired' && receipt?.qualification?.mode) || null;
  return { pair, restore, abandonPairing, leave, invalidate, getWorkClient, getSnapshot: () => state, getShiftMode, subscribe };
}
