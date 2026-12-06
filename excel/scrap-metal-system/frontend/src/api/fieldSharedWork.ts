import client from './client';
import {
  decodeFieldShifts,
  decodeStaffContext,
  decodePcTabRegistration,
  decodeWorkList,
  decodeFieldSnapshot,
  FieldProtocolError,
  type Cursor,
  type FieldShift,
  type PendingContext,
  type ShiftCursor,
} from '../utils/fieldSharedWorkSnapshot';
import { decodeFieldLaunchReply, FIELD_LAUNCH_WIRE, type FieldLaunchExtra } from '../utils/fieldLaunch';
import { decodeFieldHandoverResult, type FieldHandoverReply, type FieldHandoverRequest } from '../utils/fieldHandover';
import { decodeFieldPcEditResult, type FieldPcEditReply, type FieldPcEditRequest } from '../utils/fieldPcEdit';
// Keep response text until the closed decoder can reject duplicate JSON keys.
const config = (signal: AbortSignal) => ({
  signal,
  timeout: 15000,
  responseType: 'text' as const,
  transformResponse: [(value: unknown) => value],
});
const textConfig = { timeout: 15000, responseType: 'text' as const, transformResponse: [(value: unknown) => value] };
/** 書き込みの答え（JSON の文字列）を読む。形の細部は呼ぶ側が要る分だけ見る */
function parseReply(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { throw new FieldProtocolError(); }
}
export type FieldLeaseRequest = {
  deviceKey: string; clientSessionKey: string; requestId: string; workId: string; epoch: number;
  lineId: string; expectedVersion: number; fence: number; clientSeq: number;
  action: 'acquire' | 'renew' | 'release' | 'takeover';
};
type Outcome = { outcome?: 'accepted' | 'rejected'; reasonCode?: string | null };
export type FieldLeaseReply = { result?: Outcome & { lineVersion?: number; fence?: number; lease?: { held?: boolean; holderRef?: string | null; expiresAtMs?: number | null } | null } };
/** 行の「いま触っている」札（11-09 ② 同時編集）。版・柵を動かさず、書き込みも止めない。答えは使わない（札は相手の画面に出るだけ） */
export type FieldPresenceRequest = { deviceKey: string; workId: string; lineId: string; action: 'enter' | 'renew' | 'leave' };
export type FieldCorrectRequest = {
  deviceKey: string; clientSessionKey: string; requestId: string; workId: string; epoch: number; clientSeq: number;
  lineId: string; readingId: string; expectedVersion: number; fence: number;
  inputs: { itemId: string; unitCode: string; weight: string; deductionWeight: string; tareWeight: string; dustRate: string };
  masterRevision: string; pendingContext: PendingContext | null;
};
export type FieldWriteReply = { result?: Outcome & { changed?: boolean; affectedLines?: { lineId: string; lineVersion: number; fence: number }[] } };
/** 旧い後端が新しい一覧の形を断ったとき、この時刻まで旧い形で読む（後端の配布後に新しい形へ戻る） */
let legacyListUntil = 0;
const LEGACY_LIST_MS = 60_000;
/** 後端の待ち（25 秒）より長く。短いと待ちの途中で切って、毎回すぐ繋ぎ直す熱いループになる */
const WAIT_TIMEOUT_MS = 35_000;

export const fieldSharedWorkApi = {
  shifts: async (cursor: ShiftCursor | null, signal: AbortSignal) => {
    const page = decodeFieldShifts(
      (
        await client.get('/field-shifts', {
          ...config(signal),
          params: { state: 'OPEN', limit: 20, ...(cursor ?? {}) },
        })
      ).data
    );
    if (page.state !== 'OPEN') throw new FieldProtocolError();
    return page;
  },
  // Initial null registers principal/device metadata; it is not a side-effect-free read.
  context: async (actor: string, shift: FieldShift, existing: string | null, signal: AbortSignal) => {
    const context = decodeStaffContext(
      (
        await client.post(
          '/shared-work/context',
          { shiftId: shift.shiftId, existingDeviceKey: existing },
          config(signal)
        )
      ).data,
      actor,
      shift.shiftId,
      shift.mode
    );
    if (existing !== null && context.deviceKey !== existing) throw new FieldProtocolError();
    return context;
  },
  // 過渡期: 新しい後端は field-pc-tab-list/1 を読み、まだ配布前の後端は sw-wire/1 しか知らない（新しい形を 400 で返す）。
  // 先に新しい形を試し、400 のときだけ旧い形で読み直す。旧い形で読めたあとは一定時間その形を使い、後端が配布されたら取り直す。
  // ⚠️ 新しい後端が旧い形の一覧を受けると「PC 已見」（外場から削除できない）を記録するので、旧い形に居続けないよう時間で戻す。
  list: async (device: string, session: string, token: string | null, signal: AbortSignal) => {
    const post = async (wireVersion: string) =>
      decodeWorkList(
        (
          await client.post(
            '/shared-work/list',
            { wireVersion, deviceKey: device, clientSessionKey: session, afterToken: token, limit: 100 },
            config(signal)
          )
        ).data
      );
    if (Date.now() < legacyListUntil) return post('sw-wire/1');
    try {
      const current = await post('field-pc-tab-list/1');
      legacyListUntil = 0;   // 新しい形が通った＝後端は配布済み
      return current;
    } catch (error) {
      if ((error as { response?: { status?: number } })?.response?.status !== 400) throw error;
      const legacy = await post('sw-wire/1');
      legacyListUntil = Date.now() + LEGACY_LIST_MS;   // 旧い形で読めたときだけ、しばらく旧い形を使う
      return legacy;
    }
  },
  // Idempotent server fact: a work with a PC tab must no longer be discarded by FIELD.
  registerPcTab: async (device: string, session: string, work: string, signal: AbortSignal) =>
    decodePcTabRegistration(
      (
        await client.post(
          '/shared-work/register-pc-tab',
          { wireVersion: 'field-producer/1', deviceKey: device, clientSessionKey: session, workId: work },
          config(signal)
        )
      ).data,
      work
    ),
  /** 管理者による外場来場の強制終了（理由は求めない。誰がいつは後端が記録する）。ADMIN 以外は 403 */
  adminEnd: async (device: string, work: string, signal?: AbortSignal) =>
    (
      await client.post(
        '/shared-work/admin-end',
        { wireVersion: 'field-producer/1', deviceKey: device, workId: work },
        signal ? config(signal) : undefined
      )
    ).data as { ended?: boolean },
  /**
   * 外場の共有作業が何か変わるまで後端で待つ（長ポーリング・最大 25 秒）。中身は返さず番号だけ ——
   * 返ってきたらいつもの一覧・snapshot を読む。初回は null を渡すと待たずに今の番号が返る。
   * まだ配布前の後端は 404（呼ぶ側は従来の 3 秒巡回へ戻る）。
   */
  wait: async (after: string | null, signal: AbortSignal) => {
    const res = await client.post('/shared-work/wait', { after }, { signal, timeout: WAIT_TIMEOUT_MS });
    const token = (res.data as { token?: unknown } | null)?.token;
    if (typeof token !== 'string' || token === '') throw new FieldProtocolError();
    return { token };
  },
  /** PC が外場の 1 行を触る間だけ持つ租約（取る・延ばす・放す・札を押して取り上げる）。答えは後端の生の形 */
  lease: async (body: FieldLeaseRequest, signal?: AbortSignal) =>
    parseReply(
      (await client.post('/shared-work/lease', { wireVersion: 'sw-wire/1', ...body }, signal ? config(signal) : textConfig)).data
    ) as FieldLeaseReply,
  /** PC が外場の 1 行の欄に居る間だけ立てる札（入る・延ばす・出る）。外場の端末に「内場が入力中」と小さく出る */
  presence: async (body: FieldPresenceRequest, signal?: AbortSignal) =>
    (await client.post('/shared-work/presence', body, signal ? config(signal) : undefined)).data as unknown,
  /** PC で直した外場の読取を書き戻す（correctReading・その場の訂正・target なし） */
  correctReading: async (body: FieldCorrectRequest, signal?: AbortSignal) =>
    parseReply(
      (
        await client.post(
          '/shared-work/business-write',
          {
            wireVersion: 'field-producer/1', deviceKey: body.deviceKey, clientSessionKey: body.clientSessionKey,
            command: {
              requestId: body.requestId, workId: body.workId, epoch: body.epoch, clientSeq: body.clientSeq, type: 'correctReading',
              lineId: body.lineId, readingId: body.readingId, expectedVersion: body.expectedVersion, fence: body.fence,
              payload: { inputs: body.inputs, reason: null, masterRevision: body.masterRevision, target: null, pendingContext: body.pendingContext },
            },
          },
          signal ? config(signal) : textConfig
        )
      ).data
    ) as FieldWriteReply,
  /** 品目のいまの単位と masterRevision（correctReading に要る）。外場の目録は端末鍵でしか読めないので職員用の 1 件 */
  catalogItem: async (productId: string, signal?: AbortSignal) => {
    const out = parseReply((await client.post('/shared-work/catalog-item', { productId }, signal ? config(signal) : textConfig)).data) as {
      productId?: unknown; unitCode?: unknown; masterRevision?: unknown;
    };
    if (out.productId !== productId || typeof out.unitCode !== 'string' || typeof out.masterRevision !== 'string') throw new FieldProtocolError();
    return { productId, unitCode: out.unitCode, masterRevision: out.masterRevision };
  },
  // ── field-launch/1（外場メモ・内場の戻し・印刷済み・大王 10-18 上線前の 4 件）。読めない形は decodeFieldLaunchExtra が落とす ──
  /** 作業ごとの付帯事実（メモ・開いた戻し・最後の戻し・印刷済み）。見えない作業は黙って落ちる */
  extras: async (device: string, works: string[], signal?: AbortSignal) =>
    decodeFieldLaunchReply(
      (await client.post('/shared-work/extras', { wireVersion: FIELD_LAUNCH_WIRE, deviceKey: device, workIds: works }, signal ? { signal, timeout: 15000 } : undefined)).data,
      'extras'
    ).items as FieldLaunchExtra[],
  /** 外場に見せる客の名（名前だけ・null＝消す・任務 3）。答えは extras の 1 件 */
  customerLabel: async (device: string, work: string, label: string | null) =>
    decodeFieldLaunchReply((await client.post('/shared-work/customer-label', { wireVersion: FIELD_LAUNCH_WIRE, deviceKey: device, workId: work, label })).data, 'customerLabel') as FieldLaunchExtra,
  /** 「↩ 外場へ戻す」（送信済みだけ・二度押しは同じ戻し） */
  returnToField: async (device: string, work: string) =>
    decodeFieldLaunchReply((await client.post('/shared-work/return-to-field', { wireVersion: FIELD_LAUNCH_WIRE, deviceKey: device, workId: work })).data, 'return') as FieldLaunchExtra,
  /** 「戻すを取り消す」 */
  cancelReturn: async (device: string, work: string) =>
    decodeFieldLaunchReply((await client.post('/shared-work/cancel-return', { wireVersion: FIELD_LAUNCH_WIRE, deviceKey: device, workId: work })).data, 'cancelReturn') as FieldLaunchExtra,
  /** 「同じ荷 → この外場の作業を閉じる」（伝票にしない・外場の作業は final・大王 10-20） */
  closeSameLoad: async (device: string, work: string, slipId: number) =>
    decodeFieldLaunchReply((await client.post('/shared-work/close-same-load', { wireVersion: FIELD_LAUNCH_WIRE, deviceKey: device, workId: work, slipId })).data, 'closeSameLoad') as FieldLaunchExtra,
  /**
   * 札を「この来場を終わらせる」（外場の作業は final・外場には「内場で N を閉じました」・大王 10-24）。
   * open=true は戻していない普通の札から（裁定 145〔仮番〕）。付けなければ戻した札から＝後端は開いた戻しを求める
   * （一問の間に外場が直して送り直したら NOT_RETURNED で札を残す）
   */
  officeClose: async (device: string, work: string, open = false) =>
    decodeFieldLaunchReply((await client.post('/shared-work/office-close', { wireVersion: FIELD_LAUNCH_WIRE, deviceKey: device, workId: work, ...(open ? { open: true } : {}) })).data, 'officeClose') as FieldLaunchExtra,
  /** 初回印刷の成功を外場へ（外場の作業は final・再印刷は何もしない） */
  // 「外場へ回す」: PC の伝票（車番・商品の付いた行）を外場の来場として作る。requestId が同じなら後端は同じ答えを返す（二度押し・再送で 2 件作らない）
  handoverFromPc: async (device: string, requestId: string, req: Pick<FieldHandoverRequest, 'plate' | 'lines'>): Promise<FieldHandoverReply> =>
    decodeFieldHandoverResult(decodeFieldLaunchReply((await client.post('/shared-work/handover-from-pc', {
      wireVersion: FIELD_LAUNCH_WIRE, deviceKey: device, requestId, plate: req.plate, lines: req.lines,
    }, textConfig)).data, 'handoverFromPc')),
  /** PC で足した行・消した行・直した車番（同じ requestId は同じ答え・中身が違えば 409） */
  pcEdit: async (device: string, requestId: string, req: FieldPcEditRequest): Promise<FieldPcEditReply> =>
    decodeFieldPcEditResult(decodeFieldLaunchReply((await client.post('/shared-work/pc-edit', {
      wireVersion: FIELD_LAUNCH_WIRE, deviceKey: device, requestId, workId: req.workId, add: req.add, remove: req.remove, plate: req.plate,
    }, textConfig)).data, 'pcEdit')),
  markPrinted: async (device: string, work: string, slipId: number) =>
    decodeFieldLaunchReply((await client.post('/shared-work/mark-printed', { wireVersion: FIELD_LAUNCH_WIRE, deviceKey: device, workId: work, slipId })).data, 'markPrinted') as FieldLaunchExtra,
  snapshot: async (
    device: string,
    session: string,
    work: string,
    cursor: Cursor | null,
    signal: AbortSignal
  ) =>
    decodeFieldSnapshot(
      (
        await client.post(
          '/shared-work/business-snapshot-v2',
          {
            wireVersion: 'field-producer/1',
            deviceKey: device,
            clientSessionKey: session,
            workId: work,
            minCursor: cursor,
          },
          config(signal)
        )
      ).data
    ),
};
export type FieldSharedWorkApi = Pick<typeof fieldSharedWorkApi, 'shifts' | 'context' | 'list' | 'snapshot'>;
// 変化待ち（wait）は無くてもよい: 無い・未配布なら従来の巡回だけで動く
export type FieldOrderTabsApi = Omit<typeof fieldSharedWorkApi, 'wait' | 'lease' | 'presence' | 'correctReading' | 'catalogItem' | 'handoverFromPc' | 'pcEdit' | 'customerLabel'> & Partial<Pick<typeof fieldSharedWorkApi, 'wait' | 'customerLabel'>>;
/** 書き戻し（①-b-2）が使う口（snapshot は版・柵のずれで断られたときの読み直し） */
export type FieldWriteBackApi = Pick<typeof fieldSharedWorkApi, 'presence' | 'correctReading' | 'catalogItem' | 'snapshot'>;
/** PC で足した行・消した行・直した車番を送る口（useFieldPcEdit） */
export type FieldPcEditApi = Pick<typeof fieldSharedWorkApi, 'pcEdit'>;
