import { createFieldWorkController } from './fieldWorkController.mjs';
import { createFieldCatalogReceiver } from './fieldCatalogReceiver.mjs';
import { createFieldSmallReadingController } from './fieldSmallReadingController.mjs';
import { createFieldWorkPolling } from './fieldWorkPolling.mjs';
import { createFieldWorkListReceiver } from './fieldWorkListReceiver.mjs';
import { createFieldWorkCardStatusReceiver } from './fieldWorkCardStatusReceiver.mjs';
import { createFieldReadingRemovalController } from './fieldReadingRemovalController.mjs';
import { createFieldReadingJournalLane } from './fieldReadingJournalLane.mjs';
import { createFieldWorkSequenceLane } from './fieldWorkSequenceLane.mjs';
import { createFieldRemovalJournalLane } from './fieldRemovalJournalLane.mjs';
import { createFieldSubmitJournalLane } from './fieldSubmitJournalLane.mjs';
import { createFieldWorkDiscardController } from './fieldWorkDiscardController.mjs';
import { createFieldWorkDiscardMemory } from './fieldWorkDiscardMemory.mjs';
import { createFieldWorkDiscardJournalLane } from './fieldWorkDiscardJournalLane.mjs';
import { createFieldWorkDiscardStorage } from './fieldWorkDiscardStorage.mjs';
import { createFieldSubmitController } from './fieldSubmitController.mjs';
import { FIELD_WORK_ROW } from './fieldRecoveryJournal.mjs';
import { createFieldCreateJournalLane } from './fieldCreateJournalLane.mjs';
import { createAbandonTracker } from './fieldAbandonPolicy.mjs';
import { assertFieldJournalOriginalEqual } from './fieldJournalRecovery.mjs';

// App lifetime owner, not a React render/effect owner: StrictMode and locale changes
// must not discard a creation outcome. Qualification changes do fence old work.
export function createFieldWorkConnection({ session, createController = createFieldWorkController, createReadingController = createFieldSmallReadingController,
  createRemovalController = createFieldReadingRemovalController, clock = globalThis, getRecoveryContext,
  abandonPolicy, leaseRenewMs, leaseWrites, now = () => Date.now() }) {
  if (!session || ['getSnapshot', 'subscribe', 'getWorkClient'].some(key => typeof session[key] !== 'function') ||
    typeof createController !== 'function' || typeof createReadingController !== 'function' || typeof createRemovalController !== 'function' ||
    (getRecoveryContext !== undefined && typeof getRecoveryContext !== 'function')) throw new TypeError('field work: invalid session');
  let client = null, controller = null, catalog = null, reading = null, readingWorkId = null, unsubscribeWork = null;
  let readActive = false, polling = null;
  let workList = null, workCardStatus = null;
  let removal = null, removalWorkId = null, submit = null, submitWorkId = null, unsubscribeSubmit = null;
  const discardControllers = new Map();
  let discardStorage = null;
  const sentWorks = new Map(); // workId -> the field part's version when the send was settled
  let recoveryContext = null, recoveryRevision = 0;
  let restoring = null, restorationError = false, hydratedWorkId = null, observedWorkId = null, workRevision = 0;
  const restoredChildren = new Set();
  const workSequences = new Map(); // Private qualification/work lifetime, never a React snapshot.
  const sequences = new Map(); // App-lifetime work counters, not presentation/qualification counters.
  const readingEntries = new Map(); // Current work only: explicit selection never guesses by product/name.
  const draftNumbers = new Map(); // Local display identity, not a server call/reading number.
  let draftCache = Object.freeze([]);
  const tracker = createAbandonTracker({ policy: abandonPolicy, now });
  const rawEqual=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&a[k]===b[k]);
  // The catalog can carry tare/dust (same test the new reading's inputs use). Products bring it through their defaults; an unassigned
  // (品名未入力・その他) reading has none, so the memory path must be told too or its tare is refused (FIELD_READING_UNAVAILABLE).
  const fullMeasurementAvailable=()=>['ready','partial'].includes(catalog?.getSnapshot().status)&&!catalog?.getSnapshot().error&&catalog.getSnapshot().items.some(p=>Object.hasOwn(p,'defaultDustRateRaw'));
  const initialInputs=()=>({weight:'',deductionWeight:'0',...(fullMeasurementAvailable()?{tareWeight:'0'}:{})});
  const readingKey = (lineId, readingId) => `${lineId}|${readingId}`;
  let abandonedKeys = new Set(); // every abandoned reading of the work: restored read-only, never compared with the server view
  let reviewKeys = new Set(); // lineId|readingId of readings whose abandoned request may still have been applied by the server
  const readingListeners = new Set();
  const failure = code => Object.assign(new Error(code), { code });
  function notifyReading() { draftCache = null; for (const listener of [...readingListeners]) { try { listener(); } catch { /* A consumer cannot change ownership. */ } } }
  // A work can be left unless a reading has a request in flight or an outcome nobody knows yet. An idle UNRECORDED draft is safe to leave
  // behind when the terminal journals (it is on disk and comes back, still marked as in progress, from its own bubble); without a journal it
  // would be lost, so there it still blocks.
  function canLeaveReading() {
    const durable = !!getRecoveryContext;
    return [...readingEntries.keys()].every(child => {
      const s = child.getSnapshot();
      if (child.hasPending() || ['unknown', 'recording', 'creating'].includes(s.status)) return false;
      return s.lineId === null || s.status === 'recorded' || durable;
    });
  }
  function readingsSettled() { return [...readingEntries.keys()].every(child=>!child.hasPending()); }
  // One work-level writer at a time: a deletion or a 送出 in flight blocks reading writes and each other.
  const discardBusy = (wid = controller?.getSnapshot()?.workId) => discardControllers.get(wid)?.hasPending() === true;
  function workBusy() { return !!(removal?.hasPending() || submit?.hasPending() || discardBusy()); }
  function mayWriteReading(child) { return child === reading && !!client && !workBusy() &&
    [...readingEntries.keys()].every(other=>other===child || !other.hasPending()); }
  // A refused first write (e.g. the reopen after 送出) created nothing: forget that draft so the screen is back on the detail and can try again.
  function guardCreate(child, promise) {
    return promise.catch(error => {
      if (child.getSnapshot().createRejected === true) { retireReading(child); getReadingController(); notifyReading(); }
      throw error;
    });
  }
  function retireReading(child) {
    readingEntries.get(child)?.unsubscribe?.(); readingEntries.delete(child);
    restoredChildren.delete(child);
    if (reading === child) { reading = null; readingWorkId = null; }
    child.invalidate();
  }
  function canLeaveWork() { return canLeaveReading() && !workBusy(); }
  // Memory terminals (/field) have no journal to abandon through. A reading the server has answered for (it holds no result of the request,
  // so the write rolled back) or that nothing is writing must not lock the work for good: the person may delete a row or the whole visit
  // (裁定 116), and the screen keeps the row's values itself. Refused while a write is on its way or the network has not answered yet —
  // that request may still land. If it had landed after all, the next read shows it as an ordinary row.
  function releaseUnsettledReadings(only) {
    if (getRecoveryContext || restoring) return false;
    const held = [...readingEntries.keys()].filter(child => {
      if (only && child !== only) return false;
      const s = child.getSnapshot();
      return child.hasPending() || (s.lineId !== null && s.status !== 'recorded');
    });
    const onItsWay = child => { const s = child.getSnapshot(); return ['recording', 'creating'].includes(s.status) || (s.status === 'unknown' && !((s.unknownQueries ?? 0) >= 1)); };
    if (held.some(onItsWay)) return false;
    for (const child of held) retireReading(child);
    if (held.length) { getReadingController(); notifyReading(); }
    return true;
  }
  function allocateSequence(boundWork) {
    if (getRecoveryContext) throw failure('FIELD_PERSISTENCE_UNAVAILABLE');
    const next = sequences.get(boundWork) ?? 0;
    if (!Number.isSafeInteger(next) || next < 0) throw failure('FIELD_COUNTER_EXHAUSTED');
    sequences.set(boundWork, next + 1); return next;
  }
  function privateRecoveryContext(boundClient) {
    if (!recoveryContext) {
      const revision = recoveryRevision;
      let value, d;
      try { value = getRecoveryContext(boundClient); d = value && Object.getOwnPropertyDescriptors(value); }
      catch { throw failure('FIELD_PERSISTENCE_UNAVAILABLE'); }
      if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Reflect.ownKeys(d).length !== 2 ||
        ['journal', 'canUse'].some(k => !d[k]?.enumerable || !Object.hasOwn(d[k], 'value')) || typeof d.canUse.value !== 'function' ||
        !d.journal.value || ['read', 'readNextSeq', 'readWorkRecovery', 'create', 'saveIntent', 'commitPrepared', 'markResolved', 'settle'].some(k => typeof d.journal.value[k] !== 'function'))
        throw failure('FIELD_PERSISTENCE_UNAVAILABLE');
      // A factory can synchronously trigger session subscribers. Its returned
      // old qualification context must not poison the replacement's cache.
      let current = false;
      try { current = revision === recoveryRevision && client === boundClient && session.getSnapshot().status === 'paired' && session.getWorkClient() === boundClient; }
      catch { /* No qualified private capability. */ }
      if (!current) throw failure('FIELD_PERSISTENCE_UNAVAILABLE');
      recoveryContext = { journal: d.journal.value, canUse: d.canUse.value };
    }
    return recoveryContext;
  }
  function durableReadingOptions(boundClient, parent, boundWork, getChild, restoreIdentity) {
    const context = privateRecoveryContext(boundClient);
    const canUse = () => {
      try { return recoveryContext === context && client === boundClient && context.canUse() === true && session.getSnapshot().status === 'paired' && session.getWorkClient() === boundClient; }
      catch { return false; }
    };
    const active = () => { if (!canUse()) throw failure('FIELD_PERSISTENCE_UNAVAILABLE'); };
    const mayDispatch = () => {
      const s = parent.getSnapshot();
      return canUse() && s.workId === boundWork && s.status === 'ready' && s.view?.kernel?.result?.state.lifecycle === 'open' && !restoring && !restorationError && mayWriteReading(getChild());
    };
    const writeActive = () => { if (!mayDispatch()) throw failure('FIELD_READING_UNAVAILABLE'); };
    active();
    let sequence = workSequences.get(boundWork);
    if (!sequence) {
      // This composition is for an already established work. New-work create
      // persistence must be wired before granting a missing-sequence exception.
      sequence = createFieldWorkSequenceLane({ journal: context.journal, workId: boundWork, canUse });
      workSequences.set(boundWork, sequence);
    }
    let lane = restoreIdentity ? createFieldReadingJournalLane({journal: context.journal, identity: restoreIdentity, canUse}) : null;
    let resumeRevision = null, dispatchRevision, firstAppendEpoch = null;
    const firstAppendActive = () => {
      const s=parent.getSnapshot(),v=s.view,k=v?.kernel?.result?.state;
      if(!restoreIdentity||v?.atCursor.epoch!==firstAppendEpoch||!k||k.lines[restoreIdentity.lineId]||
        k.deletedLineIds.includes(restoreIdentity.lineId)||k.deletedReadingIds.includes(restoreIdentity.readingId)||
        Object.values(k.lines).some(line=>Object.hasOwn(line.readings,restoreIdentity.readingId))||
        v.readingSources.some(r=>r.lineId===restoreIdentity.lineId||r.readingId===restoreIdentity.readingId))throw failure('FIELD_READING_RECOVERY_REQUIRED');
    };
    const required = () => { active(); if (!lane) throw failure('FIELD_PERSISTENCE_UNAVAILABLE'); return lane; };
    return {
      client: { ...boundClient, async queryOutcome(prepared) {
        const result = await boundClient.queryOutcome(prepared);
        tracker.noteQuery(readingKey(prepared.command?.lineId, prepared.command?.readingId ?? getChild()?.getSnapshot().readingId), result);
        return result;
      }, async send(prepared) {
        const first=firstAppendEpoch!==null&&(prepared.command.type==='appendReading'||prepared.command.type==='reopenFieldPartOnNewGoods');
        // Refused before anything was committed (the work is not ready to be written right now): nothing is outstanding, so this is
        // "not sent", never an unknown outcome to query.
        try{writeActive();if(first)firstAppendActive();}catch{throw failure('FIELD_READING_NOT_SENT');}
        await required().beforeDispatch(prepared,dispatchRevision);dispatchRevision=undefined;
        try{writeActive();if(first)firstAppendActive();}
        catch{
          // Committed but refused before fetch: provably unsent. Release it so it cannot park the whole work as an
          // unknown that no query can resolve; if the release itself fails the original stays parked (query only).
          try{await required().releaseUnsent(prepared);}catch{/* parked original keeps its query path */}
          throw failure('FIELD_READING_NOT_SENT');
        }
        // Fail closed: if the marker cannot be written the request is not sent (and, still unsent, is released).
        const dispatchedAt=now(),trackKey=readingKey(prepared.command.lineId,prepared.command.readingId??getChild()?.getSnapshot().readingId);
        try{await required().markDispatching(prepared,dispatchedAt);tracker.markDispatched(trackKey,dispatchedAt);}
        catch{
          try{await required().releaseUnsent(prepared);}catch{/* parked without a marker: the next lock holder releases it */}
          throw failure('FIELD_READING_NOT_SENT');
        }
        return boundClient.send(prepared);
      },
      // Replay (same requestId, same bytes) of an original this gate handed to the network: only with its dispatch marker,
      // re-marked with the new time (a resend restarts the give-up clock). Allowed while the reading is unknown (no write).
      async replay(prepared) {
        active(); if (parent.getSnapshot().workId !== boundWork || restoring || restorationError) throw failure('FIELD_REPLAY_UNAVAILABLE');
        if (!(await context.journal.readDispatch(prepared))) throw failure('FIELD_REPLAY_UNAVAILABLE');
        const at = now(), trackKey = readingKey(prepared.command.lineId, prepared.command.readingId ?? getChild()?.getSnapshot().readingId);
        await required().markDispatching(prepared, at); tracker.markDispatched(trackKey, at);
        return boundClient.replay(prepared);
      } },
      canWrite: mayDispatch,
      canUseFullMeasurement:()=>['ready','partial'].includes(catalog?.getSnapshot().status)&&!catalog?.getSnapshot().error&&catalog.getSnapshot().items.some(p=>Object.hasOwn(p,'defaultDustRateRaw')),
      canRecover: () => canUse() && parent.getSnapshot().workId === boundWork,
      ...(restoreIdentity ? { async authorizeRestoredResume(value) {
        writeActive();const cut = await context.journal.readWorkRecovery(boundWork);writeActive();
        const recovered = cut.records.find(r => r.record.lineId === restoreIdentity.lineId && r.record.readingId === restoreIdentity.readingId),row=recovered?.record;
        if (!row || hydratedWorkId !== boundWork || cut.records.some(r => r.record.original !== null) ||
          value.identity.workId !== boundWork || value.identity.lineId !== row.lineId || value.identity.readingId !== row.readingId ||
          row.latestIntent?.revision !== value.intentRevision ||
          !rawEqual(row.acceptedRaw,value.acceptedRaw)||!rawEqual(row.latestIntent.raw,value.latestRaw))
          throw failure('FIELD_READING_RECOVERY_REQUIRED');
        if(value.firstAppend){
          if(row.schema!=='field-journal/2'||recovered.operations.length||Object.values(row.acceptedRaw).some(v=>v!=='')||
            row.creationEpoch!==value.firstAppend.epoch||row.latestIntent.intentId!==value.firstAppend.intentId)throw failure('FIELD_READING_RECOVERY_REQUIRED');
          firstAppendEpoch=row.creationEpoch;firstAppendActive();
        }
        resumeRevision = row.revision;return true;
      } } : {}),
      allocateClientSeq: () => { throw failure('FIELD_PERSISTENCE_UNAVAILABLE'); },
      sequenceTurn: operation => sequence.run(async seq => {
        let cut = await context.journal.readWorkRecovery(boundWork); active();
        // A correction the server refused changed nothing (the recorded reading stands). One parked before #823 locked the
        // whole car on every reload (DT3 2026-10-13 14:20): let it go here, as a fresh refusal is (fieldSmallReadingController).
        const refused = cut.records.filter(({ record: r, operations }) => r.original?.requestKind === 'producer' && r.original.command.type === 'correctReading' &&
          operations.some(o => o.phase === 'quarantined' && o.result.outcome === 'rejected' && o.prepared.requestId === r.original.requestId));
        for (const { record: r } of refused) {
          await createFieldReadingJournalLane({ journal: context.journal, identity: { workId: boundWork, lineId: r.lineId, readingId: r.readingId }, canUse }).releaseRejected(r.original);
          active();
        }
        if (refused.length) { cut = await context.journal.readWorkRecovery(boundWork); active(); }
        // A live selected child is only part of the original durable work.
        // Unknown/known-awaiting-view originals parked before a reload cannot
        // disappear from the gate just because they are not in React memory.
        if (cut.nextClientSeq !== seq) throw failure('FIELD_JOURNAL_SEQUENCE_CONFLICT');
        if (cut.records.some(value => value.record.original !== null)) throw failure('FIELD_READING_RECOVERY_REQUIRED');
        writeActive();
        if (resumeRevision !== null) {
          const row = cut.records.find(r => r.record.lineId === restoreIdentity.lineId && r.record.readingId === restoreIdentity.readingId)?.record;
          if (!row || row.revision !== resumeRevision) throw failure('FIELD_READING_RECOVERY_REQUIRED');
          // Pin this first continuation command to the same row through the lane's
          // read/commit CAS, not just a prior readonly whole-work cut.
          dispatchRevision = resumeRevision;resumeRevision = null;
        }
        return operation(seq);
      }),
      persistence: {
        async saveIntent(value) {
          active();
          if (!lane) {
            if (value.identity?.workId !== boundWork) throw failure('FIELD_PERSISTENCE_UNAVAILABLE');
            lane = createFieldReadingJournalLane({ journal: context.journal, identity: value.identity, canUse });
          }
          return required().persistence.saveIntent(value);
        },
        // A refused first write (reopen after 送出) created nothing: the lane lets go of its original, or every later write is parked behind it.
        releaseRejected: prepared => required().releaseRejected(prepared),
        markResolved: (prepared, result) => required().persistence.markResolved(prepared, result),
        settle: (prepared, view) => required().persistence.settle(prepared, view),
      },
      workController: parent,
    };
  }
  function syncReadingWork() {
    const parent = controller?.getSnapshot?.(),workId = parent?.workId ?? null;
    if (workId !== observedWorkId) { observedWorkId = workId; workRevision++; hydratedWorkId = null; restorationError = false; }
    const whole = parent?.status === 'ready' ? parent.view?.kernel?.result?.state : null;
    if (submit && workId !== submitWorkId) { unsubscribeSubmit?.(); unsubscribeSubmit = null; const old = submit; submit = null; submitWorkId = null; old.invalidate(); notifyReading(); }
    if (removal && workId !== removalWorkId) {
      const old = removal; removal = null; removalWorkId = null;
      old.invalidate(); notifyReading();
    }
    let changed = false;
    for (const [child,entry] of [...readingEntries]) {
      const s=child.getSnapshot(),deleted=s.status==='recorded' &&
        ((whole?.deletedReadingIds || []).includes(s.readingId) || (whole?.deletedLineIds || []).includes(s.lineId));
      if (workId!==entry.workId || deleted) { retireReading(child); changed=true; }
    }
    if (changed) notifyReading();
  }
  function sync() {
    let current = null;
    if (session.getSnapshot().status === 'paired' && !session.getSnapshot().error) {
      try { current = session.getWorkClient(); } catch { /* No qualified work capability. */ }
    }
    if (current !== client) {
      const old = controller, oldCatalog = catalog, oldReadings = [...readingEntries.keys()], oldPolling = polling;
      const oldWorkList = workList;
      const oldWorkCardStatus = workCardStatus;
      const oldRemoval = removal;
      unsubscribeWork?.(); unsubscribeWork = null;
      controller = null; catalog = null; reading = null; readingWorkId = null; polling = null; client = current;
      for (const entry of readingEntries.values()) entry.unsubscribe?.(); readingEntries.clear(); draftCache=null;
      workList = null; workCardStatus = null;
      removal = null; removalWorkId = null; unsubscribeSubmit?.(); unsubscribeSubmit = null; submit?.invalidate(); submit = null; submitWorkId = null;
      for (const d of discardControllers.values()) d.invalidate();
      discardControllers.clear(); discardStorage = null;
      recoveryContext = null; recoveryRevision++; workSequences.clear();
      workRevision++; observedWorkId = null; hydratedWorkId = null; restorationError = false; restoredChildren.clear();
      oldPolling?.dispose();
      old?.invalidate();
      oldCatalog?.invalidate();
      oldWorkList?.invalidate();
      oldWorkCardStatus?.invalidate();
      for (const child of oldReadings) child.invalidate(); notifyReading();
      oldRemoval?.invalidate();
    }
    return current;
  }
  session.subscribe(sync);
  let createJournal = null;
  // Wraps the work client so a createWork is journalled around the network, and the created work's first view settles it.
  function journalledCreateClient(boundClient) {
    const context = privateRecoveryContext(boundClient);
    const live = () => { try { return recoveryContext === context && client === boundClient && context.canUse() === true &&
      session.getSnapshot().status === 'paired' && session.getWorkClient() === boundClient; } catch { return false; } };
    const lane = createFieldCreateJournalLane({ journal: context.journal, canUse: live });
    let awaitingView = false;
    async function record(prepared, result) {
      if (result.outcome === 'accepted') { await lane.resolved(prepared, result); awaitingView = true; }
      else if (result.outcome === 'rejected') { await lane.resolved(prepared, result); await lane.releaseRejected(prepared); }
    }
    const wrapped = { ...boundClient,
      async send(prepared) {
        if (prepared.requestKind !== 'createWork') return boundClient.send(prepared);
        try { await lane.beforeSend(prepared); } catch { throw failure('FIELD_CREATE_NOT_SENT'); }
        // Fail closed: without the dispatch marker the original is provably unsent, so it is released and nothing is sent.
        try { const at = now(); await lane.markDispatching(prepared, at); tracker.markDispatched('create', at); }
        catch { try { await lane.releaseUnsent(prepared); } catch { /* parked unmarked: the next page releases it */ } throw failure('FIELD_CREATE_NOT_SENT'); }
        const result = await boundClient.send(prepared); await record(prepared, result); return result;
      },
      async queryOutcome(prepared) {
        const result = await boundClient.queryOutcome(prepared);
        if (prepared.requestKind === 'createWork') { tracker.noteQuery('create', result); await record(prepared, result); }
        return result;
      },
      async replay(prepared) {
        if (prepared.requestKind !== 'createWork') return boundClient.replay(prepared);
        if (!(await lane.dispatchTime(prepared))) throw failure('FIELD_REPLAY_UNAVAILABLE');
        const at = now(); await lane.markDispatching(prepared, at); tracker.markDispatched('create', at);
        const result = await boundClient.replay(prepared); await record(prepared, result); return result;
      },
      async readSnapshotV2(command) {
        const view = await boundClient.readSnapshotV2(command);
        if (awaitingView) {
          const pending = await lane.pending();
          if (pending?.phase === 'resolved-awaiting-view' && pending.result.workId === command.workId) await lane.settle(pending.prepared, view);
          awaitingView = false;
        }
        return view;
      } };
    return { client: wrapped, lane, expectView() { awaitingView = true; } };
  }
  // The person at the device gives up an unknown create whose outcome the server can never tell (policy: enough consecutive
  // cannot-tell answers and enough time). Recorded in the journal with which terminal and when (the original is kept), then
  // the controller forgets it so a new create can be sent. The server may have created the arrival.
  // Replay = the same original again (same requestId, same bytes), offered only after the server was asked and could not
  // tell. The server returns its stored answer, or processes the request once if it never arrived. A lease is never replayed.
  function canReplayCreate() {
    const st = controller?.getSnapshot(); return !!st && st.status === 'create-unknown' && (st.unknownQueries ?? 0) >= 1 && typeof controller.replayCreate === 'function';
  }
  function replayCreate() {
    if (!canReplayCreate()) return Promise.reject(failure('FIELD_REPLAY_REFUSED'));
    return controller.replayCreate();
  }
  function canReplayReading(target) {
    if (!readingEntries.has(target) || restoring || restorationError || typeof target.replayPending !== 'function') return false;
    const st = target.getSnapshot();
    return st.status === 'unknown' && st.lineId !== null && (st.unknownQueries ?? 0) >= 1;
  }
  function replayReading(target) {
    if (!canReplayReading(target)) return Promise.reject(failure('FIELD_REPLAY_REFUSED'));
    return target.replayPending();
  }
  function canAbandonCreate() {
    const parent = getRecoveryContext && controller;
    return !!parent && parent.getSnapshot().status === 'create-unknown' && tracker.eligible('create');
  }
  async function abandonCreate() {
    const refuse = () => failure('FIELD_ABANDON_REFUSED');
    const parent = getRecoveryContext && sync() && getController();
    if (!parent || !createJournal || !canAbandonCreate()) throw refuse();
    const pending = await createJournal.lane.pending();
    if (!pending || pending.phase !== 'sent') throw refuse();
    try { await createJournal.lane.abandonUnresolved(pending.prepared, { at: now() }); } catch { throw refuse(); }
    await parent.discardCreate();
    return true;
  }
  // After a reload: bring an unresolved create original back from the journal so it is queried, never re-sent.
  async function restoreCreate() {
    if (!getRecoveryContext) return false;
    const current = sync(), parent = current && getController();
    if (!parent || !createJournal) throw failure('FIELD_PERSISTENCE_UNAVAILABLE');
    const { lane } = createJournal, pending = await lane.pending();
    if (!pending) return false;
    // Committed but never handed to the network (no dispatch marker, no outcome): release it; a marked one stays for its query.
    if (pending.phase === 'sent') { try { await lane.releaseUnsent(pending.prepared); return false; } catch { /* marked: keep it */ } }
    if (pending.phase === 'quarantined' && pending.result.outcome === 'rejected') { await lane.releaseRejected(pending.prepared); return false; }
    const marker = await lane.dispatchTime(pending.prepared); if (marker) tracker.markDispatched('create', marker.at ?? -Infinity);
    const prepared = await current.prepare('createWork', pending.prepared.command, { queryOnly: true });
    assertFieldJournalOriginalEqual(pending.prepared, prepared);
    const known = pending.phase === 'resolved-awaiting-view' ? pending.result : null;
    if (known) createJournal.expectView();
    await parent.resumeCreate(prepared, known).catch(() => {});
    return true;
  }
  function getController() {
    const current = sync();
    if (!current) return null;
    if (!controller) {
      // Durable mode journals the create itself (original before send, result, settlement with the work view), so creating
      // and opening work are both guarded only by the leave check.
      const journalled = getRecoveryContext ? journalledCreateClient(current) : null;
      createJournal = journalled;
      controller = createController({ client: journalled ? journalled.client : current, canStartNewWork: () => canLeaveWork(), canOpenWork: () => canLeaveWork() });
      unsubscribeWork = controller.subscribe?.(syncReadingWork) ?? null;
    }
    syncPolling();
    return controller;
  }
  function getWorkCardStatusController() {
    const current = sync();
    if (!current || session.getSnapshot().error || typeof current.readSnapshotV2 !== 'function') return null;
    if (!workCardStatus) workCardStatus = createFieldWorkCardStatusReceiver({ client: { readSnapshotV2: command => current.readSnapshotV2(command) },
      canUse: () => { const s=session.getSnapshot(); return s.status==='paired'&&!s.error&&session.getWorkClient()===current; } });
    return workCardStatus;
  }
  function syncPolling() {
    if (readActive && controller && !polling) polling = createFieldWorkPolling({ controller, clock });
    polling?.setActive(readActive);
  }
  function getReadingController() {
    const current = sync(), parent = current && getController();
    if (!parent || ['prepare', 'send', 'queryOutcome'].some(key => typeof current[key] !== 'function')) return null;
    syncReadingWork();
    const s = parent.getSnapshot?.();
    if (!s?.workId || !s.view) return null;
    if (restoring || restorationError) return reading;
    if (!reading) {
      const boundWork = s.workId;
      readingWorkId = boundWork;
      let child;
      child = createReadingController(getRecoveryContext ? { ...durableReadingOptions(current, parent, boundWork, () => child), timers: clock, ...(leaseRenewMs ? { leaseRenewMs } : {}), ...(leaseWrites === false ? { leaseWrites: false } : {}) } :
        { timers: clock, ...(leaseRenewMs ? { leaseRenewMs } : {}), ...(leaseWrites === false ? { leaseWrites: false } : {}), client: current, workController: parent, canWrite:()=>mayWriteReading(child), canUseFullMeasurement:fullMeasurementAvailable, allocateClientSeq() { return allocateSequence(boundWork); } });
      reading = child;
      const number=(draftNumbers.get(boundWork)??0)+1;draftNumbers.set(boundWork,number);
      readingEntries.set(child,{workId:boundWork,number,unsubscribe:child.subscribe?.(notifyReading)}); draftCache=null;
    }
    return reading;
  }
  // Durable removal: the lease and the removeReading each take a work-sequence turn, are journalled before the network (with
  // the dispatch marker), resolved and settled against the whole view. A refusal before the network is reported as not sent.
  function durableRemovalOptions(boundClient, parent, boundWork) {
    const context = privateRecoveryContext(boundClient);
    const canUse = () => {
      try { return recoveryContext === context && client === boundClient && context.canUse() === true && session.getSnapshot().status === 'paired' && session.getWorkClient() === boundClient; }
      catch { return false; }
    };
    let sequence = workSequences.get(boundWork);
    if (!sequence) { sequence = createFieldWorkSequenceLane({ journal: context.journal, workId: boundWork, canUse }); workSequences.set(boundWork, sequence); }
    const lanes = new Map();
    const idsOf = prepared => ({ lineId: prepared.command.lineId, readingId: prepared.command.readingId ?? removal?.getSnapshot().readingId });
    const laneFor = prepared => {
      const { lineId, readingId } = idsOf(prepared), key = `${lineId}|${readingId}`;
      if (!lanes.has(key)) lanes.set(key, createFieldRemovalJournalLane({ journal: context.journal, identity: { workId: boundWork, lineId, readingId }, canUse,
        currentRaw: () => parent.getSnapshot().view?.kernel?.result?.state.lines[lineId]?.readings[readingId]?.inputs ?? null }));
      return lanes.get(key);
    };
    const mayDispatch = () => {
      const st = parent.getSnapshot();
      return canUse() && controller === parent && st.workId === boundWork && st.status === 'ready' && st.view?.kernel?.result?.state.lifecycle === 'open' &&
        !restoring && !restorationError && [...readingEntries.keys()].every(child => !child.hasPending()) && !discardBusy(boundWork);
    };
    const notSent = async (lane, prepared) => { try { await lane.releaseUnsent(prepared); } catch { /* parked: the next lock holder releases it */ } throw failure('FIELD_REMOVAL_NOT_SENT'); };
    return {
      client: { ...boundClient, async send(prepared) {
        let lane; try { lane = laneFor(prepared); await lane.beforeSend(prepared); } catch { throw failure('FIELD_REMOVAL_NOT_SENT'); }
        if (!mayDispatch()) return notSent(lane, prepared);
        try { await lane.markDispatching(prepared, now()); } catch { return notSent(lane, prepared); }
        return boundClient.send(prepared);
      } },
      sequenceTurn: operation => sequence.run(async seq => {
        const cut = await context.journal.readWorkRecovery(boundWork); if (!canUse()) throw failure('FIELD_REMOVAL_UNAVAILABLE');
        if (cut.nextClientSeq !== seq) throw failure('FIELD_JOURNAL_SEQUENCE_CONFLICT');
        if (cut.records.some(value => value.record.original !== null)) throw failure('FIELD_REMOVAL_RECOVERY_REQUIRED');
        if (!mayDispatch()) throw failure('FIELD_REMOVAL_UNAVAILABLE');
        return operation(seq);
      }),
      persistence: { markResolved: (prepared, result) => laneFor(prepared).markResolved(prepared, result), settle: (prepared, view) => laneFor(prepared).settle(prepared, view), releaseRejected: prepared => laneFor(prepared).releaseRejected(prepared) },
    };
  }
  function getRemovalController() {
    if (getRecoveryContext) {
      const current = sync(), parent = current && getController();
      if (!parent || ['prepare', 'send', 'queryOutcome'].some(key => typeof current[key] !== 'function')) return null;
      syncReadingWork(); const s = parent.getSnapshot?.();
      if (!s?.workId || !s.view) return null;
      if (!removal) {
        const boundWork = s.workId; let options;
        try { options = durableRemovalOptions(current, parent, boundWork); } catch { return null; }
        removalWorkId = boundWork;
        removal = createRemovalController({ client: options.client, workController: parent, allocateClientSeq: () => { throw failure('FIELD_PERSISTENCE_UNAVAILABLE'); },
          sequenceTurn: options.sequenceTurn, persistence: options.persistence });
      }
      return removal;
    }
    const current = sync(), parent = current && getController();
    if (!parent || ['prepare', 'send', 'queryOutcome'].some(key => typeof current[key] !== 'function')) return null;
    syncReadingWork(); const s = parent.getSnapshot?.();
    if (!s?.workId || !s.view) return null;
    if (!removal) {
      const boundWork = s.workId; removalWorkId = boundWork;
      removal = createRemovalController({ client: current, workController: parent, allocateClientSeq: () => allocateSequence(boundWork) });
    }
    return removal;
  }
  // 送出 (send to the office): one work-level markFieldPartCompleted request. Durable mode journals it under the reserved work identity.
  function durableSubmitOptions(boundClient, parent, boundWork) {
    const context = privateRecoveryContext(boundClient);
    const canUse = () => {
      try { return recoveryContext === context && client === boundClient && context.canUse() === true && session.getSnapshot().status === 'paired' && session.getWorkClient() === boundClient; }
      catch { return false; }
    };
    let sequence = workSequences.get(boundWork);
    if (!sequence) { sequence = createFieldWorkSequenceLane({ journal: context.journal, workId: boundWork, canUse }); workSequences.set(boundWork, sequence); }
    const lane = createFieldSubmitJournalLane({ journal: context.journal, identity: { workId: boundWork, lineId: FIELD_WORK_ROW, readingId: FIELD_WORK_ROW }, canUse });
    const mayDispatch = () => {
      const st = parent.getSnapshot();
      return canUse() && controller === parent && st.workId === boundWork && st.status === 'ready' && st.view?.kernel?.result?.state.lifecycle === 'open' &&
        !restoring && !restorationError && [...readingEntries.keys()].every(child => !child.hasPending()) && !removal?.hasPending() && !discardBusy(boundWork);
    };
    const notSent = async prepared => { try { await lane.releaseUnsent(prepared); } catch { /* parked: the next lock holder releases it */ } throw failure('FIELD_SUBMIT_NOT_SENT'); };
    return {
      client: { ...boundClient, async send(prepared) {
        try { await lane.beforeSend(prepared); } catch { throw failure('FIELD_SUBMIT_NOT_SENT'); }
        if (!mayDispatch()) return notSent(prepared);
        try { await lane.markDispatching(prepared, now()); } catch { return notSent(prepared); }
        return boundClient.send(prepared);
      } },
      sequenceTurn: operation => sequence.run(async seq => {
        const cut = await context.journal.readWorkRecovery(boundWork); if (!canUse()) throw failure('FIELD_SUBMIT_UNAVAILABLE');
        if (cut.nextClientSeq !== seq) throw failure('FIELD_JOURNAL_SEQUENCE_CONFLICT');
        if (cut.records.some(value => value.record.original !== null)) throw failure('FIELD_SUBMIT_RECOVERY_REQUIRED');
        if (!mayDispatch()) throw failure('FIELD_SUBMIT_UNAVAILABLE');
        return operation(seq);
      }),
      persistence: { markResolved: (prepared, result) => lane.markResolved(prepared, result), settle: (prepared, view) => lane.settle(prepared, view), releaseRejected: prepared => lane.releaseRejected(prepared) },
    };
  }
  function getDiscardStorage(){
    const current=sync();if(!current||!getRecoveryContext)return null;
    try{const context=privateRecoveryContext(current);if(context.canUse()!==true)return null;return discardStorage??=createFieldWorkDiscardStorage(context.journal);}catch{return null;}
  }
  function getDiscardController(summary) {
    const current=sync(),wid=summary?.workId;
    if(!current||!wid)return null;
    if(discardControllers.has(wid))return discardControllers.get(wid);
    if(!getRecoveryContext)return memoryDiscardController(current,summary);
    let context,metadata;try{context=privateRecoveryContext(current);metadata=getDiscardStorage();if(!metadata)return null;}catch{return null;}
    const canUse=()=>{try{return recoveryContext===context&&client===current&&context.canUse()===true&&session.getSnapshot().status==='paired'&&session.getWorkClient()===current;}catch{return false;}};
    let sequence=workSequences.get(wid);
    if(!sequence){sequence=createFieldWorkSequenceLane({journal:context.journal,workId:wid,canUse});workSequences.set(wid,sequence);}
    const lane=createFieldWorkDiscardJournalLane({journal:context.journal,identity:{workId:wid,lineId:FIELD_WORK_ROW,readingId:FIELD_WORK_ROW},canUse});
    const mayUse=()=>canUse()&&(!controller||controller.getSnapshot().workId!==wid||(!restoring&&!restorationError&&!removal?.hasPending()&&!submit?.hasPending()&&[...readingEntries.keys()].every(c=>!c.hasPending())));
    const persistence={...lane,async restore(){if(typeof context.journal.establishWorkLane==='function')await context.journal.establishWorkLane(wid);return lane.restore();}};
    const created=createFieldWorkDiscardController({client:current,summary,persistence,metadata,canUse,
      sequenceTurn:operation=>sequence.run(async seq=>{
        const cut=await context.journal.readWorkRecovery(wid);
        if(!mayUse()||cut.records.some(r=>r.record.original!==null))throw failure('FIELD_DISCARD_RECOVERY_REQUIRED');
        if(cut.nextClientSeq!==seq)throw failure('FIELD_JOURNAL_SEQUENCE_CONFLICT');
        return operation(seq);
      }),now});
    discardControllers.set(wid,created);created.subscribe(notifyReading);return created;
  }
  // Memory connections (/field big UI): the same controller over a page-lifetime lane; sequences come from allocateSequence like every
  // other memory write, and nothing else may be writing this work while the discard is in flight.
  function memoryDiscardController(current,summary){
    const wid=summary.workId;
    if(['prepare','send','queryOutcome','readSnapshotV2','readDiscardEligibility'].some(k=>typeof current[k]!=='function'))return null;
    const canUse=()=>{try{return client===current&&session.getSnapshot().status==='paired'&&session.getWorkClient()===current;}catch{return false;}};
    const mayUse=()=>canUse()&&(!controller||controller.getSnapshot().workId!==wid||(!removal?.hasPending()&&!submit?.hasPending()&&[...readingEntries.keys()].every(c=>!c.hasPending())));
    const memory=createFieldWorkDiscardMemory();
    let created;
    try{created=createFieldWorkDiscardController({client:current,summary,persistence:memory.persistence,metadata:memory.metadata,canUse,
      sequenceTurn:operation=>{if(!mayUse())throw failure('FIELD_DISCARD_RECOVERY_REQUIRED');return operation(allocateSequence(wid));},now});}catch{return null;}
    discardControllers.set(wid,created);created.subscribe(notifyReading);return created;
  }
  function getSubmitController() {
    const current = sync(), parent = current && getController();
    if (!parent || ['prepare', 'send', 'queryOutcome'].some(key => typeof current[key] !== 'function')) return null;
    syncReadingWork(); const s = parent.getSnapshot?.();
    if (!s?.workId || !s.view) return null;
    if (!submit) {
      const boundWork = s.workId; let created;
      if (getRecoveryContext) {
        let options; try { options = durableSubmitOptions(current, parent, boundWork); } catch { return null; }
        created = createFieldSubmitController({ client: options.client, workController: parent, allocateClientSeq: () => { throw failure('FIELD_PERSISTENCE_UNAVAILABLE'); },
          sequenceTurn: options.sequenceTurn, persistence: options.persistence });
      } else created = createFieldSubmitController({ client: current, workController: parent, allocateClientSeq: () => allocateSequence(boundWork) });
      submit = created; submitWorkId = boundWork;
      unsubscribeSubmit = created.subscribe(() => { if (created.getSnapshot().status === 'sent') sentWorks.set(boundWork, controller?.getSnapshot?.()?.view?.fieldState?.fieldPart?.version ?? 0); notifyReading(); });
    }
    return submit;
  }
  // Offered when the work is open and ready and nothing else is writing. A work already sent can be sent again (the server treats it
  // as a no-op); sending never locks the work (readings can still be added, corrected and removed).
  function canSendToOffice() {
    const parent = controller?.getSnapshot?.();
    if (!parent || parent.status !== 'ready' || !parent.view || parent.view.kernel.result.state.lifecycle !== 'open' || restoring || restorationError || workBusy()) return false;
    if (session.getSnapshot().status !== 'paired' || session.getSnapshot().error) return false;
    if ([...readingEntries.keys()].some(child => child.hasPending())) return false;
    const st = submit?.getSnapshot().status;
    return st !== 'sending' && st !== 'unknown';
  }
  function sendToOffice() {
    if (!canSendToOffice()) return Promise.reject(failure('FIELD_SUBMIT_UNAVAILABLE'));
    const child = getSubmitController();
    if (!child) return Promise.reject(failure('FIELD_SUBMIT_UNAVAILABLE'));
    notifyReading(); return child.submit().finally(notifyReading);
  }
  // 補改車牌 (amendPlate): the same gate as 送出 (open, ready, nothing else writing) and the same work-level lane.
  function canAmendPlate() { return canSendToOffice(); }
  function amendPlate(plate) {
    if (!canAmendPlate()) return Promise.reject(failure('FIELD_SUBMIT_UNAVAILABLE'));
    const child = getSubmitController();
    if (!child) return Promise.reject(failure('FIELD_SUBMIT_UNAVAILABLE'));
    notifyReading(); return child.amendPlate(plate).finally(notifyReading);
  }
  // Works this page has seen sent (its own 送出, or an opened work whose view shows the field part complete).
  function isWorkSent(workId) {
    if (typeof workId !== 'string') return false;
    const parent = controller?.getSnapshot?.();
    // The held view is the authority for the current work. A newer field part version that is not complete means a new reading
    // reopened it after the send: no longer "sent". An older (stale) view must not hide a send that was just settled.
    const part = parent?.workId === workId ? parent.view?.fieldState?.fieldPart : null;
    if (part && part.status === 'complete') return true;
    if (part && sentWorks.has(workId)) { const at = sentWorks.get(workId); return !(at > 0 && part.version > at); }
    return sentWorks.has(workId);
  }
  // The person at the device gives up a reading's possibly-sent request whose outcome the server can never tell (policy: enough
  // consecutive cannot-tell answers and enough time). The journal releases the parked original and records which terminal and
  // when (keeping the original itself); the page then rebuilds every reading of the work from the journal, so the draft returns
  // marked as needing review, read-only, and the work accepts writes again.
  function canAbandonReading(target) {
    if (!getRecoveryContext || !readingEntries.has(target)) return false;
    const st = target.getSnapshot();
    return st.status === 'unknown' && st.lineId !== null && tracker.eligible(readingKey(st.lineId, st.readingId));
  }
  async function abandonUnresolved(target) {
    const refuse = () => failure('FIELD_ABANDON_REFUSED');
    if (!canAbandonReading(target)) throw refuse();
    const current = sync(), parent = current && getController(), s = parent?.getSnapshot?.();
    if (!current || !s?.workId || s.status !== 'ready') throw refuse();
    const state = target.getSnapshot();
    if (restoring || workBusy() || [...readingEntries.keys()].some(child => child !== target && child.hasPending())) throw failure('FIELD_READING_BUSY');
    const context = privateRecoveryContext(current), boundWork = s.workId;
    const identity = { workId: boundWork, lineId: state.lineId, readingId: state.readingId };
    const row = await context.journal.read(identity);
    if (!row || row.original === null) throw refuse();
    try { await context.journal.abandonUnresolved({ identity, expectedRevision: row.revision, prepared: row.original, reason: 'UNKNOWN_ABANDONED', at: now() }); }
    catch { throw refuse(); }
    for (const old of [...readingEntries.keys()]) retireReading(old);
    hydratedWorkId = null; restorationError = false; notifyReading();
    return restoreReadings();
  }
  // The field staff clear the "needs review" mark of an abandoned reading themselves. Recorded on the abandonment (which
  // terminal, when); the reading stays as a read-only record and the abandoned original is kept.
  async function acknowledgeReview(target) {
    const refuse = () => failure('FIELD_ABANDON_REFUSED');
    if (!getRecoveryContext || !readingEntries.has(target)) throw refuse();
    const st = target.getSnapshot(), key = readingKey(st.lineId, st.readingId);
    if (!reviewKeys.has(key)) throw refuse();
    const current = sync(), parent = current && getController(), s = parent?.getSnapshot?.();
    if (!current || !s?.workId) throw refuse();
    const context = privateRecoveryContext(current), identity = { workId: s.workId, lineId: st.lineId, readingId: st.readingId };
    const record = (await context.journal.readAbandonments(s.workId)).find(a => a.identity.lineId === st.lineId && a.identity.readingId === st.readingId && a.acknowledgedAt === null);
    if (!record) throw refuse();
    try { await context.journal.acknowledgeAbandonment({ identity, prepared: record.prepared, at: now() }); } catch { throw refuse(); }
    reviewKeys.delete(key); notifyReading();
  }
  function restoreReadings() {
    if (!getRecoveryContext) return Promise.reject(failure('FIELD_READING_RECOVERY_REQUIRED'));
    if (restoring) return restoring;
    const current = sync(), parent = current && getController();syncReadingWork();
    const snapshot = parent?.getSnapshot?.(),boundWork = snapshot?.workId;
    if (!current || !boundWork || snapshot.status !== 'ready' || !snapshot.view) return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
    if (hydratedWorkId === boundWork) return Promise.resolve();
    // Hydration replaces only an idle placeholder, never live unsent edits or
    // an in-flight controller. Those must keep their original identity/lane.
    if ([...readingEntries.keys()].some(child => child.hasPending() || child.getSnapshot().lineId !== null))
      return Promise.reject(failure('FIELD_READING_BUSY'));
    let context;
    try { context = privateRecoveryContext(current); } catch (error) { return Promise.reject(error); }
    const revision = recoveryRevision, cutRevision = workRevision, staged = [];
    const active = () => {
      if (revision !== recoveryRevision || cutRevision !== workRevision || context !== recoveryContext || client !== current ||
        context.canUse() !== true || session.getSnapshot().status !== 'paired' || session.getWorkClient() !== current ||
        controller !== parent || parent.getSnapshot().workId !== boundWork) throw failure('FIELD_READING_UNAVAILABLE');
    };
    restorationError = true;
    const operation = Promise.resolve().then(async () => {
      active();
      // A work this qualification never dispatched to has no sequence yet; establish it (idempotent) before reading it back.
      if (typeof context.journal.establishWorkLane === 'function') { await context.journal.establishWorkLane(boundWork); active(); }
      let cut = await context.journal.readWorkRecovery(boundWork);active();
      // An original with no dispatch marker and no outcome never reached the network (a crash or lost lock between its
      // journal commit and its send): release it so it cannot park the whole work as an unknown. Marked ones stay for query.
      if (typeof context.journal.releaseUnsent === 'function' && cut.records.some(r => r.record.original !== null)) {
        for (const r of cut.records) {
          if (r.record.original === null) continue;
          try { await context.journal.releaseUnsent({ identity: { workId: boundWork, lineId: r.record.lineId, readingId: r.record.readingId },
            expectedRevision: r.record.revision, prepared: r.record.original }); } catch { /* marked or recorded: keep it for its query */ }
          active();
        }
        cut = await context.journal.readWorkRecovery(boundWork);active();
      }
      const abandonments = typeof context.journal.readAbandonments === 'function' ? await context.journal.readAbandonments(boundWork) : [];
      abandonedKeys = new Set(abandonments.map(a => readingKey(a.identity.lineId, a.identity.readingId)));
      reviewKeys = new Set(abandonments.filter(a => a.acknowledgedAt === null).map(a => readingKey(a.identity.lineId, a.identity.readingId)));active();
      // The time each parked (marked) original was handed to the network, for the give-up policy.
      if (typeof context.journal.readDispatch === 'function') for (const r of cut.records) {
        if (r.record.original === null) continue;
        const marker = await context.journal.readDispatch(r.record.original);active();
        if (marker) tracker.markDispatched(readingKey(r.record.lineId, r.record.readingId), marker.at ?? -Infinity);
      }
      const isFirstWrite = t => t === 'appendReading' || t === 'reopenFieldPartOnNewGoods';
      const firstSeq = value => value.operations.find(o => isFirstWrite(o.prepared.command.type))?.prepared.command.clientSeq ??
        (isFirstWrite(value.record.original?.command.type) ? value.record.original.command.clientSeq : Number.MAX_SAFE_INTEGER);
      // A row that only carries a removal (its requests, or a settled deletion) is not a weighing draft: a deleted reading is not
      // brought back, and an unresolved removal original goes to the removal controller (query only), never to a draft.
      const removalKind = value => {
        const r = value.record, ops = value.operations, type = r.original?.command?.type;
        if (r.lineId === FIELD_WORK_ROW) return r.original ? (type === 'discardWork' ? 'discard' : 'submit') : 'done';
        if (type === 'removeReading') return 'pending';
        if (ops.some(o => o.phase === 'settled' && o.result.outcome === 'accepted' && o.prepared.command.type === 'removeReading')) return 'done';
        const wrote = ops.some(o => isFirstWrite(o.prepared.command.type)) || isFirstWrite(type);
        return !wrote && r.latestIntent === null ? (r.original ? 'pending' : 'done') : null;
      };
      let removalAdopt = null, submitAdopt = null;
      const values = [...cut.records].sort((a,b) => firstSeq(a)-firstSeq(b));
      for (const value of values) {
        active();const row = value.record,identity = {workId:boundWork,lineId:row.lineId,readingId:row.readingId};
        const kind = removalKind(value);
        if (kind === 'discard') {
          const d = getDiscardController(snapshot.view.kernel.result.summary);
          if (!d) throw failure('FIELD_READING_RECOVERY_REQUIRED');
          await d.restore(); active(); continue;
        }
        if (kind) { if (kind === 'pending' && !removalAdopt) removalAdopt = { value, identity }; if (kind === 'submit' && !submitAdopt) submitAdopt = { value }; continue; }
        let child;
        child = createReadingController({ ...durableReadingOptions(current,parent,boundWork,() => child,identity), timers: clock, ...(leaseRenewMs ? { leaseRenewMs } : {}), ...(leaseWrites === false ? { leaseWrites: false } : {}) });staged.push(child);
        try { await child.restore({journal:context.journal,identity,needsReview:abandonedKeys.has(readingKey(identity.lineId,identity.readingId))}); }
        catch (error) {
          // A never-dispatched intent has no accepted append/lease history.
          // Keep that same captured draft readonly, not a newly invented row.
          const state = child.getSnapshot();
          if (error.code !== 'FIELD_READING_RECOVERY_REQUIRED' || state.lineId !== identity.lineId || state.readingId !== identity.readingId) throw error;
        }
        active();
      }
      active();for (const old of [...readingEntries.keys()]) retireReading(old);
      for (const [index,child] of staged.entries()) {
        restoredChildren.add(child);readingEntries.set(child,{workId:boundWork,number:index+1,unsubscribe:child.subscribe?.(notifyReading)});
      }
      // A reading awaiting reconciliation is listed but never the current writer; a blank reading is created lazily instead.
      const inReview = child => abandonedKeys.has(readingKey(child.getSnapshot().lineId, child.getSnapshot().readingId));
      reading = staged.find(child => child.hasPending()) ?? staged.find(child => !inReview(child)) ?? null;readingWorkId = reading ? boundWork : null;
      draftNumbers.set(boundWork,Math.max(draftNumbers.get(boundWork)??0,staged.length));
      hydratedWorkId = boundWork;restorationError = false;
      if (removalAdopt) {
        const ctl = getRemovalController(), original = removalAdopt.value.record.original, known = removalAdopt.value.operations.find(o => o.phase !== 'settled');
        if (!ctl) throw failure('FIELD_READING_RECOVERY_REQUIRED');
        const prepared = await current.prepare(original.requestKind, original.command, { queryOnly: true }); active();
        assertFieldJournalOriginalEqual(original, prepared);
        if (known) assertFieldJournalOriginalEqual(original, known.prepared);
        await ctl.adopt(prepared, known ? known.result : null, removalAdopt.identity); active();
      }
      if (submitAdopt) {
        const ctl = getSubmitController(), original = submitAdopt.value.record.original, known = submitAdopt.value.operations.find(o => o.phase !== 'settled');
        if (!ctl) throw failure('FIELD_READING_RECOVERY_REQUIRED');
        const prepared = await current.prepare(original.requestKind, original.command, { queryOnly: true }); active();
        assertFieldJournalOriginalEqual(original, prepared);
        if (known) assertFieldJournalOriginalEqual(original, known.prepared);
        await ctl.adopt(prepared, known ? known.result : null); active();
      }
      notifyReading();
    }).catch(() => {
      for (const child of staged) child.invalidate();
      // Storage adapters are private boundaries; even an arbitrary code that
      // starts FIELD_ is not safe to expose as a public diagnostic.
      throw failure('FIELD_READING_RECOVERY_REQUIRED');
    }).finally(() => { if (restoring === operation) { restoring = null; notifyReading(); } });
    restoring = operation;return operation;
  }
  return { getController, getWorkCardStatusController, getReadingController, getRemovalController, getSubmitController, getDiscardController, getDiscardStorage, releaseUnsettledReadings, canSendToOffice, sendToOffice, canAmendPlate, amendPlate, isWorkSent, restoreReadings, restoreCreate, abandonCreate, canAbandonCreate, abandonUnresolved, canAbandonReading, acknowledgeReview, canReplayCreate, replayCreate, canReplayReading, replayReading, isDurable: () => !!getRecoveryContext,
    // A reading restored from the journal after a reload waits for the person to continue it (the notice offers the button).
    canResumeReading(child) {
      if (!getRecoveryContext || !child || !restoredChildren.has(child) || restoring || workBusy()) return false;
      const s = child.getSnapshot();
      return s.status === 'blocked' && s.error === 'FIELD_READING_RECOVERY_REQUIRED';
    },
    async resumeReading(expectedReading) {
      const current = getReadingController();
      if (!getRecoveryContext || !current || current !== expectedReading || !restoredChildren.has(current) || current.hasPending() ||
        current.getSnapshot().status !== 'blocked' || current.getSnapshot().error !== 'FIELD_READING_RECOVERY_REQUIRED')
        throw failure('FIELD_READING_UNAVAILABLE');
      const boundClient=client,boundParent=controller,boundWork=boundParent.getSnapshot().workId,raw=current.getSnapshot().draft;
      const stillCurrent=()=>{
        if(sync()!==boundClient||controller!==boundParent||boundParent.getSnapshot().workId!==boundWork||getReadingController()!==current||
          !restoredChildren.has(current)||current.hasPending()||current.getSnapshot().status!=='blocked'||
          current.getSnapshot().error!=='FIELD_READING_RECOVERY_REQUIRED'||Object.keys(raw).some(k=>current.getSnapshot().draft[k]!==raw[k]))
          throw failure('FIELD_READING_UNAVAILABLE');
      };
      let product=null;
      if(raw.itemId&&raw.unitCode&&typeof boundClient.readCatalog==='function'){
        if(!catalog)catalog=createFieldCatalogReceiver({client:boundClient});
        const source=catalog;
        try{
          let snapshot=source.getSnapshot();
          if(!['ready','partial'].includes(snapshot.status)||snapshot.error){await source.loadFirst();stillCurrent();snapshot=source.getSnapshot();}
          for(;;){
            stillCurrent();if(catalog!==source)throw failure('FIELD_READING_UNAVAILABLE');
            const match=snapshot.items.find(item=>item.productId===raw.itemId);
            if(match){if(match.unitCode===raw.unitCode)product=match;break;}
            if(snapshot.complete||snapshot.items.some(item=>BigInt(item.productId)>BigInt(raw.itemId)))break;
            await source.loadMore();stillCurrent();snapshot=source.getSnapshot();
          }
        }catch{stillCurrent();/* Keep the raw draft editable; a failed/missing catalog requires explicit reselection. */}
      }
      stillCurrent();
      return current.resume(product).finally(() => {
        // Once continuation entered the live lane, selection must use fresh
        // lease acquisition again, not the recovered readonly shortcut.
        if (current.getSnapshot().canEdit === true) restoredChildren.delete(current);
      });
    },
    getReadingDrafts() {
      getReadingController();
      const rows=[...readingEntries].map(([child,entry])=>({controller:child,state:child.getSnapshot(),number:entry.number,
        needsReview:reviewKeys.has(`${child.getSnapshot().lineId}|${child.getSnapshot().readingId}`)})).filter(row=>row.state.lineId!==null);
      if (!draftCache || draftCache.length!==rows.length || rows.some((row,i)=>draftCache[i].controller!==row.controller || draftCache[i].state!==row.state || draftCache[i].needsReview!==row.needsReview))
        draftCache=Object.freeze(rows.map(Object.freeze));
      return draftCache;
    },
    // Correction of a recorded reading written by this terminal in this page (restored rows stay read-only), only on a line the
    // office has not adopted. The server re-checks everything; this only decides whether to offer it.
    canCorrect(target) {
      const parent=controller?.getSnapshot(),st=target?.getSnapshot?.();
      // A restored row is read-only while it is unsettled; a recorded one (settled) is this terminal's own reading and can be corrected.
      if (!readingEntries.has(target) || (restoredChildren.has(target) && st?.status!=='recorded') || restoring || restorationError || workBusy() ||
        parent?.status!=='ready' || parent.view?.kernel?.result?.state.lifecycle!=='open' || st?.status!=='recorded' || target.hasPending() ||
        typeof target.beginCorrection!=='function') return false;
      const line=parent.view.fieldState.sourceStates.find(s=>s.lineId===st.lineId);
      return !!line && line.coreGate==='UNADOPTED' && line.pendingContext===null;
    },
    // A recorded reading of the open work that this page has no row for (written on another page or device): adopt it from the view as
    // a correctable row. Memory mode only (a journalled terminal would need a recovery record for it). Returns the row's controller.
    adoptReading(lineId,readingId) {
      if (getRecoveryContext) return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
      const writer=getReadingController(),current=sync(),work=current&&getController(),parent=work?.getSnapshot?.();
      if (!writer || !work || restoring || restorationError || workBusy() || !parent?.workId || parent.status!=='ready') return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
      const held=()=>[...readingEntries.keys()].find(child=>child.getSnapshot().lineId===lineId && child.getSnapshot().readingId===readingId);
      // A settled recorded row may hold values the office has since corrected (its CAS barrier would then refuse every correction):
      // it is checked against a fresh read below. Any other held row is returned as it is: one being corrected is never 'recorded'
      // (a correction publishes ready/recording until it settles), and one with a write in flight keeps what the terminal sent.
      const settled=child=>child.getSnapshot().status==='recorded' && !child.hasPending();
      const known=held();
      if (known && !settled(known)) return Promise.resolve(known);
      const boundWork=parent.workId;
      // The held view may predate the row (another device wrote it after this page read): read the work once, quietly, then look it up.
      return work.refresh({background:true}).catch(() => undefined).then(() => {
        const now=work.getSnapshot();
        if (getController()!==work || sync()!==current || restoring || workBusy() || now?.workId!==boundWork || now.status!=='ready') throw failure('FIELD_READING_UNAVAILABLE');
        const again=held();
        if (again) {
          const inputs=now.view?.kernel?.result?.state.lines[lineId]?.readings[readingId]?.inputs,draft=again.getSnapshot().draft??{};
          const same=!inputs || [...new Set([...Object.keys(draft),...Object.keys(inputs)])].every(f=>draft[f]===inputs[f]);
          if (!settled(again) || same) return again;
          // Written over elsewhere: drop the stale row and take the reading again from the view just read, with its current CAS values.
          retireReading(again); notifyReading();
        }
        let child;
        child = createReadingController({ timers: clock, ...(leaseRenewMs ? { leaseRenewMs } : {}), ...(leaseWrites === false ? { leaseWrites: false } : {}), client: current, workController: work, canWrite:()=>mayWriteReading(child), canUseFullMeasurement:fullMeasurementAvailable, allocateClientSeq() { return allocateSequence(boundWork); } });
        return child.adopt({lineId,readingId}).then(() => {
          if (getController()?.getSnapshot()?.workId!==boundWork) { child.invalidate(); throw failure('FIELD_READING_UNAVAILABLE'); }
          const number=(draftNumbers.get(boundWork)??0)+1;draftNumbers.set(boundWork,number);
          readingEntries.set(child,{workId:boundWork,number,unsubscribe:child.subscribe?.(notifyReading)}); draftCache=null; notifyReading();
          return child;
        }, error => { child.invalidate(); throw error; });
      });
    },
    beginCorrection(target,expectedReading) {
      if (!this.canCorrect(target) || getReadingController()!==expectedReading || !readingsSettled()) return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
      reading=target; notifyReading();
      // Once a correction starts, the row leaves the restored (read-only) set: later selection takes the live path (fresh lease).
      const raw=target.getSnapshot().draft,snapshot=catalog?.getSnapshot();
      const product=['ready','partial'].includes(snapshot?.status)&&!snapshot.error?snapshot.items.find(p=>p.productId===raw.itemId&&p.unitCode===raw.unitCode)??null:null;
      return target.beginCorrection(product).then(v => { restoredChildren.delete(target); return v; });
    },
    selectReading(target,expectedReading) {
      const current=getReadingController(),parent=controller?.getSnapshot();
      if (!current || current!==expectedReading || !readingEntries.has(target) || target.getSnapshot().lineId===null ||
        parent?.status!=='ready' || parent.view.kernel.result.state.lifecycle!=='open')
        return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
      if (restoring || workBusy()) return Promise.reject(failure('FIELD_READING_BUSY'));
      // Recovered rows remain readonly: selection may expose an original query
      // or view-only settlement, but must never acquire a lease via resume().
      if (restoredChildren.has(target)) {
        if ([...readingEntries.keys()].some(child => child !== target && child.hasPending() && !restoredChildren.has(child)))
          return Promise.reject(failure('FIELD_READING_BUSY'));
        reading=target;notifyReading();return Promise.resolve();
      }
      if (!readingsSettled()) return Promise.reject(failure('FIELD_READING_BUSY'));
      if (target===current) return Promise.resolve();
      reading=target; notifyReading();
      return target.getSnapshot().status==='recorded' ? Promise.resolve() : target.resume();
    },
    startAdditionalReading(product,expectedReading) {
      const child=getReadingController(),parent=controller?.getSnapshot(),s=child?.getSnapshot();
      if (!child || child!==expectedReading || parent?.status!=='ready' || parent.view.kernel.result.state.lifecycle!=='open') return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
      if (!readingsSettled() || workBusy()) return Promise.reject(failure('FIELD_READING_BUSY'));
      if (s.lineId!==null && s.canEdit!==true && s.status!=='recorded') return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
      if (s.lineId===null) return guardCreate(child, child.start(product,initialInputs()));
      reading=null;getReadingController();notifyReading();
      return guardCreate(reading, reading.start(product,initialInputs()));
    },
    removeReading(lineId, readingId) {
      sync();
      if (!canLeaveWork()) return Promise.reject(failure('FIELD_READING_BUSY'));
      const parent = getController()?.getSnapshot?.();
      if (parent?.status !== 'ready') return Promise.reject(failure('FIELD_REMOVAL_UNAVAILABLE'));
      if (removal?.getSnapshot().status === 'removed') {
        const old = removal; removal = null; removalWorkId = null; old.invalidate();
      }
      const child = getRemovalController();
      if (!child) return Promise.reject(failure('FIELD_REMOVAL_UNAVAILABLE'));
      notifyReading(); return child.removeReading(lineId, readingId);
    },
    getWorkListController() {
      const current = sync();
      if (!current || typeof current.readWorks !== 'function') return null;
      if (!workList) { const status=getWorkCardStatusController(); workList = { ...createFieldWorkListReceiver({ client: current }), getCardStatusController: () => status }; }
      return workList;
    },
    setReadActivity(value) {
      if (typeof value !== 'boolean') throw failure('FIELD_READ_ACTIVITY_INVALID');
      readActive = value; sync(); syncPolling();
    },
    subscribeReadings(listener) {
      if (typeof listener !== 'function') throw failure('FIELD_LISTENER_INVALID');
      readingListeners.add(listener); return () => readingListeners.delete(listener);
    },
    selectReadingProduct(product, expectedReading) {
      const child = getReadingController(), parent = controller?.getSnapshot();
      // A stale catalog click must not target a replacement work/qualification.
      // Pending raw may accept local intent; the child owns original-query recovery.
      if (!child || child !== expectedReading || child.getSnapshot().canEdit !== true || workBusy() ||
        parent?.status !== 'ready' || parent.view.kernel.result.state.lifecycle !== 'open') return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
      return child.selectProduct(product);
    },
    startReading(product, expectedReading) {
      const child = getReadingController(), parent = controller?.getSnapshot();
      if (!child || (expectedReading !== undefined && child !== expectedReading) || parent?.status !== 'ready' || parent.view.kernel.result.state.lifecycle !== 'open') return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
      if (!canLeaveWork()) return Promise.reject(failure('FIELD_READING_BUSY'));
      if (child.getSnapshot().status === 'recorded') {
        retireReading(child);
        getReadingController(); notifyReading();
      }
      // Explicit neutral inputs, not a missing/default master value interpreted as zero.
      // Every key thereafter is an inputChanged on this one new reading.
      return guardCreate(reading, reading.start(product,initialInputs()));
    }, getCatalogController() {
    const current = sync();
    if (!current || typeof current.readCatalog !== 'function') return null;
    if (!catalog) catalog = createFieldCatalogReceiver({ client: current });
    return catalog;
  } };
}
