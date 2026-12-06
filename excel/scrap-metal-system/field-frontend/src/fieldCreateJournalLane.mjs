import { captureFieldJournalValue as capture } from './fieldRecoveryJournal.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };
const identity = Object.freeze({ workId: null, lineId: null, readingId: null });
const blank = { itemId: '', unitCode: '', weight: '', deductionWeight: '' };

// Journal lane for the one in-flight work creation of a qualification (the create row has a null identity).
// It persists the exact original before the network, records a known result, settles with the created work's view
// (which also establishes that work's client sequence), and exposes the unresolved original for recovery after a reload.
// It does not send anything, infer an outcome or retry.
export function createFieldCreateJournalLane({ journal, canUse = () => true }) {
  if (!journal || ['read', 'create', 'commitPrepared', 'markResolved', 'settle', 'readOperation', 'releaseRejected', 'releaseUnsent', 'markDispatching', 'abandonUnresolved', 'readDispatch'].some(k => typeof journal[k] !== 'function') ||
    typeof canUse !== 'function') fail('FIELD_CREATE_JOURNAL_INVALID');
  let tail = Promise.resolve();
  const queue = operation => {
    const next = tail.then(async () => { if (!canUse()) fail('FIELD_CREATE_JOURNAL_INACTIVE'); const value = await operation(); if (!canUse()) fail('FIELD_CREATE_JOURNAL_INACTIVE'); return value; });
    tail = next.catch(() => {}); return next;
  };
  const created = prepared => { const p = capture(prepared); if (p.requestKind !== 'createWork') fail('FIELD_CREATE_JOURNAL_INVALID'); return p; };
  async function row() { return journal.read(identity); }
  async function required() { const value = await row(); if (!value) fail('FIELD_CREATE_JOURNAL_MISSING'); return value; }
  return Object.freeze({
    beforeSend(prepared) {
      const p = created(prepared);
      return queue(async () => {
        const existing = (await row()) ?? await journal.create({ ...identity, acceptedRaw: blank, latestIntent: null });
        if (existing.original !== null) fail('FIELD_CREATE_RECOVERY_REQUIRED');
        return journal.commitPrepared({ identity, expectedRevision: existing.revision, prepared: p }, () => {});
      });
    },
    // Last step before the network (see journal.markDispatching); a failure here means the caller must not send.
    markDispatching(prepared, at) {
      const p = created(prepared);
      return queue(async () => journal.markDispatching({ identity, expectedRevision: (await required()).revision, prepared: p, ...(at === undefined ? {} : { at }) }));
    },
    // Releases an original that was committed but never handed to the network (no marker, no outcome); refuses otherwise.
    releaseUnsent(prepared) {
      const p = created(prepared);
      return queue(async () => journal.releaseUnsent({ identity, expectedRevision: (await required()).revision, prepared: p }));
    },
    // Confirmed give-up of a possibly-sent create whose outcome can never be learned (see journal.abandonUnresolved).
    abandonUnresolved(prepared, { at }) {
      const p = created(prepared);
      return queue(async () => journal.abandonUnresolved({ identity, expectedRevision: (await required()).revision, prepared: p, reason: 'UNKNOWN_ABANDONED', at }));
    },
    resolved(prepared, result) {
      const p = created(prepared), r = capture(result);
      return queue(async () => journal.markResolved({ identity, expectedRevision: (await required()).revision, prepared: p, result: r }));
    },
    settle(prepared, view) {
      const p = created(prepared), v = capture(view, true);
      return queue(async () => journal.settle({ identity, expectedRevision: (await required()).revision, prepared: p, view: v }));
    },
    releaseRejected(prepared) {
      const p = created(prepared);
      return queue(async () => journal.releaseRejected({ identity, expectedRevision: (await required()).revision, prepared: p }));
    },
    // The unresolved original and what is known about it, or null when nothing is outstanding.
    dispatchTime(prepared) { const p = created(prepared); return queue(async () => journal.readDispatch(p)); },
    pending() {
      return queue(async () => {
        const value = await row();
        if (!value || value.original === null) return null;
        const op = await journal.readOperation(value.original);
        return { prepared: value.original, phase: op ? op.phase : 'sent', result: op ? op.result : null };
      });
    },
  });
}
