import { openFieldQualificationStore } from './fieldQualificationStore.mjs';
import { acquireFieldRecoveryLifetime } from './fieldRecoveryLifetime.mjs';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { createQualifiedFieldKernelClient } from './fieldQualifiedClient.mjs';

const failure = code => Object.assign(new Error(code), { code });
const storeMethods = ['read', 'readAudit', 'beginPairing', 'abandonPairing', 'rememberIssued', 'activate', 'markLeaving', 'revoke'];

// Composition root helper for the persistent (real-mode) path. It only wires the existing private
// capabilities together; it adds no storage format, no credential handling and no new authority.
//  - qualificationStore: the IndexedDB store opens asynchronously but the pairing session is created
//    synchronously, so the session gets a lazy proxy that opens it once, on first use.
//  - createWorkClient(receipt, context): holds the recovery lifetime (the Web Lock) for this qualification,
//    opens the journal under that owner, then builds the qualified kernel client. No lock = read-only
//    = no client: a second tab or a lost lock never writes.
//  - getRecoveryContext(client): the exact two-key private context createFieldWorkConnection expects.
//    The session publishes a copy of the client's methods, so the context is keyed by the `send`
//    function, which the copy shares, never by object identity.
export function createFieldPersistentComposition({ apiBaseUrl, getPairingSession, createClient = createQualifiedFieldKernelClient,
  clientOptions = {}, openStore = openFieldQualificationStore, acquireLifetime = acquireFieldRecoveryLifetime,
  openJournal = openFieldRecoveryJournal, indexedDB = globalThis.indexedDB, keyRange = globalThis.IDBKeyRange,
  locks = globalThis.navigator?.locks } = {}) {
  if (typeof getPairingSession !== 'function') throw new TypeError('field composition: pairing session getter required');
  let storePromise = null;
  const store = () => {
    storePromise ??= openStore({ apiBaseUrl, indexedDB }).catch(error => { storePromise = null; throw error; });
    return storePromise;
  };
  const qualificationStore = Object.freeze(Object.fromEntries(storeMethods.map(method => [method, (...args) => store().then(s => s[method](...args))])));
  const contexts = new WeakMap();

  async function createWorkClient(receipt, context) {
    if (!context) throw failure('FIELD_PERSISTENCE_UNAVAILABLE');
    const lifetime = await acquireLifetime({ binding: context.binding, locks, signal: context.signal });
    if (lifetime?.status !== 'owned') throw failure('FIELD_RECOVERY_OWNER_UNAVAILABLE');
    let journal;
    try {
      journal = await openJournal({ owner: lifetime.owner, indexedDB, keyRange });
      const pairingSession = getPairingSession();
      const client = createClient({ pairingSession, baseUrl: apiBaseUrl, session: receipt,
        clientSessionKey: context.clientSessionKey, ...clientOptions });
      const canUse = () => { try { lifetime.owner.assertActive(); return true; } catch { return false; } };
      contexts.set(client.send, Object.freeze({ journal, canUse }));
      // The lifetime ends with the qualification (abort) or the tab; the journal handle ends with it.
      lifetime.closed.then(() => journal.close(), () => journal.close());
      return client;
    } catch (error) {
      try { journal?.close(); } catch { /* The lock release below is what matters. */ }
      await lifetime.close().catch(() => {});
      throw error;
    }
  }

  function getRecoveryContext(client) {
    const found = typeof client?.send === 'function' ? contexts.get(client.send) : undefined;
    if (!found) throw failure('FIELD_PERSISTENCE_UNAVAILABLE');
    return found;
  }

  return Object.freeze({ qualificationStore, createWorkClient, getRecoveryContext });
}
