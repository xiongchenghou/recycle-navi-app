import { captureFieldJournalValue as capture, FIELD_WORK_ROW } from './fieldRecoveryJournal.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const blank = { itemId: '', unitCode: '', weight: '', deductionWeight: '' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Journal lane for one work-level discardWork, journalled under the reserved work identity: the
// original before the network, the dispatch marker, the answer, and the settlement with the whole view. The row is created on first
// use (blank raw, no intent). It does not send anything, infer an outcome or retry.
export function createFieldWorkDiscardJournalLane({ journal, identity, canUse = () => true, currentRaw = () => null }) {
  const ids = capture(identity);
  if (!journal || ['read', 'create', 'commitPrepared', 'markResolved', 'settle', 'releaseUnsent', 'markDispatching', 'readDispatch', 'releaseRejected','readReadingRecovery','releaseDiscardHttpRefusal'].some(k => typeof journal[k] !== 'function') ||
    typeof canUse !== 'function' || typeof ids.workId !== 'string' || !UUID.test(ids.workId) || ids.lineId !== FIELD_WORK_ROW || ids.readingId !== FIELD_WORK_ROW) fail('FIELD_DISCARD_JOURNAL_INVALID');
  let tail = Promise.resolve();
  const queue = operation => {
    const next = tail.then(async () => { if (!canUse()) fail('FIELD_DISCARD_JOURNAL_INACTIVE'); const value = await operation(); if (!canUse()) fail('FIELD_DISCARD_JOURNAL_INACTIVE'); return value; });
    tail = next.catch(() => {}); return next;
  };
  const check = prepared => {
    const p = capture(prepared), c = p.command;
    if (p.requestKind !== 'producer' || p.workId !== ids.workId || c?.workId !== ids.workId || c.type !== 'discardWork') fail('FIELD_DISCARD_JOURNAL_INVALID');
    return p;
  };
  const row = () => journal.read(ids);
  const required = async () => { const value = await row(); if (!value) fail('FIELD_DISCARD_JOURNAL_MISSING'); return value; };
  return Object.freeze({
    restore() { return queue(() => journal.readReadingRecovery(ids)); },
    releaseHttpRefusal(prepared,status) { const p=check(prepared);return queue(async()=>journal.releaseDiscardHttpRefusal({identity:ids,expectedRevision:(await required()).revision,prepared:p,status})); },
    beforeSend(prepared) {
      const p = check(prepared);
      return queue(async () => {
        // The new row's accepted raw is what the view holds for the reading now (a lease settles only against matching inputs).
        const raw = currentRaw(), keys = Object.keys(blank);
        const accepted = raw && keys.every(k => typeof raw[k] === 'string') ? Object.fromEntries(keys.map(k => [k, raw[k]])) : blank;
        const existing = (await row()) ?? await journal.create({ ...ids, acceptedRaw: accepted, latestIntent: null });
        if (existing.original !== null) fail('FIELD_DISCARD_RECOVERY_REQUIRED');
        return journal.commitPrepared({ identity: ids, expectedRevision: existing.revision, prepared: p }, () => {});
      });
    },
    markDispatching(prepared, at) {
      const p = check(prepared);
      return queue(async () => journal.markDispatching({ identity: ids, expectedRevision: (await required()).revision, prepared: p, ...(at === undefined ? {} : { at }) }));
    },
    releaseUnsent(prepared) {
      const p = check(prepared);
      return queue(async () => journal.releaseUnsent({ identity: ids, expectedRevision: (await required()).revision, prepared: p }));
    },
    markResolved(prepared, result) {
      const p = check(prepared), r = capture(result);
      return queue(async () => journal.markResolved({ identity: ids, expectedRevision: (await required()).revision, prepared: p, result: r }));
    },
    // A refused request created nothing: let go of the original (after resolved/quarantined) so the next one is not parked behind it.
    releaseRejected(prepared) {
      const p = check(prepared);
      return queue(async () => journal.releaseRejected({ identity: ids, expectedRevision: (await required()).revision, prepared: p }));
    },
    settle(prepared, view) {
      const p = check(prepared), v = capture(view, true);
      return queue(async () => journal.settle({ identity: ids, expectedRevision: (await required()).revision, prepared: p, view: v }));
    },
  });
}
