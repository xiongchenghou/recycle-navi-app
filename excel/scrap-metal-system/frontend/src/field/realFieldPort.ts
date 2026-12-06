/**
 * 本物の外場ポート：FieldPort を field-frontend の通信規約（protocol/*.mjs・写し）の上に載せる。
 *
 * - 通信・版・借り（lease）・未確定の問い合わせは全部 createFieldWorkConnection が持つ。ここは「画面の形 ↔ 規約の呼び方」の翻訳だけ。
 * - ペアリング（6 桁）はこのポートの外（画面はまだ無い・D 草稿待ち）。session が paired になってから使う。
 * - 後端に口が無いものは「できるだけ近い写像」か、はっきり印を付けた no-op にしてある（下の GAP: 印）。
 * - 外場メモ・内場の戻し・印刷済み・按日期の履歴は別の口 field-launch/1（realFieldLaunch.ts）。launch を渡さなければ前の推し量りのまま
 *
 * 記憶は端末のメモリだけ（field-frontend の既定と同じ・永続の journal は使わない）。だから
 * 「外場で閉じる」は使えない（GAP）。前に書いた読取の修正は姿から取り込む（メモリの端末だけ）。
 */
import { GARBAGE_PRODUCT_ID, GARBAGE_REVISION, UNASSIGNED_REVISION, type FieldSnapshot, type WorkSummary } from '../utils/fieldSharedWorkSnapshot';
import { OTHER_PRODUCT_ID, overlayOwnRowCells, overwrittenCells, plateChanged, rememberMine, tabFromSnapshot, tabTotals, writtenBy, type FieldPlateValue, type FieldRow, type FieldTab } from './fieldModel';
import { FieldPortError, type FieldCatalogItem, type FieldHistoryEntry, type FieldPort, type FieldPortEvent } from './fieldPort';
import { ackOfficeMarks, stickOfficeMarks, type OfficeChangedMarks } from './fieldOfficeChangedMarks';
import { createFieldLaunchClient, historyTotals, type FieldLaunchClient, type FieldLaunchExtra, type FieldLaunchHistoryItem } from './realFieldLaunch';
import type { FieldCursor, FieldForcedNotice, FieldPortMemory, FieldTracked } from './fieldPortMemory';
import { createFieldPairingPorts } from './protocol/fieldPairingPorts.mjs';
import { createRealFieldPairing, recordingPairingPorts, type OnlineSource } from './realFieldPairing';
import { createFieldEnterClient, createRealFieldEntry, stagedJoinPorts, type FieldTerminalKeyStore } from './realFieldEntry';
import { createFieldPairingSession } from './protocol/fieldPairingSession.mjs';
import { createQualifiedFieldKernelClient } from './protocol/fieldQualifiedClient.mjs';
import { bindFieldWorkReadActivity } from './protocol/fieldWorkActivity.mjs';
import { createFieldScaleClient, type FieldScaleClient } from './realFieldScale';
import { createFieldChangesClient, startFieldChangeLoop, type FieldChangesClient } from './realFieldChanges';
import { fetchPlateCandidates } from './protocol/fieldPlateCandidates.mjs';
import { fetchUsualProducts } from './protocol/fieldUsualProducts.mjs';
import { fetchProductCategories } from './protocol/fieldProductCategories.mjs';
import { fetchCommonRemarks } from './protocol/fieldCommonRemarks.mjs';
import {
  createFieldWorkConnection,
  type FieldDiscardController,
  type FieldPairingSession,
  type FieldReadingController,
  type FieldReadingInput,
  type FieldWireCatalogItem,
  type FieldWorkConnection,
  type FieldWorkController,
} from './protocol/fieldWorkConnection.mjs';

/** 外場の借り手名（後端 TypedSharedWorkService と同じ）。内場は 'PC' */
export const FIELD_HOLDER_REF = '現場';

/** 待てば通るかもしれない失敗（未確定・混雑・読み直し待ち・版のずれ・つながらない） */
/** 消えた来場の付帯事実が読めないとき、決めずに待つ回数（一覧の読み直し 3 秒 × 5 ≒ 15 秒） */
const GONE_EXTRAS_RETRIES = 5;

const RETRYABLE = /UNKNOWN|BUSY|SNAPSHOT_FAILED|NOT_SENT|VERSION_CONFLICT|OPEN_FAILED|LIST_FAILED|CATALOG_FAILED|PREPARE_FAILED/;

export function toFieldPortError(error: unknown, fallback = 'FIELD_UNKNOWN'): FieldPortError {
  if (error instanceof FieldPortError) return error;
  const code = typeof (error as { code?: unknown } | null)?.code === 'string' ? (error as { code: string }).code : fallback;
  return new FieldPortError(code, RETRYABLE.test(code));
}

const jst = (ms: number) => new Date(ms + 9 * 3600_000).toISOString();
const sameNumber = (a: string, b: string | undefined) => b !== undefined && Number(a === '' ? '0' : a) === Number(b === '' ? '0' : b);
const blankZero = (s: string) => (s.trim() === '' ? '0' : s.trim());
/** ゴミの書き込み用の品目（後端 FieldCatalogService の予約・ダスト・重量引は 0・単価は内場が持つ） */
const GARBAGE_WIRE: FieldWireCatalogItem = Object.freeze({
  productId: GARBAGE_PRODUCT_ID, name: 'ゴミ', categoryId: null, category: null, unitCode: 'kg', unitState: 'ACTIVE',
  defaultWeightDeductionRaw: '0', masterRevision: GARBAGE_REVISION, defaultDustRateRaw: '0',
});

/** 「その他」の書き込み用の品目（裁定 141 の品名未入力の番兵・名前は送らない・ダスト／重量引は 0・品名は内場が入れる） */
const OTHER_WIRE: FieldWireCatalogItem = Object.freeze({
  productId: OTHER_PRODUCT_ID, name: '', categoryId: null, category: null, unitCode: 'kg', unitState: 'ACTIVE',
  defaultWeightDeductionRaw: '0', masterRevision: UNASSIGNED_REVISION, defaultDustRateRaw: '0',
});

export type RealFieldPort = FieldPort & {
  /** subscribe の一拍分（一覧と各作業の読み直し）を今すぐ。テストと「結果を確認」から使う */
  pollNow(): Promise<void>;
  attemptOf(tab: FieldTab, row: FieldRow): string | null;
};

/**
 * 前に読んだ姿をそのまま使ってよいか: 一覧の版・状態が同じ・誰も行を借りていない（借りは時刻で切れて版が進まない）・古すぎない。
 * 🔴 姿（snapshot）に新しい出どころを足すときは、それが変わったら必ず作業の seq を進めること（進めないと最長 15 秒古い姿が出る）
 */
export const SNAPSHOT_REUSE_MS = 15_000;
export function reusable(view: FieldSnapshot, summary: WorkSummary, ageMs: number): boolean {
  return ageMs < SNAPSHOT_REUSE_MS && view.atCursor.epoch === summary.epoch && view.atCursor.seq === summary.seq
    && view.kernel.result.state.lifecycle === summary.lifecycle && !view.kernel.result.leases.some((l) => l.held);
}

/** 行の品目 ID → 書き込みに使う品目。ゴミは一覧に無くても予約の品目（一覧に同じ ID が来ても予約の方） */
export function fieldWireProduct(id: string, catalog: ReadonlyMap<string, FieldWireCatalogItem>): FieldWireCatalogItem | undefined {
  return id === GARBAGE_PRODUCT_ID ? GARBAGE_WIRE : id === OTHER_PRODUCT_ID ? OTHER_WIRE : catalog.get(id);
}

export function createRealFieldPort(deps: {
  session: FieldPairingSession;
  connection: FieldWorkConnection;
  /** 一覧の読み直しの間隔（既定 3 秒）。作業そのものの読み直しは connection の polling が持つ */
  pollMs?: number;
  now?: () => number;
  clock?: { setInterval: typeof setInterval; clearInterval: typeof clearInterval };
  /** 一覧が読めなかったとき「鍵がもう使えない（班次が閉じた・外された）」かを確かめる。true なら 'ended' を出す */
  checkEnded?: () => Promise<boolean>;
  /** 画面が隠れている／網が無い間は一覧も読まない（bindFieldWorkReadActivity と同じ条件。ブラウザだけ） */
  activity?: { page: { visibilityState: string }; network: { onLine: boolean } };
  /** 外場メモ・戻し・印刷済み・履歴の口（field-launch/1）。無ければ GAP の推し量り */
  launch?: FieldLaunchClient;
  /** 画面を作り直しても覚えておく（見ていた来場・「わかった」前の強制印刷の知らせ）。無ければ画面の間だけ */
  memory?: FieldPortMemory;
  /** 秤の口（/field-agent/scale）。無ければ秤は無い */
  scale?: FieldScaleClient;
  /** 共有作業の変化待ち（/field-agent/shared-work/wait・11-09 実時同期 ①）。有れば起きた瞬間に読み、巡回は口が無いときだけ。無ければ巡回 */
  changes?: FieldChangesClient;
  /** 変化待ちの輪の時計（テストで止める）。無ければ本物 */
  waitTimers?: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'>;
  /** 車番候補の口（GET /field-agent/plate-candidates）。無ければ候補を出さず今までどおり車両詳細へ */
  plateCandidates?: FieldPort['plateCandidates'];
  /** この車のいつもの口（GET /field-agent/usual-products）。無ければ上段は空の枠のまま */
  usualProducts?: FieldPort['usualProducts'];
  /** 大分類の口（GET /field-agent/product-categories）。無ければ品目の分類名を出てきた順に */
  productCategories?: FieldPort['productCategories'];
  /** よく使う備考の口（GET /field-agent/remarks）。無ければ備考の面板は字を打つ欄だけ */
  commonRemarks?: FieldPort['commonRemarks'];
}): RealFieldPort {
  const { session, connection } = deps;
  const now = deps.now ?? (() => Date.now());
  const clock = deps.clock ?? { setInterval: globalThis.setInterval.bind(globalThis), clearInterval: globalThis.clearInterval.bind(globalThis) };
  const pollMs = deps.pollMs ?? 3000;
  const readable = () => !deps.activity || (deps.activity.page.visibilityState === 'visible' && deps.activity.network.onLine === true);
  let pollTimer: ReturnType<typeof setInterval> | null = null; // 購読の集まりで 1 つ（0→1 で作り 1→0 で止める）
  let stopChanges: (() => void) | null = null; // 変化待ちの輪（changes が有るとき・購読の集まりで 1 つ）
  // 書いている間に変化待ちが起きた: 読みを捨てると次の合図（最長 25 秒後）まで映らないので、書き終えたら 1 回読む
  let pollAfterWrite = false;

  const catalogById = new Map<string, FieldWireCatalogItem>();
  const known = new Map<string, FieldTab>(); // workId → 最後に返したタブ（キー・内場の変更・dirty の基準）
  const summaries = new Map<string, WorkSummary>();
  // 一覧の読み直しで最後に読んだ姿（workId → 姿と読んだ時刻）。一覧の版（epoch・seq）が同じなら読み直さない（10-22 DT3 実測:
  // 開いている来場 8 台を 3 秒ごとに全部読み、1 分に 140 回超）。借りが残る姿は時刻で切れるので毎回読む・長くても SNAPSHOT_REUSE_MS
  const lastViews = new Map<string, { view: FieldSnapshot; at: number }>();
  const remarks = new Map<string, string>(); // まだ後端へ届いていない外場メモ（launch が無ければずっとここだけ）
  const extras = new Map<string, FieldLaunchExtra>(); // 作業ごとの付帯事実（最後に読めたもの）
  const announced = new Map<string, string>(); // workId → チンを鳴らした戻し（同じ戻しで 2 回鳴らさない）
  const dirty = new Set<string>(); // 送信後に直した作業
  const sentLog = new Map<string, { date: string; at: string }>(); // この端末が送った時刻（JST）
  // 仮キーの行 → この端末がそれで作った読取。保存の返事が画面へ届く前に同じ行がもう一度保存される（総重量を
  // 打ってすぐ風袋へ移る）と、画面はまだ readingId の無い行を渡してくる。新規として送ると同じ品目が 2 行になる（10-18 実測）
  const createdFrom = new Map<string, { readingId: string; lineId: string }>();
  /** 読み直しで止まった新しい読取を作った行（slotOf）。片付けるときに記録済みの読取をその行へ結ぶ */
  let stuckSlot: string | null = null;
  /** stuckSlot を立てたときに端末が持っていた読取（前の行の物）。新しい読取を作る前に断られると端末はこれを持ったまま */
  let stuckBefore: string | null = null;
  const slotOf = (workId: string, rowKey: string) => `${workId}\u0000${rowKey}`;
  // 被盖（2.0 11-09 ②）: workId → `${readingId}:${欄}` → この端末が最後に書いた値。memory だけ（再読込で消える＝その後は知らせない・設計 v3 §6）
  const mine = new Map<string, Map<string, string>>();
  // 「内場が変更」の札（裁定 278〔仮番〕）: 車ごと・読取 id で覚える。外場が「決定」するまで残す。平板の内存だけ（刷新で消える）
  const officeMarks: OfficeChangedMarks = new Map();
  let overwroteSeq = 0;
  /** 書けた行の、直した格だけを覚える。値は後端が返した値（版が古くて重ねて送り直した時も、送り直した後の値） */
  function noteMine(workId: string, before: FieldRow | null, target: FieldRow, after: FieldTab) {
    const readingId = target.readingId ?? createdFrom.get(slotOf(workId, target.key))?.readingId ?? null;
    const written = readingId ? after.rows.find((r) => r.readingId === readingId) : undefined;
    if (!readingId || !written) return;
    const changed = new Map<string, string>();
    rememberMine(changed, before, { ...target, readingId });
    if (changed.size === 0) return;
    const m = mine.get(workId) ?? new Map<string, string>();
    for (const k of changed.keys()) {
      const cell = k.slice(k.lastIndexOf(':') + 1);
      const v = cell === 'product' ? written.productId ?? '' : cell === 'dust' ? written.dustRate : written[cell as 'gross' | 'tare' | 'deduction'];
      m.set(k, v ?? '');
    }
    mine.set(workId, m);
  }
  // 内場に戻されている間に外場が直した行（workId → 読取 id／新しい行の仮キー → 最後に直した書き込みの作業の位置）。
  // 内場が戻したまま強制印刷したら「直した N か所は伝票に入っていません」と出す（D 草稿 v2 f・大王 10-19）。
  // N は PC が取り込んでいた位置（後端の printedSeen・V164）より後に直した所だけ —— PC へ届いて伝票に入った直しは数えない（T 実測 10-19 A）。
  // 送り直した・新しく戻された・閉じたら消す。backReturn はその直しがどの戻しの間のものか（画面を作り直しても同じ戻しなら引き継ぐ）
  const backEdits = new Map<string, Map<string, FieldCursor | null>>();
  const backReturn = new Map<string, string>();
  // 位置の無い旧い覚え書きが持っていた数（edits を超える分）。新しい直しが足されても、その戻しが閉じるまで一緒に数える（Codex P2 #980）
  const legacyUnsent = new Map<string, number>();
  const noteBackEdit = (tab: FieldTab, row: FieldRow) => {
    if (!tab.workId || (known.get(tab.workId)?.status ?? tab.status) !== 'back') return;
    const edits = backEdits.get(tab.workId) ?? new Map<string, FieldCursor | null>();
    let at: FieldCursor | null = null;
    try { const c = activeView(tab.workId).atCursor; at = { epoch: c.epoch, seq: c.seq }; } catch { /* 位置が取れなければ「入っていない」側で数える */ }
    // 新しく足した行は作った読取の id で数える（足してすぐ直しても 1 か所・位置は最後の直し）
    edits.set(row.readingId ?? createdFrom.get(slotOf(tab.workId, row.key))?.readingId ?? `new:${row.key}`, at);
    backEdits.set(tab.workId, edits);
    const open = extras.get(tab.workId)?.returned?.returnId;
    if (open) backReturn.set(tab.workId, open);
  };
  const forgetBackEdits = (workId: string, keepLegacy = false) => {
    backEdits.delete(workId); backReturn.delete(workId);
    if (!keepLegacy) legacyUnsent.delete(workId);
  };
  /** 伝票に入っていない直しの数。seen＝PC が取り込んでいた位置（無ければ全部）。edits の無い旧い覚え書きは数だけ */
  const unsentOf = (workId: string, seen: FieldCursor | null | undefined, kept: FieldTracked | undefined) => {
    const edits = backEdits.get(workId);
    const old = legacyUnsent.get(workId);
    if (!edits) return old ?? kept?.unsent ?? 0;
    if (!seen) return (old ?? 0) + edits.size;
    return (old ?? 0) + [...edits.values()].filter((c) => !c || c.epoch > seen.epoch || (c.epoch === seen.epoch && c.seq > seen.seq)).length;
  };
  const listeners = new Set<(e: FieldPortEvent) => void>();
  const onlines = new Set<(o: boolean) => void>();
  let online = true;

  // 書き込みは 1 本ずつ（規約側も 1 本ずつしか受けない。重ねると BUSY になるだけ）
  let chain: Promise<unknown> = Promise.resolve();
  /** 来場ごとの外場メモの送信の列（saveRemark） */
  const remarkLanes = new Map<string, Promise<unknown>>();
  let writing = 0;
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = chain.then(async () => {
      writing++;
      try { return await fn(); } finally {
        writing--;
        if (writing === 0 && pollAfterWrite) { pollAfterWrite = false; void port.pollNow(); }
      }
    });
    chain = run.catch(() => undefined);
    return run.catch((e: unknown) => { throw toFieldPortError(e); });
  }

  function controller(): FieldWorkController {
    const c = connection.getController();
    if (!c) throw new FieldPortError('FIELD_NOT_PAIRED', false);
    return c;
  }
  // ゴミ（外場ゴミ 案 1）は品目一覧に無い予約の品目。書くときの品目と名前はここで作る（一覧・品目の窓には出さない）
  const productOf = (id: string) => fieldWireProduct(id, catalogById);
  const productName = (id: string) => productOf(id)?.name ?? null;
  /** 内場が印刷した時点で外場がまだ「送信」していなかった来場の、外場で打っていた中身（履歴の「外場で入力中だった内容」・D 草稿 v5） */
  const typedWhenPrinted = (item: FieldLaunchHistoryItem): { productName: string; net: number }[] | null => {
    if (item.outcome !== 'printed' || item.fieldStatus === 'complete') return null;
    const out: { productName: string; net: number }[] = [];
    for (const line of item.lines) for (const r of line.readings) {
      const id = r.inputs.itemId;
      out.push({ productName: (id ? productName(id) : null) ?? '', net: r.recordedDecimal === null ? 0 : Number(r.recordedDecimal) });
    }
    return out.length > 0 ? out : null;
  };

  function remember(view: FieldSnapshot, keyHint?: string): FieldTab {
    const workId = view.workId;
    const prev = known.get(workId) ?? null;
    const extra = extras.get(workId);
    const base = tabFromSnapshot(view, productName, prev, FIELD_HOLDER_REF, extra?.byField?.busyLines ?? []);
    const m = mine.get(workId);
    const over = m ? overwrittenCells(m, base.rows) : [];
    // 札に足すのは他人の書き込みだけ: 内場が行を持ったまま外場が書くと、光る差分（base）に自分の書いた値の回声が入る。
    // 自分が最後に書いた値（mine・noteMine は remember の前に済んでいる）と今の値が同じ格は回声として外す（#1646 Codex P2）。
    // 被盖（over）は mine を後端の値へ替えた後なので、こちらは外さずにそのまま足す
    const echo = (k: string) => {
      const cut = k.lastIndexOf(':');
      const r = base.rows.find((x) => x.key === k.slice(0, cut));
      const cell = k.slice(cut + 1);
      const v = r?.readingId ? m?.get(`${r.readingId}:${cell}`) : undefined;
      if (v === undefined || !r) return false;
      const now = cell === 'product' ? r.productId ?? '' : cell === 'dust' ? r.dustRate : r[cell as 'gross' | 'tare' | 'deduction'];
      return v === (now ?? '');
    };
    const officeMarkedCells = stickOfficeMarks(officeMarks, workId, base.rows, [...base.officeChangedCells.filter((k) => !echo(k)), ...over]);
    // 内場が「外場へ戻す」した（開いた戻し）。外場部分は weighing に戻っている —— 送り直すか内場が取り消すまで 'back'
    const status = extra?.returned && base.status !== 'lock' ? 'back' : base.status;
    const tab: FieldTab = {
      ...base,
      status,
      key: keyHint ?? base.key,
      remark: remarks.get(workId) ?? extra?.remark?.text ?? '',
      remarkUnsent: remarks.has(workId) || undefined,
      // 送信した後の直し・足し・車番は自動で内場へ届く（2.0 11-09 ①）: 「もう一度送信」は内場が戻した（back）間だけ
      dirtySinceSend: status === 'back' && dirty.has(workId),
      sentAtMs: extra?.sentAtMs ?? null,
      pcOpened: extra?.pcOpened ?? false,
      customerLabel: extra?.customerLabel ?? null,
      fromOffice: extra?.origin === 'PC',
      byField: extra?.byField ?? null,
      officeMarkedCells,
      ...(over.length > 0 ? { officeChangedCells: [...new Set([...base.officeChangedCells, ...over])], officeOverwrote: { seq: ++overwroteSeq, cells: over } } : {}),
    };
    known.set(workId, tab);
    summaries.set(workId, view.kernel.result.summary);
    return tab;
  }

  /** 送信が通った＝後端は開いた戻しを RESENT で閉じた。次の読み直しを待たずに手元の戻しも閉じる */
  function sentOk(workId: string) {
    dirty.delete(workId);
    forgetBackEdits(workId);
    const t = jst(now());
    sentLog.set(workId, { date: t.slice(0, 10), at: t.slice(11, 16) });
    const e = extras.get(workId);
    if (e?.returned) extras.set(workId, { ...e, returned: null });
  }

  /** 今の作業の確かめ済みの姿（読取・送信のあと controller が読み直したもの） */
  function activeView(workId: string): FieldSnapshot {
    const s = controller().getSnapshot();
    if (s.workId !== workId || !s.view) throw new FieldPortError('FIELD_SNAPSHOT_FAILED', true);
    return s.view;
  }

  /**
   * 送信済みだった来場を直して外場部分が開き直った（品目を足した・内場が取る前の車番の直し）: 人に送信を押させず、
   * ここで送り直す（2.0 11-09 ①「和普通改格一样自动传到内场」）。送れなければ黙って「送信」の釦に戻す（直しは届いている）
   */
  async function keepSent(before: FieldTab): Promise<void> {
    if (before.status !== 'sent' || !before.workId) return;
    let view: FieldSnapshot;
    try { view = activeView(before.workId); } catch { return; }
    const locked = view.kernel.result.state.lifecycle === 'final' || view.fieldState.sourceStates.some((s) => s.coreGate === 'CORE_LOCKED');
    if (locked || view.fieldState.fieldPart.status === 'complete') return;
    try {
      await connection.sendToOffice();
      sentOk(before.workId);
    } catch { /* 送信の釦が出る（従来どおり人が押せる） */ }
  }

  async function ensureActive(workId: string | null): Promise<FieldWorkController> {
    if (!workId) throw new FieldPortError('FIELD_WORK_REQUIRED', false);
    const c = controller();
    const s = c.getSnapshot();
    if (s.workId === workId && s.status === 'ready' && s.view) return c;
    const summary = s.workId === workId && s.view ? s.view.kernel.result.summary : summaries.get(workId);
    if (!summary) throw new FieldPortError('FIELD_WORK_NOT_LISTED', true);
    await c.openWork(summary);
    const after = c.getSnapshot();
    if (after.workId !== workId || after.status !== 'ready' || !after.view) throw new FieldPortError(after.error || 'FIELD_WORK_OPEN_FAILED', true);
    return c;
  }

  /**
   * その他（品名未入力）の読取は品目の既定値を持たないので、皮重の欄が使えるかを規約は「品目一覧が読めているか」で見る。
   * 作業を替えると規約側の一覧は捨てられる —— 読めていなければ読み直す（読まないと皮重の入ったその他の行が FIELD_READING_UNAVAILABLE で書けない）
   */
  async function readyForOther(product: FieldWireCatalogItem): Promise<void> {
    if (product.productId !== OTHER_PRODUCT_ID) return;
    const cat = connection.getCatalogController();
    if (!cat || !['ready', 'partial'].includes(cat.getSnapshot().status)) await loadCatalog();
  }

  async function loadCatalog(): Promise<void> {
    const cat = connection.getCatalogController();
    if (!cat) throw new FieldPortError('FIELD_NOT_PAIRED', false);
    if (!['ready', 'partial'].includes(cat.getSnapshot().status)) await cat.loadFirst();
    for (let page = 0; !cat.getSnapshot().complete && page < 100; page++) await cat.loadMore();
    catalogById.clear();
    for (const item of cat.getSnapshot().items) catalogById.set(item.productId, item);
  }

  async function listWorks(): Promise<WorkSummary[]> {
    const list = connection.getWorkListController();
    if (!list) throw new FieldPortError('FIELD_NOT_PAIRED', false);
    await list.loadFirst();
    for (let page = 0; !list.getSnapshot().complete && page < 100; page++) await list.loadMore();
    return [...list.getSnapshot().items];
  }

  async function readView(summary: WorkSummary): Promise<FieldSnapshot> {
    const { workId } = summary;
    const last = lastViews.get(workId);
    const fresh = last && reusable(last.view, summary, now() - last.at) ? last.view
      : await session.getWorkClient().readSnapshotV2({ workId, minCursor: null });
    if (fresh !== last?.view) lastViews.set(workId, { view: fresh, at: now() });
    const held = controller().getSnapshot();
    // 今の作業は controller の姿が新しければそちら（自分の書き込みの直後）
    if (held.workId === workId && held.view && held.view.atCursor.seq > fresh.atCursor.seq) return held.view;
    return fresh;
  }

  // 前の画面が見ていた来場（#960 Codex P1）。作り直した直後の一覧と比べて、その間に消えた来場も拾う
  const remembered = deps.memory?.load(now()) ?? { tracked: [], notices: [] };
  const restored = new Map<string, FieldTracked>(remembered.tracked.map((t) => [t.workId, t]));
  let notices: FieldForcedNotice[] = remembered.notices;
  for (const t of remembered.tracked) {
    // 前の画面が戻されている間に直した所（位置つき）。同じ戻しが開いたままなら引き継ぐ（違う戻しなら下の「新しい戻し」で消える）
    if (t.edits && t.returnId) { backEdits.set(t.workId, new Map(Object.entries(t.edits))); backReturn.set(t.workId, t.returnId); }
    // 位置の無い直しの数（旧い覚え書き＝edits が無い・形が壊れて捨てた分）。位置で比べられないので全部「入っていない」側
    const placed = t.edits && t.returnId ? Object.keys(t.edits).length : 0;
    if (t.unsent > placed) legacyUnsent.set(t.workId, t.unsent - placed);
  }
  let lastIds: string[] = [...restored.keys()];
  // 消えた来場の付帯事実が読めなかった回数。読めない回は「印刷済みか・強制印刷か」を決めずに次の回へ持ち越す
  const goneMiss = new Map<string, number>();
  const firstSeen = new Map<string, number>(); // 来場を初めて見た時刻（覚えておく期限の起点）
  let savedMemory = JSON.stringify(remembered);
  const saveMemory = () => {
    if (!deps.memory) return;
    const tracked = lastIds.flatMap((id): FieldTracked[] => {
      const tab = known.get(id);
      const kept = restored.get(id);
      const vehicleNo = tab?.vehicleNo ?? kept?.vehicleNo;
      if (vehicleNo === undefined) return [];
      const edits = backEdits.get(id);
      const returnId = backReturn.get(id);
      return [{
        workId: id, vehicleNo, unsent: edits ? (legacyUnsent.get(id) ?? 0) + edits.size : legacyUnsent.get(id) ?? kept?.unsent ?? 0, at: kept?.at ?? firstSeen.get(id) ?? now(),
        ...(edits && returnId ? { returnId, edits: Object.fromEntries(edits) } : {}),
      }];
    });
    const state = { tracked, notices };
    const text = JSON.stringify(state);
    if (text === savedMemory) return;
    savedMemory = text;
    deps.memory.save(state);
  };
  type Printed = { workId: string; vehicleNo: string; forced?: boolean; unsent?: number; printedAt?: number; slipNo?: number | null };
  type Deleted = { workId: string; vehicleNo: string; office?: true };
  async function readTabs(): Promise<{ tabs: FieldTab[]; printed: Printed[]; returned: string[]; deleted: Deleted[] }> {
    if (catalogById.size === 0) await loadCatalog().catch(() => undefined); // 品名が無くても行は出す（品名は空）
    const works = await listWorks();
    const views = await Promise.all(works.map((w) => readView(w)));
    const ids = new Set(works.map((w) => w.workId));
    const goneIds = lastIds.filter((id) => !ids.has(id));
    // 付帯事実は読めなくても一覧は出す（前に読めたものを使う）。消えた作業の分も一緒に（印刷済みか）
    const fresh = deps.launch ? await deps.launch.extras([...ids, ...goneIds]).catch(() => null) : null;
    for (const e of fresh ?? []) extras.set(e.workId, e);
    const tabs = views.map((v) => remember(v));
    const returned: string[] = [];
    for (const t of tabs) {
      const open = t.workId ? extras.get(t.workId)?.returned : null;
      if (!t.workId || !open || t.status !== 'back') { if (t.workId && !open) announced.delete(t.workId); continue; }
      if (announced.get(t.workId) !== open.returnId) {
        announced.set(t.workId, open.returnId);
        returned.push(t.workId);
        // 新しい戻し: 前の戻しで直した分は数えない（画面の作り直しで同じ戻しなら残す）
        if (backReturn.get(t.workId) !== open.returnId) {
          const knewReturn = backReturn.has(t.workId) || !!restored.get(t.workId)?.returnId;
          forgetBackEdits(t.workId, !knewReturn);
          // 前の戻しを知っていた＝確かに別の戻し: 0 から数える（覚え書きの数も使わない）。何も知らない旧い覚え書きなら、その数を使う
          if (knewReturn) { backEdits.set(t.workId, new Map()); backReturn.set(t.workId, open.returnId); }
        }
      }
    }
    const printed: Printed[] = [];
    const deleted: Deleted[] = [];
    const carried: string[] = [];
    for (const id of ids) if (!firstSeen.has(id)) firstSeen.set(id, restored.get(id)?.at ?? now());
    for (const gone of goneIds) {
      // 一覧から消えた＝lifecycle final（内場が印刷して採用・または PC／管理者が終わらせた）
      const last = known.get(gone);
      const kept = restored.get(gone);
      const extra = fresh?.find((e) => e.workId === gone);
      if (deps.launch && fresh === null && (goneMiss.get(gone) ?? 0) < GONE_EXTRAS_RETRIES) {
        // 付帯事実の口がこの回だけ落ちた: 普通の「印刷済み」と決めつけると強制印刷の知らせが消える（#960 Codex P1）。
        // 何も言わずに次の回で読み直す（読めないままなら数回で従来の推し量りへ）
        goneMiss.set(gone, (goneMiss.get(gone) ?? 0) + 1);
        carried.push(gone);
        continue;
      }
      goneMiss.delete(gone);
      let final = last?.status === 'lock';
      if (extra) final = extra.printed !== null; // 印刷の記録がある時だけ「印刷済み」（管理者の終了・削除は黙って消す）
      else if (!last) final = false; // 前の画面から引き継いだだけの来場は、事実が読めなければ黙って捨てる（別の班次の来場かもしれない）
      else {
        // 付帯事実が読めない（launch が無い・失敗）: final になったか（読めなければ最後に lock だったか）で推し量る
        try { final = (await session.getWorkClient().readSnapshotV2({ workId: gone, minCursor: null })).kernel.result.state.lifecycle === 'final'; }
        catch { /* 読めなければ最後の姿で */ }
      }
      // 戻してあるまま内場が強制印刷した（後端が戻しを PRINTED で閉じた）。戻された後に直した分は伝票に入っていない
      const forced = !!extra?.printed && extra.lastReturn?.endedKind === 'PRINTED';
      const vehicleNo = last?.vehicleNo ?? kept?.vehicleNo;
      if (final && vehicleNo !== undefined) {
        if (forced) {
          const notice = { workId: gone, vehicleNo, unsent: unsentOf(gone, extra!.lastReturn!.printedSeen, kept), printedAt: extra!.printed!.forcedAtMs ?? extra!.printed!.printedAtMs, slipNo: extra!.printed!.slipNo ?? null }; // 紙・PC の帯と同じ「刷った時刻」。旧い後端は届いた時刻。番号は小札「№N 印刷済み」へ
          printed.push({ ...notice, forced: true });
          notices = [...notices.filter((n) => n.workId !== gone), { ...notice, at: now() }]; // 「わかった」まで覚える
        } else printed.push({ workId: gone, vehicleNo, slipNo: extra?.printed?.slipNo ?? null });
      } else if (extra?.deleted?.kind === 'ADMIN' && vehicleNo !== undefined) {
        // 内場の管理者が消した（D 草稿 v5）。外場自身の削除は押した画面がもう消しているので黙る
        deleted.push({ workId: gone, vehicleNo });
      } else if (extra?.deleted?.kind === 'OFFICE' && vehicleNo !== undefined) {
        // 戻した札を内場が「この来場を終わらせる」で閉じた（大王 10-24 問答卡「关时问一句」②）
        deleted.push({ workId: gone, vehicleNo, office: true });
      }
      restored.delete(gone);
      firstSeen.delete(gone);
      forgetBackEdits(gone);
      extras.delete(gone);
      announced.delete(gone);
      known.delete(gone);
      officeMarks.delete(gone);
      summaries.delete(gone);
      lastViews.delete(gone);
    }
    lastIds = [...works.map((w) => w.workId), ...carried];
    saveMemory();
    releaseEnded(ids);
    return { tabs, printed, returned, deleted };
  }

  /**
   * 書いた来場は controller が持ち続け、画面が見えている間 1 秒ごとに読み直す（fieldWorkPolling）。一覧から消えた（定稿・削除）来場を
   * 持ったままだと、もう何も変わらないのに毎秒読み続ける（本番 11-10 nginx：定稿の後も business-snapshot-v2 が毎分 56 回・11-06〜08 は 2 台で毎分 117 回）。
   * 一覧から消えたのを見た回に手放す。書きかけ等で手放せなければ、消えたままの間は次の回にもう一度試す。
   * 前の回に後端の一覧へ載っていた来場だけを数える（lastIds は作った直後に作った側が足すので使わない：作る前に読み始めた一覧が後から返ると、
   * 作ったばかりの来場が「消えた」に見える）
   */
  let listedBefore = new Set<string>();
  let unreleased: string | null = null;
  function releaseEnded(ids: Set<string>) {
    const was = listedBefore;
    listedBefore = ids;
    const c = connection.getController();
    const held = c?.getSnapshot().workId ?? null;
    if (!c || !held || ids.has(held)) { unreleased = null; return; }
    if (!was.has(held) && unreleased !== held) return;
    try { c.newWork(); unreleased = null; } catch { unreleased = held; }
  }

  function setOnline(value: boolean) {
    if (value === online) return;
    online = value;
    for (const f of [...onlines]) f(value);
  }

  /**
   * 結果の分からない読取の書き込みを片付ける。まず同じ要求の結果を問い合わせ、後端が「分からない」と答えたら
   * （＝受け取っていない可能性がある）同じ要求（同じ requestId・同じ中身）を送り直す。後端は受け取っていれば
   * 記録した結果を返し、受け取っていなければ 1 回だけ処理するので二重に計上しない（2.2 DT3 10-25 問題 A）
   */
  // 同じ失敗（後端は「結果なし」と答えるのに送り直しても記録されない）を何度送り直すか。読み直しのたびに送ると 1 分 41 回（本番 11-07）。
  // 尽きたら読取を手放す: 行は画面に「未保存」で残り、送信で書き直す。網の返事が無い間は数えない
  const MAX_ANSWERED_REPLAYS = 3;
  const answeredReplays = new WeakMap<FieldReadingController, number>();
  async function settleReading(r: FieldReadingController): Promise<void> {
    const asked = r.getSnapshot().unknownQueries ?? 0;
    await r.queryPending().catch(() => undefined);
    const answered = (r.getSnapshot().unknownQueries ?? 0) > asked;
    if (connection.canReplayReading(r)) await connection.replayReading(r).catch(() => undefined);
    if (!answered || r.getSnapshot().status !== 'unknown') return;
    const tries = (answeredReplays.get(r) ?? 0) + 1;
    answeredReplays.set(r, tries);
    if (tries >= MAX_ANSWERED_REPLAYS) { await r.queryPending().catch(() => undefined); connection.releaseUnsettledReadings(r); }
  }
  /** 人が行や来場を消す前に: 結果の分からない読取を一度確かめ、残るものを手放す（失敗した書き込みで削除を止めない・裁定 116） */
  async function releaseReadingsForDelete(): Promise<void> {
    const settle = async (r: FieldReadingController) => {
      if (r.getSnapshot().status !== 'unknown') return;
      await settleReading(r);
      // 送り直しの後でもう一度聞く。「結果なし」と答えたものだけが手放せる（網の返事が無ければ残る）
      if (r.getSnapshot().status === 'unknown') await r.queryPending().catch(() => undefined);
    };
    for (const d of connection.getReadingDrafts()) await settle(d.controller);
    const current = connection.getReadingController();
    if (current) await settle(current);
    connection.releaseUnsettledReadings();
  }

  async function saveNewRow(tab: FieldTab, row: FieldRow): Promise<void> {
    const product = row.productId !== null ? productOf(row.productId) : undefined;
    if (!product) throw new FieldPortError('FIELD_PRODUCT_UNKNOWN', false);
    await readyForOther(product);
    // 前の読取が記録されていれば残したまま次を始める（startReading は前を捨てるので、あとで直せるよう startAdditionalReading）
    const current = connection.getReadingController();
    if (!current) throw new FieldPortError('FIELD_READING_UNAVAILABLE', true);
    const slot = tab.workId ? slotOf(tab.workId, row.key) : null;
    // この行のために作った読取の書き込みが切れて分からないまま（つながってすぐの書き直し・送信）: 先に片付ける（問題 B）
    if (stuckSlot !== null && stuckSlot === slot && current.getSnapshot().lineId !== null && current.getSnapshot().status === 'unknown') await settleReading(current);
    const cs = current.getSnapshot();
    // 後端に読取を作った直後の読み直しで止まった読取（8606 2026-10-25：これが残ると以後の行も新しい来場も一件も送れない）。
    // どの行の「もう一度」でも読み直して片付ける（品目を替えた・別の行を書いた でも BUSY で錠さない・A #1101 ③）
    const snapshotFailed = cs.status === 'blocked' && cs.error === 'FIELD_READING_SNAPSHOT_FAILED';
    // この行の「もう一度」で、この行のために作って記録まで行かなかった読取（切れて書き込みが届かず、つながってから
    // 同じ要求を送り直して片付いた・2.2 DT3 10-25 問題 B）も続きから書く。別の行は従来どおり BUSY（#923）。
    // 片付かなかった（unknown のまま）なら触らない（BUSY で次の試しを待つ）
    const unfinished = stuckSlot !== null && stuckSlot === slot && cs.status !== 'recorded' && cs.status !== 'unknown' && cs.canEdit;
    if (cs.lineId !== null && (snapshotFailed || unfinished)) {
      if (snapshotFailed) await current.refresh();
      const back = current.getSnapshot();
      const owner = stuckSlot ?? slot;
      // 記録まで後端に入っていた（止まったのは記録の後の読み直し）: 作った行の読取に結ぶ（作り直すと二重に計上される）。
      // その行の「もう一度」なら違う値を修正で直す。別の行なら、片付いたので下で新しく作る
      if (back.status === 'recorded' && back.readingId && back.lineId) {
        const made = { readingId: back.readingId, lineId: back.lineId };
        if (owner) createdFrom.set(owner, made);
        stuckSlot = null;
        if (owner === slot) {
          await correctRow(tab, { ...row, ...made });
          if (tab.workId) dirty.add(tab.workId);
          return;
        }
      } else {
        // 記録されていない読取は、この行の値（品目も）で続きから書く。元の行が別なら、元の行は画面に残り（赤）、送信で新しく作り直す
        stuckSlot = slot;
        if (back.draft.itemId !== product.productId) await current.selectProduct(product);
        await applyInputs(current, row, product);
        if (!current.getSnapshot().canRecord) throw new FieldPortError(current.getSnapshot().error || 'FIELD_READING_NOT_RECORDABLE', false);
        await current.completeReading();
        stuckSlot = null;
        const resumed = current.getSnapshot();
        if (slot && resumed.readingId && resumed.lineId) createdFrom.set(slot, { readingId: resumed.readingId, lineId: resumed.lineId });
        if (tab.workId) dirty.add(tab.workId);
        return;
      }
    }
    const ready = current.getSnapshot(); // 上で片付けたなら記録済みの姿
    if (ready.lineId !== null && ready.status !== 'recorded') throw new FieldPortError('FIELD_READING_BUSY', true);
    // 後端に読取を作る前に確かめる。作ってから落とすと記録されない読取が残り、直しても FIELD_READING_BUSY で止まる
    // （規約は品目一覧のどれかが defaultDustRateRaw を持つときだけ風袋・雑質率の欄を作る —— fieldWorkConnection の initialInputs）
    const full = [...catalogById.values()].some((p) => Object.prototype.hasOwnProperty.call(p, 'defaultDustRateRaw'));
    if (!full && measuresMore(row, product)) throw new FieldPortError('FIELD_MEASUREMENT_UNSUPPORTED', false);
    stuckSlot = slot; // 読取を作ってから記録して読み直すまでの間に止まったら、この行の読取（上の片付けが結ぶ先）
    stuckBefore = ready.readingId;
    await connection.startAdditionalReading(product, current);
    const reading = connection.getReadingController();
    if (!reading) throw new FieldPortError('FIELD_READING_UNAVAILABLE', true);
    await applyInputs(reading, row, product);
    if (!reading.getSnapshot().canRecord) throw new FieldPortError(reading.getSnapshot().error || 'FIELD_READING_NOT_RECORDABLE', false);
    await reading.completeReading();
    stuckSlot = null;
    const made = reading.getSnapshot();
    if (slot && made.readingId && made.lineId) createdFrom.set(slot, { readingId: made.readingId, lineId: made.lineId });
    if (tab.workId) dirty.add(tab.workId);
  }

  /**
   * 画面を作り直す前（切れて・再読み込み）にこの行で試した読取が、後端に記録まで入っていれば、その読取（A 10-25 ①）。
   * 作り直した画面は止まった読取を持っていないので、新しく作ると同じ重量が 2 行になる。この端末に止まった読取が残っていれば
   * そちらの片付け（saveNewRow）に任せる。後端が記録していなければ無い（＝新しく作ってよい）
   */
  function recordedAttempt(workId: string, row: FieldRow): { readingId: string; lineId: string } | undefined {
    if (!row.attempt) return undefined;
    const s = connection.getReadingController()?.getSnapshot();
    if (s && s.lineId !== null && s.status === 'blocked' && s.error === 'FIELD_READING_SNAPSHOT_FAILED') return undefined;
    const src = activeView(workId).readingSources.find((r) => r.readingId === row.attempt && r.sourceStatus === 'AUTHORITATIVE' && r.recordedSource);
    return src ? { readingId: src.readingId, lineId: src.lineId } : undefined;
  }

  /** 風袋か（kg の品目の）雑質率が 0 でない —— 規約が欄を持たないと黙って落ちて重量が変わる */
  function measuresMore(row: FieldRow, product: FieldWireCatalogItem): boolean {
    return Number(blankZero(row.tare)) !== 0 || (Number(blankZero(row.dustRate)) !== 0 && product.unitCode === 'kg');
  }

  /** 画面の行と違う欄だけ送る（同じ値を送り直すと要らない版が進む） */
  async function applyInputs(reading: FieldReadingController, row: FieldRow, product: FieldWireCatalogItem): Promise<void> {
    const kg = product.unitCode === 'kg';
    const plan: [FieldReadingInput, string][] = [['weight', row.gross.trim()], ['deductionWeight', blankZero(row.deduction)]];
    const full = Object.prototype.hasOwnProperty.call(reading.getSnapshot().draft, 'tareWeight');
    if (full && kg) plan.push(['tareWeight', blankZero(row.tare)], ['dustRate', blankZero(row.dustRate)]);
    else if (measuresMore(row, product)) {
      // 品目マスタが風袋・雑質率を扱えない（defaultDustRateRaw が来ていない）。黙って落とすと重量が変わる
      throw new FieldPortError('FIELD_MEASUREMENT_UNSUPPORTED', false);
    }
    for (const [field, value] of plan) {
      const draft = reading.getSnapshot().draft as Record<string, string | undefined>;
      if (field === 'weight' ? draft.weight === value : sameNumber(value, draft[field])) continue;
      await reading.setInput(field, value);
    }
  }

  async function correctRow(tab: FieldTab, row: FieldRow): Promise<void> {
    const find = () => connection.getReadingDrafts().find((d) => d.state.readingId === row.readingId && d.state.lineId === row.lineId);
    // この頁で書いていない読取（タブを移る前・別の端末が書いた読取）は、姿から修正できる行として取り込む（大王 10-18 上線前の 4 件 ①）。
    // GAP: 日誌を持つ端末（durable）では取り込めない（修正の復旧記録が作れない）—— 今の外場はメモリの端末
    // 手元に行があっても通す: 内場（PC）が書き戻した後の古い行は、規約側が読み直して取り込み直す（本地三方全測 10-19 #9）
    let entry = find();
    if (row.lineId && row.readingId) {
      await connection.adoptReading(row.lineId, row.readingId).catch(() => undefined);
      entry = find();
    }
    if (!entry || !connection.canCorrect(entry.controller)) throw new FieldPortError('FIELD_ROW_NOT_CORRECTABLE', false);
    // 取り込み直した最新へ、外場が画面で直した格だけ重ねる（画面がまだ内場の直しを映していなくても、その格を古い値へ戻さない）
    if (tab.workId) {
      const latest = tabFromSnapshot(activeView(tab.workId), productName, null, FIELD_HOLDER_REF).rows.find((r) => r.readingId === row.readingId);
      row = overlayOwnRowCells(row, tab.rows.find((r) => r.readingId === row.readingId), latest);
    }
    const product = row.productId !== null ? productOf(row.productId) : undefined;
    if (!product) throw new FieldPortError('FIELD_PRODUCT_UNKNOWN', false);
    await readyForOther(product);
    const target = entry.controller;
    await connection.beginCorrection(target, connection.getReadingController());
    try {
      if (target.getSnapshot().draft.itemId !== product.productId) await target.selectProduct(product);
      await applyInputs(target, row, product);
      if (!target.getSnapshot().canRecord) { await target.cancelCorrection(); return; } // 何も変わっていない
      await target.submitCorrection();
    } catch (e) {
      if (target.getSnapshot().correcting && !target.hasPending()) await target.cancelCorrection().catch(() => undefined);
      throw e;
    }
    if (tab.workId) dirty.add(tab.workId);
  }

  // 送った削除のうち結果をまだ片付けていないもの。来場が一覧から消えて確認框を開き直せなくても、読み直しの度に確かめる
  const discarding = new Map<string, FieldDiscardController>();
  async function settleDiscards() {
    for (const [workId, d] of [...discarding]) {
      if (d.hasPending()) await d.queryPending().catch(() => undefined);
      if (!d.hasPending()) discarding.delete(workId);
    }
  }

  /** 結果の分からない書き込み（作成・読取・送信・削除）が残っているか */
  function hasUnknown(): boolean {
    try {
      if ([...discarding.values()].some((d) => d.hasPending())) return true;
      if (controller().getSnapshot().status === 'create-unknown') return true;
      if (connection.getReadingDrafts().some((d) => d.state.status === 'unknown')) return true;
      return [connection.getReadingController(), connection.getSubmitController(), connection.getRemovalController()]
        .some((c) => c?.getSnapshot().status === 'unknown');
    } catch {
      return false;
    }
  }

  const port: RealFieldPort = {
    async catalog(): Promise<FieldCatalogItem[]> {
      try { await loadCatalog(); } catch (e) { throw toFieldPortError(e, 'FIELD_CATALOG_FAILED'); }
      // GAP: 開単画面の行・合計・履歴は kg 前提（単位を持たない）。kg 以外（本・個・台…）を出すと件数を kg として打たせ、
      //      合計にも混ざる。単位を行まで通すまでは kg の品目だけを出す（旧 field-frontend は単位つきで扱える）
      return [...catalogById.values()].filter((p) => p.unitCode === 'kg').map((p) => ({
        id: p.productId,
        name: p.name,
        nameEn: p.nameEn ?? null,
        nameVi: p.nameVi ?? null,
        nameZh: p.nameZh ?? null,
        category: p.category,
        unit: p.unitCode,
        defaultDustRate: p.defaultDustRateRaw ?? null,
        defaultDeduction: p.defaultWeightDeductionRaw,
      }));
    },

    async openTabs() {
      try { return (await readTabs()).tabs; } catch (e) { throw toFieldPortError(e, 'FIELD_LIST_FAILED'); }
    },

    createWork(vehicleNo) {
      return serial(async () => {
        const c = controller();
        if (c.getSnapshot().workId) c.newWork();
        c.setPlate(vehicleNo);
        await c.create();
        const s = c.getSnapshot();
        if (s.status === 'error') throw new FieldPortError(s.error || 'FIELD_CREATE_REJECTED', false);
        if (s.status === 'create-unknown') throw new FieldPortError('FIELD_CREATE_UNKNOWN', true);
        if (!s.view || !s.workId) throw new FieldPortError('FIELD_SNAPSHOT_FAILED', true);
        lastIds = [...lastIds.filter((id) => id !== s.workId), s.workId];
        return remember(s.view);
      });
    },

    amendPlate(tab, plate: FieldPlateValue, vehicleNo = tab.vehicleNo) {
      return serial(async () => {
        const c = await ensureActive(tab.workId);
        const same = tab.vehicleNo === vehicleNo && tab.plate.region === plate.region && tab.plate.plateClass === plate.plateClass && tab.plate.kana === plate.kana;
        if (!same) {
          // 内場が手で直した車番を外場が黙って上書きしない（2.0 11-09 ①）: 画面が見ていた車番と最新が違えば送らない
          await c.refresh();
          if (plateChanged(tab, activeView(tab.workId!))) {
            remember(activeView(tab.workId!), tab.key);
            throw new FieldPortError('FIELD_PLATE_CHANGED_ELSEWHERE', false);
          }
          await connection.amendPlate({ number: vehicleNo, region: plate.region || null, class: plate.plateClass || null, kana: plate.kana || null });
          await keepSent(tab);
        }
        return remember(activeView(tab.workId!), tab.key);
      });
    },

    saveRow(tab, row) {
      return serial(async () => {
        if (catalogById.size === 0) await loadCatalog();
        await ensureActive(tab.workId);
        const made = row.readingId === null && tab.workId ? createdFrom.get(slotOf(tab.workId, row.key)) ?? recordedAttempt(tab.workId, row) : undefined;
        const target = made ? { ...row, ...made } : row;
        const before = target.readingId ? known.get(tab.workId!)?.rows.find((r) => r.readingId === target.readingId) ?? null : null;
        if (target.readingId === null) await saveNewRow(tab, target);
        else {
          try { await correctRow(tab, target); }   // 内場が直した別の格は correctRow の中で最新のまま残す（overlayOwnRowCells）
          catch (e) {
            // 続けてぶつかって止めた: ぶつかった相手は今書いた人。画面が持っている作者（前に読めた付帯事実）は古いので、読み直して誰かを付ける（#1494 Codex）
            if ((e as { code?: string } | null)?.code !== 'FIELD_READING_COEDIT_STOPPED' || !tab.workId) throw e;
            const fresh = deps.launch ? await deps.launch.extras([tab.workId]).catch(() => null) : null;
            for (const x of fresh ?? []) extras.set(x.workId, x);
            // 口の外へ出るときに FieldPortError へ包み直される（toFieldPortError）ので、ここで包んでから付ける —— 素の Error に付けると落ちる
            throw Object.assign(toFieldPortError(e), { by: writtenBy({ byField: extras.get(tab.workId)?.byField ?? null }, target.readingId) });
          }
        }
        noteBackEdit(tab, target);
        await keepSent(tab);
        const view = activeView(tab.workId!);
        noteMine(tab.workId!, before, target, tabFromSnapshot(view, productName, null, FIELD_HOLDER_REF));
        return remember(view, tab.key);
      });
    },

    attemptOf(tab, row) {
      if (!tab.workId) return null;
      const slot = slotOf(tab.workId, row.key);
      const made = createdFrom.get(slot);
      if (made) return made.readingId;
      if (stuckSlot !== slot) return null;
      // 新しい読取を作る前に断られた（UNAVAILABLE・BUSY）なら、端末の読取は前の行の物。それをこの行の試しと覚えると、
      // 画面はその行を隠し、作り直した画面はこの行の値で前の行を直してしまう（A #1107 後続）
      const id = connection.getReadingController()?.getSnapshot().readingId ?? null;
      if (!id || id === stuckBefore) return null;
      return id;
    },

    removeRow(tab, row) {
      return serial(async () => {
        if (!row.readingId || !row.lineId) throw new FieldPortError('FIELD_ROW_NOT_SAVED', false);
        await releaseReadingsForDelete();
        await ensureActive(tab.workId);
        await connection.removeReading(row.lineId, row.readingId);
        dirty.add(tab.workId!);
        noteBackEdit(tab, row);
        await keepSent(tab);
        return remember(activeView(tab.workId!), tab.key);
      });
    },

    async saveRemark(tab, remark) {
      // 外場メモ（内場は見るだけ・伝票に刷らない）。届くまではこの端末の値を出す（読み直しで消さない）
      if (tab.workId) remarks.set(tab.workId, remark);
      const next = { ...tab, remark };
      if (tab.workId) known.set(tab.workId, next);
      if (!deps.launch || !tab.workId) return next; // launch が無ければ端末のメモリだけ（前の GAP のまま）
      const workId = tab.workId;
      const launch = deps.launch;
      // 同じ来場のメモは 1 本ずつ・打った順に送る（遅い網で A→B の順が逆に着き、古い A が後勝ちで残るのを防ぐ・#949 査読）。
      // 重量の書き込みの列（serial）とは別の列 —— メモの保存で計量を待たせない。
      // 順番が来たときにもっと新しいメモが待っていれば、古い方は送らない（新しい方が送る）
      const run = (remarkLanes.get(workId) ?? Promise.resolve()).then(async () => {
        if (remarks.has(workId) && remarks.get(workId) !== remark) return;
        const saved = await launch.remark(workId, remark);
        extras.set(workId, saved);
        if (remarks.get(workId) === remark) remarks.delete(workId); // 待つ間にまた打っていれば、そちらを残す
      });
      remarkLanes.set(workId, run.catch(() => undefined));
      try {
        await run;
      } catch (e) {
        throw toFieldPortError(e, 'FIELD_REMARK_FAILED');
      }
      const after = { ...(known.get(workId) ?? next), remark: remarks.get(workId) ?? extras.get(workId)?.remark?.text ?? remark, remarkUnsent: remarks.has(workId) || undefined };
      known.set(workId, after);
      return after;
    },

    send(tab) {
      return serial(async () => {
        await ensureActive(tab.workId);
        await connection.sendToOffice();
        sentOk(tab.workId!);
        return remember(activeView(tab.workId!), tab.key);
      });
    },

    discard(tab) {
      return serial(async () => {
        // 未送信の来場を外場で削除（discardWork・大王 10-22 草稿 A）。メモリの端末はメモリの控えで同じ制御器を使う
        if (!tab.workId) throw new FieldPortError('FIELD_DISCARD_UNAVAILABLE', false);
        await releaseReadingsForDelete();
        const summary = summaries.get(tab.workId);
        const d = summary ? connection.getDiscardController(summary) : null;
        if (!d) throw new FieldPortError('FIELD_DISCARD_UNAVAILABLE', false);
        const fail = (e: unknown): never => {
          const code = (e as { code?: unknown } | null)?.code;
          throw new FieldPortError(typeof code === 'string' ? code : 'FIELD_DISCARD_UNAVAILABLE', code === 'FIELD_DISCARD_UNKNOWN');
        };
        discarding.set(tab.workId, d);
        // 前回の結果が片付いていない削除（返事が届かない・通った後の読み直しに失敗）は、同じ要求の結果を問い合わせるだけ（もう一度送らない）
        if (d.hasPending() || d.getSnapshot().status === 'unknown') {
          if (await d.queryPending().catch(fail)) return;
          throw new FieldPortError('FIELD_DISCARD_UNKNOWN', true);
        }
        await d.refreshEligibility(summary);
        if (!(await d.discard().catch(fail))) throw new FieldPortError('FIELD_DISCARD_UNKNOWN', true);
      });
    },

    recheck() {
      return serial(async () => {
        // 前回の結果が分からない書き込みは、まず同じ要求の結果を問い合わせ、後端が「分からない」と答えたら同じ要求を送り直す
        // （settleReading と同じ。来場を作る要求も同じ規約・二重に計上しない・2.2 DT3 10-25 問題 A）
        const c = controller();
        if (c.getSnapshot().status === 'create-unknown') {
          await c.queryCreate().catch(() => undefined);
          if (connection.canReplayCreate()) await connection.replayCreate().catch(() => undefined);
          const s = c.getSnapshot();
          if (s.workId && s.view) { lastIds = [...lastIds.filter((id) => id !== s.workId), s.workId]; remember(s.view); }
        }
        for (const d of connection.getReadingDrafts()) {
          if (d.state.status === 'unknown') await settleReading(d.controller);
        }
        const reading = connection.getReadingController();
        if (reading?.getSnapshot().status === 'unknown') await settleReading(reading);
        const submit = connection.getSubmitController();
        if (submit?.getSnapshot().status === 'unknown') {
          await submit.queryPending().catch(() => undefined);
          const sw = c.getSnapshot().workId;
          if (submit.getSnapshot().status === 'sent' && sw) sentOk(sw);
        }
        const removal = connection.getRemovalController();
        if (removal?.getSnapshot().status === 'unknown') await removal.queryPending().catch(() => undefined);
        await settleDiscards();
        try {
          const { tabs } = await readTabs();
          setOnline(true);
          return tabs;
        } catch (e) {
          setOnline(false);
          throw e;
        }
      });
    },

    async history(dateJst) {
      if (deps.launch) {
        // その日の来場を全部（印刷済み・削除済み・管理者終了も）。後端が call_date と運用区分で絞る
        let reply;
        try { reply = await deps.launch.history(dateJst); } catch (e) { throw toFieldPortError(e, 'FIELD_HISTORY_FAILED'); }
        return reply.items
          .map((item) => {
            const totals = historyTotals(item);
            return {
              entry: {
                workId: item.workId,
                // 履歴の時刻＝その来場が最後にどうなったか（消した・印刷した・送った・作った）
                sentAt: jst(item.deleted?.atMs ?? item.printed?.forcedAtMs ?? item.printed?.printedAtMs ?? item.sentAtMs ?? item.createdAtMs).slice(11, 16),
                vehicleNo: item.plate?.number ?? '',
                plate: { region: item.plate?.region ?? '', plateClass: item.plate?.class ?? '', kana: item.plate?.kana ?? '' },
                itemCount: totals.count,
                netTotal: totals.net,
                outcome: item.outcome,
                closedSlipNo: item.closedSlipNo ?? null,
                dateJst: item.callDate ?? dateJst,
                slipNo: item.printed?.slipNo ?? null,
                voided: !!item.printed?.voided,
                deletedBy: item.deleted?.by ?? null,
                typed: typedWhenPrinted(item),
              } satisfies FieldHistoryEntry,
              at: item.sentAtMs ?? item.createdAtMs,
            };
          })
          .sort((a, b) => b.at - a.at)
          .map((x) => x.entry);
      }
      // GAP（launch が無いとき）: 日付ごとの送信履歴の口は後端に無い。今日は「この端末が送った記録」と「一覧で送信済みの作業」から作る。
      //      印刷済み（final）は一覧から消えるので出ない。過去の日は空。
      if (dateJst !== jst(now()).slice(0, 10)) return [];
      const out: FieldHistoryEntry[] = [];
      for (const [workId, tab] of known) {
        const log = sentLog.get(workId);
        if (tab.status !== 'sent' && !(log && log.date === dateJst)) continue;
        const totals = tabTotals(tab);
        out.push({ workId, sentAt: log?.date === dateJst ? log.at : '', vehicleNo: tab.vehicleNo, plate: tab.plate, itemCount: totals.count, netTotal: totals.net });
      }
      return out.sort((a, b) => b.sentAt.localeCompare(a.sentAt));
    },

    ...(deps.scale ? { scale: deps.scale } : {}),
    ...(deps.plateCandidates ? { plateCandidates: deps.plateCandidates } : {}),
    ...(deps.usualProducts ? { usualProducts: deps.usualProducts } : {}),
    ...(deps.launch ? { presence: (workId: string, lineId: string, action: 'enter' | 'renew' | 'leave') => { void deps.launch!.presence(workId, lineId, action).catch(() => undefined); } } : {}),
    ...(deps.productCategories ? { productCategories: deps.productCategories } : {}),
    ...(deps.commonRemarks ? { commonRemarks: deps.commonRemarks } : {}),

    ackOfficeChanged(workId, readingId, cells) {
      const t = known.get(workId);
      if (!t) return null;
      const left = ackOfficeMarks(officeMarks, workId, t.rows, readingId, cells);
      known.set(workId, { ...t, officeMarkedCells: left });
      return left;
    },

    ackForced(workId) {
      if (!notices.some((n) => n.workId === workId)) return;
      notices = notices.filter((n) => n.workId !== workId);
      saveMemory();
    },

    subscribe(listener, onOnline) {
      listeners.add(listener);
      onlines.add(onOnline);
      onOnline(online);
      // 「わかった」をまだ押していない強制印刷の知らせ（前の画面で出したものも）をこの画面へもう一度
      if (notices.length > 0) {
        const pending: FieldPortEvent[] = notices.map((n) => ({
          kind: 'printed', workId: n.workId, vehicleNo: n.vehicleNo, forced: true, unsent: n.unsent, ...(n.printedAt === null ? {} : { printedAt: n.printedAt }), slipNo: n.slipNo ?? null, // 旧い覚え書きには番号が無い（車番で出す）
        }));
        queueMicrotask(() => { if (listeners.has(listener)) for (const e of pending) listener(e); });
      }
      connection.setReadActivity(readable()); // 隠れた画面で開いたら activity の判定を上書きしない
      const startTimer = () => { if (pollTimer === null) pollTimer = clock.setInterval(() => { void port.pollNow(); }, pollMs); };
      const stopTimer = () => { if (pollTimer !== null) clock.clearInterval(pollTimer); pollTimer = null; };
      startTimer(); // 変化待ちがあっても、待ちが答えるまでは今までどおり巡回（答えたら輪が止める）
      if (deps.changes && stopChanges === null) {
        stopChanges = startFieldChangeLoop({
          client: deps.changes,
          poll: () => { if (writing > 0) { pollAfterWrite = true; return Promise.resolve(); } return port.pollNow(); },
          readable, fallback: { start: startTimer, stop: stopTimer }, retryMs: pollMs, ...(deps.waitTimers ? { timers: deps.waitTimers } : {}),
        });
      }
      // 「内場から戻ってきた」（returned）は pollNow が新しい戻しを見つけたときに 1 回だけ（launch が無ければ発しない）
      let off = false;
      return () => {
        if (off) return;
        off = true;
        listeners.delete(listener);
        onlines.delete(onOnline);
        if (listeners.size === 0) {
          if (stopChanges !== null) stopChanges();
          stopChanges = null;
          pollAfterWrite = false;
          if (pollTimer !== null) clock.clearInterval(pollTimer);
          pollTimer = null;
          connection.setReadActivity(false);
        }
      };
    },

    async pollNow() {
      if (writing > 0 || listeners.size === 0) return; // 書いている間は読まない（書いた結果は書いた側が返す）
      if (!readable()) { // 画面が隠れている／網が無い（電池と通信を使わない）
        if (deps.activity?.network.onLine === false) setOnline(false); // 読まなくても「つながっていない」は出す
        return;
      }
      try {
        const { tabs, printed, returned, deleted } = await readTabs();
        setOnline(true);
        for (const p of printed) for (const l of [...listeners]) l({ kind: 'printed', ...p });
        for (const d of deleted) for (const l of [...listeners]) l({ kind: 'deleted', ...d });
        // 返事が届かなかった書き込みが残ったままつながり直した → 同じ要求の結果を問い合わせ、後端が分からなければ同じ要求を送り直す。
        // 画面の「結果を確認」はオフライン中しか出ないので、ここで片付けないと以後の書き込みが全部止まる
        const settled = hasUnknown() ? await port.recheck().catch(() => null) : null;
        for (const l of [...listeners]) l({ kind: 'tabs', tabs: settled ?? tabs });
        for (const workId of returned) for (const l of [...listeners]) l({ kind: 'returned', workId }); // タブが橙になってからチン
      } catch {
        setOnline(false);
        const ended = deps.checkEnded ? await deps.checkEnded().catch(() => false) : false;
        if (ended) for (const l of [...listeners]) l({ kind: 'ended' });
      }
    },
  };
  return port;
}

/** 要求ごとに打ち切りの時計を付ける（呼び出し側の signal も生かす） */
function withTimeout(fetchImpl: typeof fetch, ms: number, timers: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'>): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const abort = new AbortController();
    const outer = init?.signal;
    if (outer?.aborted) abort.abort(outer.reason);
    else outer?.addEventListener('abort', () => abort.abort(outer.reason), { once: true });
    const timer = timers.setTimeout(() => abort.abort(new DOMException('field request timed out', 'TimeoutError')), ms);
    return fetchImpl(input, { ...init, signal: abort.signal }).finally(() => timers.clearTimeout(timer));
  }) as typeof fetch;
}

/**
 * 本物の組み立て（field-frontend の main.jsx のメモリ版と同じ並び）。
 * pairing（接続コード画面のポート・realFieldPairing.ts）か pair(code) で 6 桁を渡すまで、port は FIELD_NOT_PAIRED で落ちる。
 */
export type RealFieldPairing = ReturnType<typeof createRealFieldPairing>;

export function createRealFieldRuntime(options: {
  apiBaseUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  leaseRenewMs?: number;
  pollMs?: number;
  now?: () => number;
  /** connection 内の借りの更新・作業の読み直しの時計（テストで止める） */
  timers?: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'>;
  intervals?: { setInterval: typeof setInterval; clearInterval: typeof clearInterval };
  /** 画面が隠れたら読み直しを止める（ブラウザだけ。テストでは渡さない） */
  activity?: Omit<Parameters<typeof bindFieldWorkReadActivity>[0], 'connection'>;
  /** 接続コード画面の「つながっていません」（既定はブラウザの online/offline） */
  online?: OnlineSource;
  /** 画面を作り直しても覚えておく置き場（本番は localStorage・テストは渡さないか手元の変数） */
  memory?: FieldPortMemory;
  /** 固定端末の鍵の置き場（V164）。渡したときだけ入場の口（鍵・/field-agent/code）を使う —— 本番は localStorage */
  keyStore?: FieldTerminalKeyStore;
}): { session: FieldPairingSession; connection: FieldWorkConnection; port: RealFieldPort; pairing: RealFieldPairing; pair(code: string): Promise<void>; dispose(): void } {
  const raw = createFieldPairingPorts({ apiBaseUrl: options.apiBaseUrl, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs });
  // 入場の返事に入っていた受領書を、今までの配対の規約（pair → join）へ渡す継ぎ目（realFieldEntry.ts）
  const staged = stagedJoinPorts(raw);
  const recorder = recordingPairingPorts(staged.ports);
  const ports = recorder.ports;
  // 配対後の要求にも時間切れを（配対の口と同じ既定 10 秒）。携帯の網で返事が宙づりのままだと保存・送信が永遠に終わらず、
  // 書き込みの列（serial）も読み直しも止まる。打ち切った要求は網の失敗と同じ扱い＝結果不明（送り直さず問い合わせる）
  const kernelFetch = withTimeout(options.fetchImpl ?? globalThis.fetch.bind(globalThis), options.timeoutMs ?? 10_000, options.timers ?? globalThis);
  // 作業クライアントの工場が session 自身を参照する（main.jsx と同じ）。呼ばれるのは pair の後なので未初期化にはならない
  const session: FieldPairingSession = createFieldPairingSession({
    ports,
    createWorkClient: (receipt) => createQualifiedFieldKernelClient({
      pairingSession: session, baseUrl: options.apiBaseUrl, session: receipt, clientSessionKey: crypto.randomUUID(), fetchImpl: kernelFetch,
    }),
  });
  const connection = createFieldWorkConnection({
    session,
    // 同時編集（#1478・2.0 11-09）: 格の書き込みは借りを取らず版だけで判定され、版が古ければ自分の直した格だけ重ねて送り直す。
    // 借りは削除・移動の瞬間だけ（削除の制御が自分で取る）。後端が #1478 より古いと格の書き込みが LEASE で断られるので、後端を先に上げる
    leaseWrites: false,
    ...(options.leaseRenewMs ? { leaseRenewMs: options.leaseRenewMs } : {}),
    ...(options.timers ? { clock: options.timers } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  const unbind = options.activity ? bindFieldWorkReadActivity({ connection, ...options.activity }) : () => undefined;
  const basePairing = createRealFieldPairing({ session, recorder, raw, online: options.online });
  const pairing: RealFieldPairing = options.keyStore
    ? Object.assign(basePairing, {
      entry: createRealFieldEntry({
        client: createFieldEnterClient({ apiBaseUrl: options.apiBaseUrl, fetchImpl: kernelFetch }),
        staged, session, recorder, keys: options.keyStore,
      }),
    })
    : basePairing;
  // 外場メモ・戻し・印刷済み・履歴（field-launch/1）。鍵は配対の受領書から（外したら null＝FIELD_NOT_PAIRED）
  const launch = createFieldLaunchClient({
    apiBaseUrl: options.apiBaseUrl, fetchImpl: kernelFetch,
    receipt: () => recorder.receipt() as { credential: string; deviceKey: string } | null,
  });
  // 秤の待ちは後端で最大 25 秒（作業の口の 10 秒では毎回打ち切られる）
  const scale = createFieldScaleClient({
    apiBaseUrl: options.apiBaseUrl,
    fetchImpl: withTimeout(options.fetchImpl ?? globalThis.fetch.bind(globalThis), 35_000, options.timers ?? globalThis),
    receipt: () => recorder.receipt() as { credential: string } | null,
  });
  // 共有作業の変化待ち（秤と同じく後端で最大 25 秒待つので、秤と同じ長い時計）
  const changes = createFieldChangesClient({
    apiBaseUrl: options.apiBaseUrl,
    fetchImpl: withTimeout(options.fetchImpl ?? globalThis.fetch.bind(globalThis), 35_000, options.timers ?? globalThis),
    receipt: () => recorder.receipt() as { credential: string } | null,
    // 待ちのたびに版を名乗る（PC の登録済み端末に出る・11-13 DT3 が 9 便取り残した）
    appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : undefined,
  });
  // 車番候補（#1143 の画面）。鍵は配対の受領書から（外したら null → 答えは status 0 で今までどおり車両詳細へ）
  const plateCandidates: FieldPort['plateCandidates'] = (vehicleNo, { signal }) => fetchPlateCandidates({
    apiBaseUrl: options.apiBaseUrl, fetchImpl: kernelFetch,
    credential: () => (recorder.receipt() as { credential: string } | null)?.credential ?? null,
  }, vehicleNo, { signal });
  // この車のいつもの（#1229）。鍵の取り方は車番候補と同じ。手袋版の 12 枡は v=2 で聞く（旧い後端は /1 で返し、それも読める・#1492）
  const usualProducts: FieldPort['usualProducts'] = (vehicleNo, { signal }) => fetchUsualProducts({
    apiBaseUrl: options.apiBaseUrl, fetchImpl: kernelFetch,
    credential: () => (recorder.receipt() as { credential: string } | null)?.credential ?? null,
  }, vehicleNo, { signal, version: 2 });
  // 大分類（PC の商品管理と同じ並び）。鍵の取り方は車番候補と同じ
  const productCategories: FieldPort['productCategories'] = ({ signal }) => fetchProductCategories({
    apiBaseUrl: options.apiBaseUrl, fetchImpl: kernelFetch,
    credential: () => (recorder.receipt() as { credential: string } | null)?.credential ?? null,
  }, { signal });
  // よく使う備考（PC の▼と同じ一覧）。鍵の取り方は車番候補と同じ
  const commonRemarks: FieldPort['commonRemarks'] = ({ signal }) => fetchCommonRemarks({
    apiBaseUrl: options.apiBaseUrl, fetchImpl: kernelFetch,
    credential: () => (recorder.receipt() as { credential: string } | null)?.credential ?? null,
  }, { signal });
  const port = createRealFieldPort({
    session, connection, scale, changes, ...(options.timers ? { waitTimers: options.timers } : {}), plateCandidates, usualProducts, productCategories, commonRemarks, pollMs: options.pollMs, now: options.now, clock: options.intervals, checkEnded: () => pairing.isEnded(), launch,
    ...(options.memory ? { memory: options.memory } : {}),
    ...(options.activity ? { activity: { page: options.activity.page, network: options.activity.network } } : {}),
  });
  return {
    session,
    connection,
    port,
    pairing,
    async pair(code) {
      try { await session.pair(code); } catch (e) { throw toFieldPortError(e, 'FIELD_PAIRING_FAILED'); }
    },
    dispose() { unbind(); },
  };
}
