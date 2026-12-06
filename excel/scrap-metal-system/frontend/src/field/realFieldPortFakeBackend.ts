/**
 * 偽の外場後端（vitest 専用・網には出ない）。fetch の形で受け、本物と同じ経路・封筒・digest を返す。
 * field-frontend/tests/browser/fakeFieldBackend.mjs を手本に、複数の作業を持てるようにしたもの。
 * 車番・品目はすべて作り物。本物の顧客・伝票は入れない。
 */
import { createFieldKernelClient } from './protocol/fieldKernelClient.mjs';
import { calculateFieldFiveMeasurement } from './protocol/fieldFiveMeasurement.mjs';

/* eslint-disable @typescript-eslint/no-explicit-any -- 封筒は JSON のまま扱う（型は規約側の decoder が確かめる） */
type Json = any;

export const FAKE_FIELD_API = 'https://field-api.test';
const HOLDER = '現場';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export type FakeCatalogItem = {
  productId: string; name: string; categoryId: string | null; category: string | null; unitCode: string; unitState: string;
  defaultWeightDeductionRaw: string; masterRevision: string; defaultDustRateRaw?: string; nameEn?: string; nameZh?: string; nameVi?: string;
};
export const FAKE_BACKEND_CATALOG: FakeCatalogItem[] = [
  { productId: '101', name: 'アルミ', categoryId: null, category: null, unitCode: 'kg', unitState: 'RESOLVED', defaultWeightDeductionRaw: '0', masterRevision: 'a'.repeat(64), defaultDustRateRaw: '0', nameZh: '铝' },
  { productId: '102', name: '鉄くず', categoryId: null, category: null, unitCode: 'kg', unitState: 'RESOLVED', defaultWeightDeductionRaw: '0', masterRevision: 'b'.repeat(64), defaultDustRateRaw: '5' },
];

type Loss = 'create' | 'line' | 'lease' | 'write';

function emptyWhole(workId: string, callNumber: number, plate: Json): Json {
  const cursor = { epoch: 2, seq: 20 };
  const summary = { workId, callDate: '2026-10-18', callNumber, plate, vehicleHint: null, lifecycle: 'open', ...cursor };
  return {
    workId, atCursor: { ...cursor },
    kernel: { wireVersion: 'sw-wire/1', kind: 'snapshot', result: {
      workId, cursor: { ...cursor },
      state: { workId, ...cursor, lifecycle: 'open', lines: {}, deletedLineIds: [], deletedReadingIds: [] },
      summary, leases: [], leaseAsOfMs: 1790985600000,
    } },
    fieldState: { fieldPart: { status: 'weighing', version: 1, changedAtCursor: { ...cursor } }, sourceStates: [] },
    readingSources: [],
  };
}

export function createFakeFieldBackend({ pairingCode = '123456', catalog = FAKE_BACKEND_CATALOG, now = () => Date.now() } = {}) {
  const receipt = { wireVersion: 'field-join/1', terminalId: id(2), deviceKey: `fd_${id(3)}`, terminalLabel: '',
    credential: `field1.${'A'.repeat(43)}`, qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL',
      principalId: id(2), deviceKey: `fd_${id(3)}`, qualificationId: id(4), shiftId: id(5), purpose: 'FIELD', mode: 'TEST',
      credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } };
  const works = new Map<string, Json>();
  const finished = new Set<string>();
  const replies = new Map<string, Json>();
  const requests: { path: string; body: Json }[] = [];
  const losses = new Set<Loss>();
  let offline = false;
  // 削除が通った直後の作業の読み直しを落とす（次の 1 回だけ・削除は後端で済んでいる）
  let loseSnapshotAfterDiscard = false, snapshotDown = false;
  const failing = new Set<string>();
  // 接続コードの次の返事（null＝普段どおり）。'lost' は後端が発行したが返事が届かない
  let joinNext: number | 'lost' | null = null;
  // 班次が閉じた・端末が外された：鍵を使う口が全部 401（本物の FieldTerminalService.verify と同じ）
  let revoked = false;
  let qualificationNext: number | null = null;
  let refuseWrite: string | null = null;
  let refuseLeft = 0;
  let created = 0;
  // field-launch/1（外場メモ・内場の戻し・印刷済み）。後端 FieldLaunchService の写し
  const remarks = new Map<string, { text: string; version: number; updatedAtMs: number }>();
  const openReturns = new Map<string, { returnId: string; returnedAtMs: number }>();
  // 閉じた戻し（後端の shared_work_field_returns の最後の 1 件と同じ: 印刷・取消・再送信で閉じる）
  const lastReturns = new Map<string, { returnId: string; returnedAtMs: number; endedKind: string; endedAtMs: number; printedSeen?: { epoch: number; seq: number } | null }>();
  const printed = new Map<string, { slipId: number; slipNo: number | null; printedAtMs: number; forcedAtMs?: number | null }>();
  let returnSeq = 0;
  const sentAtMs = new Map<string, number>(); // 外場が最初に送信した時刻（後端の履歴 sentAtMs）
  const deleted = new Map<string, { kind: 'FIELD' | 'ADMIN' | 'OFFICE'; atMs: number; by: string | null }>(); // 消した事実（D 草稿 v5）
  const pcTabs = new Set<string>(); // 内場が伝票タブを作った作業（後端 shared_work_pc_tab_registrations）
  const origins = new Map<string, 'PC' | 'FIELD'>(); // 来場を作った側（後端 extras.origin・内場の「外場へ回す」は PC）
  const customerLabels = new Map<string, string>(); // 内場のタブの客の名（後端 shared_work_customer_labels・任務 3）

  const digestOf = (kind: string, command: Json, clientSessionKey: string) =>
    createFieldKernelClient({ baseUrl: 'https://digest.test', session: receipt, clientSessionKey,
      fetchImpl: async () => { throw new Error('digest only'); } }).prepare(kind as 'line', command).then((p) => p.digest);
  // 変化待ち（/shared-work/wait・11-09 実時同期 ①）。既定は口が無い（404＝巡回）—— waitEnabled() で開ける
  let waitOpen = false, changeNo = 0;
  let waiters: Array<() => void> = [];
  let waitSignal: AbortSignal | null = null; // handle の今の要求の signal（変化待ちだけが使う）
  const changedNow = () => { changeNo++; const ws = waiters; waiters = []; for (const f of ws) f(); };
  const bump = (w: Json) => { w.atCursor.seq++; const k = w.kernel.result; k.cursor.seq = k.state.seq = k.summary.seq = w.atCursor.seq; changedNow(); };
  const json = (body: Json, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const lost = () => { throw new TypeError('fake: answer lost'); };
  const take = (l: Loss) => losses.delete(l);
  const producer = (digest: string, result: Json) => ({ wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest, result });
  const refused = (c: Json, workId: string, reasonCode: string) => ({ action: c.type, requestId: c.requestId, workId, outcome: 'rejected', reasonCode,
    changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null });

  function applyLine(w: Json, kind: 'line' | 'lease', c: Json) {
    const k = w.kernel.result; bump(w);
    if (kind === 'lease') {
      k.leases = k.leases.filter((r: Json) => r.lineId !== c.lineId);
      k.leases.push({ lineId: c.lineId, held: true, holderRef: HOLDER, expiresAtMs: k.leaseAsOfMs + 60000 });
    } else if (c.type === 'appendReading') {
      k.state.lines[c.lineId] = { lineId: c.lineId, version: 1, fence: 1, readings: { [c.readingId]: { inputs: { ...c.payload.inputs }, recorded: null, createdByRequestId: c.requestId } } };
      k.leases.push({ lineId: c.lineId, held: false, holderRef: null, expiresAtMs: null });
      w.fieldState.sourceStates.push({ lineId: c.lineId, rawLineVersion: 1, latestSourceVersion: null, rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' });
      w.readingSources.push({ lineId: c.lineId, readingId: c.readingId, currentLineVersion: 1, sourceStatus: 'UNRECORDED', recordedSource: null });
    } else if (c.type === 'inputChanged') {
      const line = k.state.lines[c.lineId]; line.version++; line.readings[c.readingId].inputs[c.payload.field] = c.payload.value;
      w.fieldState.sourceStates.find((r: Json) => r.lineId === c.lineId).rawLineVersion = line.version;
      w.readingSources.find((r: Json) => r.lineId === c.lineId && r.readingId === c.readingId).currentLineVersion = line.version;
    }
    w.readingSources.sort((a: Json, b: Json) => a.lineId.localeCompare(b.lineId) || a.readingId.localeCompare(b.readingId));
    const line = k.state.lines[c.lineId];
    return { requestId: c.requestId, workId: w.workId, outcome: 'accepted', reasonCode: null, cursor: { ...w.atCursor },
      lineVersion: line.version, fence: line.fence, ...(kind === 'lease' ? { lease: { held: true, holderRef: HOLDER, expiresAtMs: k.leaseAsOfMs + 60000 } } : {}) };
  }

  function record(w: Json, c: Json) {
    const k = w.kernel.result, line = k.state.lines[c.lineId], reading = line.readings[c.readingId];
    if (c.type === 'correctReading') reading.inputs = { ...c.payload.inputs };
    bump(w); line.version++;
    const canon = (v: string) => { const t = String(v || '0'), [a, f = ''] = (t.startsWith('.') ? '0' + t : t).split('.'); const i = a.replace(/^0+(?=\d)/, ''), fr = f.replace(/0+$/, ''); return fr ? `${i}.${fr}` : i; };
    const grossDecimal = reading.inputs.weight, deductionDecimal = reading.inputs.deductionWeight || '0', unitCode = reading.inputs.unitCode;
    const five = 'tareWeight' in reading.inputs || 'dustRate' in reading.inputs;
    const fiveDecimals = five ? { measurementVersion: 2, grossDecimal: canon(grossDecimal), deductionDecimal: canon(deductionDecimal), tareDecimal: canon(reading.inputs.tareWeight), dustRateDecimal: canon(reading.inputs.dustRate) } : null;
    const net = fiveDecimals ? Number(calculateFieldFiveMeasurement({ weight: fiveDecimals.grossDecimal, tareWeight: fiveDecimals.tareDecimal, dustRate: fiveDecimals.dustRateDecimal, deductionWeight: fiveDecimals.deductionDecimal, unitCode }).netDecimal) : Number(grossDecimal) - Number(deductionDecimal);
    reading.recorded = { readingId: c.readingId, value: net, unitCode, source: 'small' };
    const sourceVersion = w.atCursor.seq;
    Object.assign(w.readingSources.find((r: Json) => r.lineId === c.lineId && r.readingId === c.readingId), { currentLineVersion: line.version, sourceStatus: 'AUTHORITATIVE',
      recordedSource: { sourceVersion, sourceEpoch: w.atCursor.epoch, sourceLineId: c.lineId, sourceLineVersion: line.version, productId: reading.inputs.itemId === '' ? null : reading.inputs.itemId, // 品名未入力（裁定 141）は後端も null
        source: 'small', unitCode, masterRevision: c.payload.masterRevision, grossDecimal, deductionDecimal, ...(fiveDecimals ?? {}) } });
    Object.assign(w.fieldState.sourceStates.find((r: Json) => r.lineId === c.lineId), { rawLineVersion: line.version, latestSourceVersion: sourceVersion, rawDirty: false });
    return { action: c.type, requestId: c.requestId, workId: w.workId, outcome: 'accepted', reasonCode: null, changed: true, cursor: { ...w.atCursor },
      affectedLines: [{ lineId: c.lineId, lineVersion: line.version, fence: line.fence }],
      recordedSources: [{ readingId: c.readingId, sourceVersion, grossDecimal, deductionDecimal, unitCode, ...(fiveDecimals ?? {}) }], tombstones: null, fieldState: structuredClone(w.fieldState) };
  }

  // 後端 FieldWorkDeletionPolicy.reason の写し（関連の表＝伝票の痕は持たないので「閉じた」だけ。送信済み・PC タブは断らない・大王 10-23）
  function discardRefusal(w: Json): string | null {
    if (w.kernel.result.state.lifecycle !== 'open') return 'WORK_NOT_EDITABLE';
    return null;
  }

  async function businessWrite(body: Json): Promise<Response> {
    const c = body.command, w = works.get(c.workId), k = w.kernel.result;
    if (replies.has(c.requestId)) return json(replies.get(c.requestId));
    if (failing.has(c.type)) return new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } }); // 巻き戻して記録なし（本番 ゴミの CHECK 違反 11-07）
    const digest = await digestOf('producer', c, body.clientSessionKey);
    const store = (result: Json, lose: boolean) => { const env = producer(digest, result); replies.set(c.requestId, env); if (lose) lost(); return json(env); };
    if (refuseWrite) { const r = refused(c, w.workId, refuseWrite); if (--refuseLeft <= 0) refuseWrite = null; return store(r, false); }
    if (['markFieldPartCompleted', 'amendPlate', 'reopenFieldPartOnNewGoods', 'discardWork'].includes(c.type) && c.expectedWorkSeq !== k.state.seq)
      return store(refused(c, w.workId, 'VERSION_CONFLICT'), false);
    // 格の書き込み（記録・訂正・target なし）は版だけで判定する（後端 FieldBusinessService.cellWrite・11-09 ② 同時編集）
    if (['completeReading', 'correctReading'].includes(c.type) && !c.target && k.state.lines[c.lineId]
      && typeof c.expectedVersion === 'number' && c.expectedVersion !== k.state.lines[c.lineId].version)
      return store(refused(c, w.workId, 'VERSION_CONFLICT'), false);
    if (c.type === 'discardWork') {
      const reason = discardRefusal(w);
      if (reason) return store(refused(c, w.workId, reason), false);
      bump(w); k.state.lifecycle = k.summary.lifecycle = 'final'; finished.add(w.workId);
      if (loseSnapshotAfterDiscard) { loseSnapshotAfterDiscard = false; snapshotDown = true; }
      return store({ action: c.type, requestId: c.requestId, workId: w.workId, outcome: 'accepted', reasonCode: null, changed: true, cursor: { ...w.atCursor },
        affectedLines: [], recordedSources: [], tombstones: null, fieldState: structuredClone(w.fieldState) }, take('write'));
    }
    if (c.type === 'markFieldPartCompleted') {
      if (!k.summary.plate.number) return store(refused(c, w.workId, 'PLATE_REQUIRED'), false); // 11-08「至少得有一个车号吧」
      const was = w.fieldState.fieldPart.status === 'complete';
      if (!was) { bump(w); w.fieldState.fieldPart = { status: 'complete', version: w.fieldState.fieldPart.version + 1, changedAtCursor: { ...w.atCursor } }; }
      openReturns.delete(w.workId); // 外場が送り直した＝戻しは RESENT で閉じる
      if (!sentAtMs.has(w.workId)) sentAtMs.set(w.workId, now());
      return store({ action: c.type, requestId: c.requestId, workId: w.workId, outcome: 'accepted', reasonCode: null, changed: !was, cursor: { ...w.atCursor },
        affectedLines: [], recordedSources: [], tombstones: null, fieldState: structuredClone(w.fieldState) }, take('write'));
    }
    if (c.type === 'amendPlate') {
      const before = k.summary.plate, next = structuredClone(c.payload.plate);
      const changed = ['number', 'region', 'class', 'kana'].some((key) => (before[key] ?? null) !== (next[key] ?? null));
      if (changed) {
        bump(w); k.summary.plate = next;
        if (!pcTabs.has(w.workId) && w.fieldState.fieldPart.status === 'complete') w.fieldState.fieldPart = { status: 'weighing', version: w.fieldState.fieldPart.version + 1, changedAtCursor: { ...w.atCursor } };
      }
      return store({ action: c.type, requestId: c.requestId, workId: w.workId, outcome: 'accepted', reasonCode: null, changed, cursor: { ...w.atCursor },
        affectedLines: [], recordedSources: [], tombstones: null, fieldState: structuredClone(w.fieldState) }, take('write'));
    }
    if (c.type === 'reopenFieldPartOnNewGoods') {
      const r = applyLine(w, 'line', { requestId: c.requestId, workId: c.workId, epoch: c.epoch, lineId: c.lineId, readingId: c.readingId,
        type: 'appendReading', payload: { inputs: c.payload.inputs, source: 'small', createLine: true } });
      w.fieldState.fieldPart = { status: 'weighing', version: w.fieldState.fieldPart.version + 1, changedAtCursor: { ...w.atCursor } };
      return store({ action: c.type, requestId: c.requestId, workId: w.workId, outcome: 'accepted', reasonCode: null, changed: true, cursor: { ...w.atCursor },
        affectedLines: [{ lineId: c.lineId, lineVersion: r.lineVersion, fence: r.fence }], recordedSources: [], tombstones: null, fieldState: structuredClone(w.fieldState) }, false);
    }
    if (c.type === 'removeReading') {
      const line = k.state.lines[c.lineId];
      bump(w); line.version++;
      delete line.readings[c.readingId]; k.state.deletedReadingIds.push(c.readingId);
      w.readingSources = w.readingSources.filter((r: Json) => !(r.lineId === c.lineId && r.readingId === c.readingId));
      w.fieldState.sourceStates.find((r: Json) => r.lineId === c.lineId).rawLineVersion = line.version;
      return store({ action: c.type, requestId: c.requestId, workId: w.workId, outcome: 'accepted', reasonCode: null, changed: true, cursor: { ...w.atCursor },
        affectedLines: [{ lineId: c.lineId, lineVersion: line.version, fence: line.fence }], recordedSources: [],
        tombstones: { lineId: null, readingId: c.readingId, removedReadingsCount: 1 }, fieldState: structuredClone(w.fieldState) }, false);
    }
    return store(record(w, c), take('write')); // completeReading / correctReading
  }

  async function handle(path: string, body: Json): Promise<Response> {
    requests.push({ path, body });
    if (path === 'join') {
      const next = joinNext; joinNext = null;
      if (typeof next === 'number') return json({ error: 'refused' }, next);
      if (next === 'lost') throw new TypeError('fake: join reply lost');
      if (body?.code !== pairingCode) return json({ error: 'bad code' }, 404);
      revoked = false;
      return json(receipt);
    }
    // 固定端末の入場（field-enter/1）の最小の写し: 6 桁が班次のコードならその場で入る（登録・鍵は realFieldEntry.test が受け持つ）
    if (path === 'code' || path === 'enroll' || path === 'enter') {
      if (path !== 'code' || body?.code !== pairingCode) return json({ wireVersion: 'field-enter/1', error: { code: 'NOT_AUTHORIZED' } }, path === 'enter' ? 401 : 404);
      revoked = false;
      return json({ wireVersion: 'field-enter/1', state: 'OPEN', codeKind: null, join: receipt, terminalKey: null, terminalName: null, todayOnly: null });
    }
    if (revoked) return json({ wireVersion: 'x', error: { code: 'NOT_AUTHORIZED' } }, 401);
    if (path === 'qualification') {
      const next = qualificationNext; qualificationNext = null;
      return next === null ? json(receipt.qualification) : json({ error: 'refused' }, next);
    }
    if (path === 'leave') return new Response(null, { status: 204 });
    if (path === 'shared-work/wait') {
      if (!waitOpen) return json({ error: 'not found' }, 404);
      const token = () => `fake:${changeNo}`;
      if (body?.after !== token()) return json({ token: token() });
      await new Promise<void>((resolve, reject) => {
        waiters.push(resolve);
        waitSignal?.addEventListener('abort', () => { waiters = waiters.filter((f) => f !== resolve); reject(new DOMException('aborted', 'AbortError')); }, { once: true });
      });
      return json({ token: token(), changes: [] });
    }
    if (path === 'catalog') return json({ wireVersion: 'field-catalog/1', kind: 'catalog', result: { items: catalog, nextToken: null } });
    if (path === 'shared-work/create') {
      const command = { requestId: body.requestId, plate: body.plate, vehicleHint: body.vehicleHint };
      if (replies.has(command.requestId)) return json(replies.get(command.requestId));
      created++;
      const workId = id(100 + created), w = emptyWhole(workId, created, structuredClone(body.plate));
      works.set(workId, w);
      changedNow();
      const env = { wireVersion: 'sw-wire/1', kind: 'createWork', digestVersion: 'sw-digest/2', digest: await digestOf('createWork', command, body.clientSessionKey),
        result: { requestId: command.requestId, workId, outcome: 'accepted', reasonCode: null, cursor: { ...w.atCursor }, lineVersion: null, fence: null } };
      replies.set(command.requestId, env);
      if (take('create')) lost();
      return json(env);
    }
    if (path === 'shared-work/list') {
      const items = [...works.values()].filter((w) => !finished.has(w.workId)).map((w) => ({ ...structuredClone(w.kernel.result.summary) }));
      return json({ wireVersion: 'sw-wire/1', kind: 'list', result: { items, nextToken: null } });
    }
    if (path === 'shared-work/business-snapshot-v2') {
      if (snapshotDown) { snapshotDown = false; throw new TypeError('fake: snapshot read lost'); }
      const w = works.get(body.workId);
      if (!w) return json({ error: 'not found' }, 404);
      return json({ wireVersion: 'field-producer/1', kind: 'snapshotV2', result: w });
    }
    if (path === 'shared-work/discard-eligibility') {
      const w = works.get(body.workId);
      if (!w) return json({ error: 'not found' }, 404);
      const reasonCode = discardRefusal(w);
      return json({ wireVersion: 'field-discard-eligibility/1', workId: w.workId, atCursor: { ...w.atCursor }, eligible: reasonCode === null, reasonCode });
    }
    if (path === 'shared-work/business-write') return businessWrite(body);
    if (path === 'shared-work/business-query') {
      const stored = replies.get(body.requestId);
      return json({ wireVersion: 'field-producer/1', kind: 'query', result: { requestKind: 'producer',
        reply: stored ?? { requestId: body.requestId, workId: body.workId ?? null, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', digestVersion: null, digest: null } } });
    }
    if (path === 'shared-work/query') {
      const stored = replies.get(body.requestId);
      if (stored) return json({ wireVersion: 'sw-wire/1', kind: 'query', digestVersion: stored.digestVersion, digest: stored.digest, result: { requestKind: body.requestKind, reply: stored.result } });
      return json({ wireVersion: 'sw-wire/1', kind: 'query', digestVersion: null, digest: null, result: { requestKind: body.requestKind,
        reply: { requestId: body.requestId, workId: body.workId ?? null, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', cursor: null, lineVersion: null, fence: null,
          ...(body.requestKind === 'lease' ? { lease: null } : {}) } } });
    }
    if (path === 'shared-work/line' || path === 'shared-work/lease') {
      const kind = path.endsWith('lease') ? 'lease' : 'line';
      const leaseKeys = ['requestId', 'workId', 'epoch', 'lineId', 'expectedVersion', 'fence', 'clientSeq', 'action'];
      const command = kind === 'lease' ? Object.fromEntries(leaseKeys.map((key) => [key, body[key]])) : body.command;
      if (replies.has(command.requestId)) return json(replies.get(command.requestId));
      const w = works.get(command.workId);
      const digest = await digestOf(kind, command, body.clientSessionKey);
      if (kind === 'line' && command.type === 'appendReading' && w.fieldState.fieldPart.status === 'complete') {
        const env = { wireVersion: 'sw-wire/1', kind, digestVersion: 'sw-digest/2', digest,
          result: { requestId: command.requestId, workId: w.workId, outcome: 'rejected', reasonCode: 'RECONCILIATION_REQUIRED', cursor: null, lineVersion: null, fence: null } };
        replies.set(command.requestId, env); return json(env);
      }
      const env = { wireVersion: 'sw-wire/1', kind, digestVersion: 'sw-digest/2', digest, result: applyLine(w, kind, command) };
      replies.set(command.requestId, env);
      if (take(kind)) lost();
      return json(env);
    }
    if (path === 'shared-work/remark' || path === 'shared-work/extras' || path === 'shared-work/history') return launch(path, body);
    return json({ error: 'unhandled in fake backend' }, 501);
  }

  const extraOf = (w: Json) => ({
    workId: w.workId, lifecycle: w.kernel.result.state.lifecycle, atCursor: { ...w.atCursor }, fieldStatus: w.fieldState.fieldPart.status,
    remark: remarks.get(w.workId) ?? null, returned: openReturns.get(w.workId) ?? null, lastReturn: lastReturns.get(w.workId) ?? null, printed: printed.get(w.workId) ?? null,
    sentAtMs: sentAtMs.get(w.workId) ?? null, pcOpened: pcTabs.has(w.workId), ...(customerLabels.has(w.workId) ? { customerLabel: customerLabels.get(w.workId) } : {}), deleted: deleted.get(w.workId) ?? null,
    ...(origins.has(w.workId) ? { origin: origins.get(w.workId) } : {}),
  });
  const historyPage = { size: 300 };
  const launchReply = (kind: string, result: Json) => json({ wireVersion: 'field-launch/1', kind, result });
  const launchError = (status: number, code: string) => json({ wireVersion: 'field-producer/1', error: { code } }, status);
  function launch(path: string, body: Json): Response {
    if (body?.wireVersion !== 'field-launch/1' || body?.deviceKey !== receipt.deviceKey) return launchError(400, 'UNSUPPORTED_PROTOCOL');
    if (path === 'shared-work/remark') {
      const w = works.get(body.workId);
      if (!w) return launchError(404, 'NOT_AUTHORIZED');
      if (w.kernel.result.state.lifecycle !== 'open') return launchError(409, 'WORK_NOT_EDITABLE');
      if ([...String(body.text)].length > 500) return launchError(400, 'INPUT_TOO_LONG');
      const before = remarks.get(w.workId);
      if (!before || before.text !== body.text) remarks.set(w.workId, { text: body.text, version: (before?.version ?? 0) + 1, updatedAtMs: now() });
      return launchReply('remark', extraOf(w));
    }
    if (path === 'shared-work/extras') {
      return launchReply('extras', { items: (body.workIds as string[]).map((wid) => works.get(wid)).filter(Boolean).map(extraOf) });
    }
    const items = [...works.values()].filter((w) => w.kernel.result.summary.callDate === body.date).map((w) => {
      const k = w.kernel.result, e = extraOf(w);
      const outcome = e.printed ? 'printed' : k.state.lifecycle === 'final' ? 'ended' : e.returned ? 'returned' : e.fieldStatus === 'complete' ? 'sent' : 'weighing';
      const lines = Object.values(k.state.lines).map((line: Json) => ({ lineId: line.lineId, readings: Object.entries(line.readings)
        .filter(([rid]) => !k.state.deletedReadingIds.includes(rid))
        .map(([rid, r]: [string, Json]) => ({ readingId: rid, inputs: { ...r.inputs }, recordedDecimal: r.recorded ? String(r.recorded.value) : null, unitCode: r.recorded?.unitCode ?? null })) }));
      return { ...e, callDate: k.summary.callDate, callNumber: k.summary.callNumber, plate: structuredClone(k.summary.plate), createdAtMs: 1790985600000,
        sentAtMs: sentAtMs.get(w.workId) ?? null, outcome, lines };
    });
    // 後端と同じ: 呼出番号＋workId の順に historyPage 件ずつ、続きは next（"番号:workId"）
    items.sort((a, b) => a.callNumber - b.callNumber || (a.workId < b.workId ? -1 : a.workId > b.workId ? 1 : 0));
    const after = typeof body.after === 'string' ? body.after : null;
    const start = after === null ? 0 : items.findIndex((i) => `${i.callNumber}:${i.workId}` === after) + 1;
    const page = items.slice(start, start + historyPage.size);
    const more = start + historyPage.size < items.length;
    const last = page[page.length - 1];
    return launchReply('history', { date: body.date, items: page, truncated: more, next: more ? `${last.callNumber}:${last.workId}` : null });
  }

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    // つながらない：要求は後端に届かない（何も適用されない）
    if (offline) throw new TypeError('fake: offline');
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const path = url.pathname.replace(/^\/api\/field-agent\//, '');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    waitSignal = init?.signal ?? null;
    return handle(path, body);
  }) as typeof fetch;

  return {
    fetchImpl, receipt, works, requests, pairingCode,
    /** 履歴の 1 回の件数（後端 historyPage・試験で小さくする） */
    historyPage,
    setOffline(value: boolean) { offline = value; },
    /** 次の接続コードの返事を変える（429 の待ち・返事が届かない） */
    joinReplyNext(next: number | 'lost') { joinNext = next; },
    /** 事務所が班次を閉じた・この端末を外した */
    revoke() { revoked = true; },
    /** 次の 1 回だけ、鍵の資格の確かめをこの状態で断る */
    qualificationReplyNext(status: number) { qualificationNext = status; },
    /** 後端は処理したが返事が端末に届かない（次の 1 回だけ） */
    loseNext(kind: Loss) { losses.add(kind); },
    refuseNextWrite(reason: string) { refuseWrite = reason; refuseLeft = 1; },
    /** 次の n 回の書き込みを断る（続けてぶつかる＝同時編集で止まる・#1494） */
    refuseNextWrites(reason: string, n: number) { refuseWrite = reason; refuseLeft = n; },
    /** この種類の書き込みは解除するまで毎回 500（後端で巻き戻す・返事は届く） */
    failWrites(type: string) { failing.add(type); },
    stopFailingWrites() { failing.clear(); },
    /** 次の削除は後端で通るが、その直後の作業の読み直しが 1 回だけ届かない */
    loseSnapshotAfterNextDiscard() { loseSnapshotAfterDiscard = true; },
    /** 内場が伝票タブを作った（10-23 以降は外場の削除を止めない） */
    registerPcTab(workId: string) { pcTabs.add(workId); },
    /** 内場が客の名を送った／消した（null）。後端は null を書かない（non_null）ので消すと欄ごと無くなる */
    /** 来場を作った側（'PC'＝内場の「外場へ回す」） */
    setOrigin(workId: string, origin: 'PC' | 'FIELD') { origins.set(workId, origin); },
    /** 内場が行を採用した（どの行も CORE_LOCKED・lifecycle は open のまま） */
    coreLock(workId: string) {
      const w = works.get(workId); bump(w);
      for (const r of w.fieldState.sourceStates) {
        r.coreGate = 'CORE_LOCKED'; // 採用済みは採用の文脈を必ず持つ（解読器の約束）
        r.pendingContext = {
          sourceId: r.lineId, activeAdoptionId: '00000000-0000-4000-8000-0000000000a1', pendingRevisionId: '00000000-0000-4000-8000-0000000000a2',
          pendingRawVersion: r.rawLineVersion, baseCoreSlipVersion: 0, bindingId: '00000000-0000-4000-8000-0000000000a3', bindingVersion: 1,
        };
      }
    },
    setCustomerLabel(workId: string, label: string | null) { if (label === null) customerLabels.delete(workId); else customerLabels.set(workId, label); },
    /** 内場（PC）が車番を手で直した（pcEdit の plate・外場部分の状態は変えない） */
    officeAmendPlate(workId: string, plate: Json) { const w = works.get(workId); bump(w); w.kernel.result.summary.plate = structuredClone(plate); },
    /** 内場が印刷して採用した（lifecycle final・一覧から消える） */
    finishWork(workId: string, admin?: { by: string; kind?: 'ADMIN' | 'OFFICE' }) {
      finished.add(workId);
      if (admin) deleted.set(workId, { kind: admin.kind ?? 'ADMIN', atMs: now(), by: admin.by });
      const w = works.get(workId); bump(w); const k = w.kernel.result; k.state.lifecycle = k.summary.lifecycle = 'final';
    },
    /** 内場が「外場へ戻す」（送信済みの作業だけ・外場部分は complete→weighing） */
    returnWork(workId: string) {
      const w = works.get(workId);
      if (w.fieldState.fieldPart.status !== 'complete') throw new Error('fake: not submitted');
      bump(w); w.fieldState.fieldPart = { status: 'weighing', version: w.fieldState.fieldPart.version + 1, changedAtCursor: { ...w.atCursor } };
      openReturns.set(workId, { returnId: id(900 + ++returnSeq), returnedAtMs: now() });
    },
    /** 内場が「戻すを取り消す」（weighing→complete に戻す） */
    cancelReturn(workId: string) {
      const w = works.get(workId);
      const open = openReturns.get(workId);
      if (!open || !openReturns.delete(workId)) return;
      lastReturns.set(workId, { ...open, endedKind: 'CANCELLED', endedAtMs: now() });
      bump(w); w.fieldState.fieldPart = { status: 'complete', version: w.fieldState.fieldPart.version + 1, changedAtCursor: { ...w.atCursor } };
    },
    /**
     * 内場が初回印刷した（印刷済み＋final・一覧から消える）。
     * seen: 戻したまま強制印刷したとき PC が取り込んでいた位置（V164）。'now'＝今の位置（全部届いていた）・省略＝送らない旧い PC
 * forcedAtMs: 伝票の控えに刷った時刻（後端は slips の forcedAt から渡す）。省略＝旧い後端
     */
    printWork(workId: string, slipNo: number, seen?: { epoch: number; seq: number } | 'now' | null, forcedAtMs?: number) {
      // 戻したまま刷った（取り消しが届かないときの強制印刷）なら、後端は戻しを PRINTED で閉じる
      const open = openReturns.get(workId);
      const at = seen === 'now' ? { ...works.get(workId).atCursor } : seen ?? null;
      if (open) lastReturns.set(workId, { ...open, endedKind: 'PRINTED', endedAtMs: now(), printedSeen: at });
      openReturns.delete(workId);
      printed.set(workId, { slipId: slipNo, slipNo, printedAtMs: now(), ...(forcedAtMs === undefined ? {} : { forcedAtMs }) });
      finished.add(workId);
      const w = works.get(workId); bump(w); const k = w.kernel.result; k.state.lifecycle = k.summary.lifecycle = 'final';
    },
    /** 作業の今の位置（PC がここまで取り込んだ、を作るため） */
    cursorOf(workId: string): { epoch: number; seq: number } { return { ...works.get(workId).atCursor }; },
    remarks,
    /** 内場がその行を入力中（借りを PC が持つ） */
    /** 変化待ちの口を開ける（既定は 404＝未配布の後端） */
    waitEnabled() { waitOpen = true; },
    /** いま変化を待っている要求の数 */
    waitingCount() { return waiters.length; },
    officeHolds(workId: string, lineId: string) {
      const w = works.get(workId), k = w.kernel.result; bump(w);
      k.leases = k.leases.filter((r: Json) => r.lineId !== lineId);
      k.leases.push({ lineId, held: true, holderRef: 'PC', expiresAtMs: k.leaseAsOfMs + 60000 });
    },
    /**
     * 内場（PC）が外場の行を直して書き戻した（#917: 借りを取る → correctReading → 放す）。
     * 後端 TypedSharedWorkService と同じく、取る・放すで柵が 1 ずつ進み、記録で行の版が進む
     */
    officeCorrects(workId: string, lineId: string, readingId: string, inputs: Json) {
      const w = works.get(workId), k = w.kernel.result, line = k.state.lines[lineId];
      const source = w.readingSources.find((r: Json) => r.lineId === lineId && r.readingId === readingId);
      bump(w); line.fence++;
      record(w, { type: 'correctReading', requestId: `office-${id(700 + w.atCursor.seq)}`, lineId, readingId,
        payload: { inputs: { ...line.readings[readingId].inputs, ...inputs }, masterRevision: source.recordedSource.masterRevision } });
      bump(w); line.fence++;
    },
    writes(type: string) { return requests.filter((r) => r.body?.command?.type === type); },
  };
}
