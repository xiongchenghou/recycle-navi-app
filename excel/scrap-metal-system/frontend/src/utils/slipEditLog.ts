import type { TranslateParams, TranslationKey } from '../i18n';
/**
 * 入力の記録（ジャーナル）— 「さっき打った重量、いくつだった？」に答えるための台帳。
 *
 * <p><b>なぜ作ったか。</b> クリアで消えた入力は、8秒のトーストが外れた瞬間に
 * 二度と戻らなかった。現場はその数字を取りに<b>監視カメラの録画を巻き戻していた</b>
 * （大王の指摘 2026-08-16）。失われるのは再計量できない一度きりの観測なので、
 * 「戻せる」より前に<b>「読める」</b>ことが要る。</p>
 *
 * <p><b>設計の要 — 差分ひとつで両方の粒度をまかなう。</b>
 * クリア1回は、差分で見ると「30個の欄がそれぞれ 値 → 空 へ動いた」。
 * その <code>before</code> を集めると<b>それが消えた伝票そのもの</b>になる。
 * だからスナップショットを別に持つ必要がなく、
 * 「1回ごとの変更」と「消えた1枚」が同じ型で表せる。</p>
 *
 * <p>⚠️ <b>このファイルは localStorage を import しない。</b> 判断を全部ここに閉じ込め、
 * I/O は `slipEditLogStorage.ts` に置く。node 環境のテストで全部踏めるようにするため。</p>
 */

import { emptySlipFormItem, type SlipFormItem, type SlipTabState } from '../types';
import { isManualAmountItem } from './slipItemManual';
import { buildTabResetPatch, getTabLabel, hasTabContent } from './slipTabState';

// ─────────────────────────────────────────────────────────────
//  定数
// ─────────────────────────────────────────────────────────────

/**
 * 連打を「1回の意味ある編集」へ畳める間隔（ミリ秒）。
 *
 * <p>重量は 1 打鍵ごとに store へ書かれるので "1234.5" は 7 回の提交になる。
 * 素直に積むと Ctrl+Z を 7 回押して数字ひとつ分しか戻らない。</p>
 *
 * <p>⚠️ <b>長くしすぎてはいけない。</b> 無制限に畳むと、09:00 に打った 1234.5 と
 * 09:05 に直した 1240 が 1 件に潰れて<b>中間値が消える</b> —
 * それこそが監視カメラで探している値。</p>
 */
export const COALESCE_IDLE_MS = 1500;

/** 保持する最大件数（古い側から落とす） */
export const MAX_EDITS = 2500;

/**
 * 保持する期間（大王裁定 2026-08-16: <b>1日で足りる</b>）。
 *
 * <p><b>暦の「今日」ではなく直近 24 時間。</b> 暦日で切ると、朝いちばんに
 * 前夜の記録が消えている — 前の晩に打ったぶんを翌朝の対帳で探すのが
 * いちばん困る局面なので、日付の変わり目で落とさない。</p>
 *
 * <p>⚠️ 下書き（`draftStorage` の 24h）とは<b>意味が違う</b>。あちらは
 * 「昨日の作りかけを復元すると危ない」から消す。こちらは<b>読むため</b>に残す。
 * 偶然どちらも 24 時間だが、理由が別なので片方を変えてももう片方は追随しない。</p>
 */
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** 記録の世代。形を変えたら +1 して古いものを捨てる（draftStorage の DRAFT_EPOCH と同じ手口） */
export const LOG_EPOCH = 1;

// ─────────────────────────────────────────────────────────────
//  追跡する欄 — buildTabResetPatch() から派生させる
// ─────────────────────────────────────────────────────────────

/**
 * `buildTabResetPatch()` が消す欄のうち、<b>ユーザー入力ではないもの</b>。
 *
 * <p><b>なぜ「入力欄の白名単」ではなく「除外の黒名単」なのか。</b>
 * 白名単を手で持つと、`SlipTabState` に入力欄が増えたとき写し忘れる。
 * 増やす人は `buildTabResetPatch()` には必ず足す（それがあの関数の存在理由で、
 * 注釈にもそう書いてある）。だから<b>あちらから引き算する</b>と、
 * 新しい入力欄が自動的に記録の対象になる。</p>
 *
 * <p>⚠️ ここに挙がっているのは「派生値」「伝票/下書きの紐付け」「UI の瞬間状態」だけ。
 * <b>入力欄を足してはいけない</b> — 足すと、その欄が消えても記録に残らなくなる。</p>
 */
const NON_CONTENT_RESET_KEYS: ReadonlySet<string> = new Set([
  // 派生値（items から再計算できる）
  'totalAmount', 'taxAmount',
  // UI の瞬間状態
  'isDirty', 'hasError', 'errorMessage', 'showProductSelector', 'saving', 'autoSaveStatus',
  // 伝票の紐付け（復元で書き戻すと、他人の伝票を上書きしたり二重開単になる）
  'savedSlipId', 'savedSlipNo', 'savedSlipVersion', 'savedItemIds', 'slipStatus', 'lastSavedAt',
  // 下書きの紐付け（rebind として別枠で運ぶ。changes には載せない）
  'serverDraftId', 'serverDraftVersion',
  // 保存の冪等キー（⚠️ 復元すると「保存成功」と出て実際は保存されない）
  'clientRequestKey',
  // 送信済みカウント
  'actionsDone',
  // 伝票を消した時刻（受付をタブから放す合図・0 の決定 2026-09-27）。入力ではない —— 記録して戻すと合図がもう一度鳴る
  'counterResetAt',
  // 表示控え・保存中の制御は入力ではない。履歴へ戻すと古い版の控えが復活する。
  'counterPrintPages', 'counterGroupSave',
  // サーバーが採番する署名・口座・車両版の選択控え。入力履歴から復活させない。
  'transactionProfileChoice',
  // 売鉄記録の計上状態（伝票詳細 / confirm-sale 応答から同期する業務メタデータ）
  'saleRecordState',
  // 確認ダイアログの処理待ち（SlipForm が導出する表示用の控え。入力ではない）
  'pendingConfirm', 'confirmReopenAt',
  // 顧客の売り先快照（customerId から導出される派生値。復元すると boolean が
  // 記録の文字列表現から正しく戻せず、取引区分の誤選択チェックが誤作動する）
  'customerIsSalesPartner',
  'customerHasSales',
  // 操作員が付款方式を手で押した印（既定値で上書きしないための内部旗。付款方式そのものは別の欄が記録する・Q-20261008-18）
  'paymentMethodPicked',
  // 裁定 96 の名義替えの控え（内部の印）
  'accountSwapMemo',
  'paymentDefaultAsk',
  // 「⏸ 第2回待ち」（V179）の回数・待ちの印・持ち主の印・別の PC へ移った印。サーバーの待ちとの紐付けで入力ではない
  'weighRound', 'visitAt', 'visitsDone', 'pendingWait', 'holderToken', 'draftMoved',
  // 拆単の合図・分けた印・まとまりの世代。記録して戻すと前の客のまとまりへ結び直してしまう
  'counterResetForce', 'split', 'splitOrigin', 'splitGen', 'splitSignedSession', 'splitHandedSession', 'splitHandoffAt', 'splitSame',
]);

/**
 * 記録するヘッダー欄。`items` は行ごとに別扱いなのでここには含めない。
 *
 * <p>`operatorName` / `id` / `createdAt` / `showPrint` は `buildTabResetPatch()` に
 * そもそも入っていないので、引き算するまでもなく外れる。</p>
 */
export const TRACKED_TAB_FIELDS: readonly string[] = Object.keys(buildTabResetPatch())
  .filter(k => k !== 'items' && !NON_CONTENT_RESET_KEYS.has(k))
  .sort();

/**
 * 記録する明細欄。
 *
 * <p>`netWeight` / `dustDeduction` は `calculateLine` の計算結果なので<b>入れない</b> —
 * 入れると重量を 1 文字打つたびに 3 件の記録が生えて、読めなくなる。</p>
 */
export const TRACKED_ITEM_FIELDS: readonly (keyof SlipFormItem)[] = [
  'itemId', 'unit', 'clientItemKey',
  'productId', 'productName',
  'grossWeight', 'emptyWeight', 'dustRate', 'weightDeduction',
  'unitPrice', 'amount',
];

/** 明細の駆動欄 — これが動いたなら `amount` は計算結果なので記録しない */
const AMOUNT_DRIVER_FIELDS: readonly (keyof SlipFormItem)[] = [
  'grossWeight', 'emptyWeight', 'dustRate', 'weightDeduction', 'unitPrice',
];

/** 数値として書き戻す欄（復元時に文字列から戻す） */
const NUMERIC_FIELDS: ReadonlySet<string> = new Set(['customerId', 'operatorPickedCustomerId', 'taxRate', 'productId', 'itemId']);

/** 画面に出さない欄 — 親の欄に追随するだけで、単独では意味を持たない */
const SILENT_FIELDS: ReadonlySet<string> = new Set(['customerId', 'operatorPickedCustomerId', 'customerNameKana', 'productId', 'itemId', 'unit', 'clientItemKey']);
const ITEM_METADATA = new Set<keyof SlipFormItem>(['itemId', 'unit', 'clientItemKey']);

// ─────────────────────────────────────────────────────────────
//  型
// ─────────────────────────────────────────────────────────────

/** 破壊的操作の種類。呼び出し側が直前に宣言する（忘れても記録は落ちない — ラベルが汎用になるだけ） */
export type EditKind =
  | 'clear' | 'tab-reset' | 'complete' | 'tab-close'
  | 'row-delete' | 'cell-clear' | 'customer-select' | 'product-select'
  /**
   * 下書き復元でタブ配列が丸ごと差し替わる遷移。⚠️ <b>記録しない</b>ための宣言。
   *
   * <p>実ブラウザで発覚（2026-08-16）: 取引履歴から伝票を開いた直後にリロードが挟まると、
   * `restoreFromDraft` が tabs を差し替え、**開いていたタブが「消えた」ように見える**。
   * 誰も閉じていないのに「タブを閉じた」の記録が生え、消えてもいない内容が
   * 一覧に並んでいた。純関数テストは<b>空のタブ</b>で書いていたので
   * `hasTabContent` に弾かれて 0 件になり、この経路を一度も踏んでいなかった。</p>
   */
  | 'draft-restore';

/** 1回の set() で動いた欄ひとつ。行削除の amount は同値でも復元用に記録する。 */
export interface FieldChange {
  /** 明細行なら 0-6、伝票ヘッダーの欄なら null */
  row: number | null;
  field: string;
  before: string;
  after: string;
}

/** 記録 1 件。合流後は「1回の意味ある編集」、破壊的操作なら「消えた1枚」 */
export interface SlipEdit {
  id: number;
  /** 最初の打鍵。一覧の表示と、録画のシーク位置に使う */
  startedAt: number;
  /** 最後の打鍵。合流の判定に使う */
  at: number;
  tabId: string;
  /**
   * タブの世代。⚠️ `resetTabToNew` は<b>同じ tab id を使い回す</b>ので、
   * tabId だけでは 1 枚の伝票を指せない。
   */
  generation: number;
  /** 記録時点のタブ見出し。タブが消えた後も「どの車の話か」が読めるよう値で持つ */
  label: string;
  /** 記録時点の車号・顧客名。⚠️ 一覧を表にするので列として要る。
   *  参照ではなく値で持つ — あとで顧客名を直しても、当時の姿のまま残す */
  plateNo: string;
  customerName: string;
  kind?: EditKind;
  changes: FieldChange[];
  /** 取り消し済み。redo のために配列からは消さない */
  undone?: true;
  /**
   * 下書きの紐付け。⚠️ <b>同じ世代の最新エントリを取り消すときだけ</b>書き戻す。
   * 古い記録の復元でこれを付けると、次の車の入力が前の車の下書きを上書きする。
   */
  rebind?: { serverDraftId: number | null; serverDraftVersion: number | null };
  /**
   * 消える直前の税込合計。<b>破壊的な記録にだけ付く。</b>
   *
   * <p>⚠️ 明細の `amount` は駆動欄と一緒に動くと「計算結果」として記録から外れるので、
   * 消えた伝票の金額は changes からは組み直せない。かといって重量と単価から再計算すると
   * <b>仕入(内税)と販売(外税)で口径が違う</b>ぶん自前の計算が要る — 金を扱う画面で
   * 二本目の計算式を増やすのは危ない。だから<b>消える瞬間の値をそのまま1つ持つ</b>。</p>
   */
  lostTotal?: number;
}

export interface SlipEditLog {
  epoch: number;
  nextId: number;
  /** 古い順 */
  edits: SlipEdit[];
}

export function emptyLog(): SlipEditLog {
  return { epoch: LOG_EPOCH, nextId: 1, edits: [] };
}

// ─────────────────────────────────────────────────────────────
//  値の正規化
// ─────────────────────────────────────────────────────────────

/** 記録に載せる形（常に文字列）。undefined / null は空文字へ */
function toStr(v: unknown): string {
  if (v === undefined || v === null) return '';
  return String(v);
}

/**
 * 記録の文字列を、store へ書き戻せる形へ戻す。
 * 数値欄の空文字は `undefined`（＝「指定なし」）であって 0 ではない。
 */
export function parseFieldValue(field: string, raw: string): string | number | undefined {
  if (!NUMERIC_FIELDS.has(field)) return raw;
  if (raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

// ─────────────────────────────────────────────────────────────
//  差分
// ─────────────────────────────────────────────────────────────

interface DiffCtx {
  at: number;
  nextId: number;
  /** 破壊的操作の宣言（呼び出し側が直前に置く） */
  kind?: EditKind;
  /** タブ id → 世代 */
  generationOf: (tabId: string) => number;
}

/**
 * 1回の `set()` で動いた「人が打った内容」を切り出す。
 *
 * <p>⚠️ <b>両側に存在する id のタブだけを比べる。</b> これが無いと
 * `restoreFromDraft`（tabs 丸ごと差替）や `addTabFromSlip`（満載のタブが出現）で
 * 数十件の偽エントリを吐く。</p>
 */
export function diffTabContent(
  prevTabs: readonly SlipTabState[],
  nextTabs: readonly SlipTabState[],
  ctx: DiffCtx,
): SlipEdit[] {
  const out: SlipEdit[] = [];
  let id = ctx.nextId;
  const nextById = new Map(nextTabs.map(t => [t.id, t]));

  for (const prev of prevTabs) {
    const next = nextById.get(prev.id);

    // ── タブが消えた ──
    if (!next) {
      // 下書き復元は「消えた」ではなく「差し替わった」。誰も閉じていないので記録しない
      if (ctx.kind === 'draft-restore') continue;
      // ⚠️ 門檻は hasTabContent。`changes.length > 0` では駄目 —
      // 空のタブでも paymentMethod:'CASH' のような**既定値**が「変更」に見えてしまい、
      // 一度も打っていないタブを閉じるたびに空の記録が生える。
      const changes = hasTabContent(prev) ? wipeChanges(prev) : [];
      if (changes.length > 0) {
        out.push({
          id: id++, startedAt: ctx.at, at: ctx.at,
          tabId: prev.id, generation: ctx.generationOf(prev.id),
          label: getTabLabel(prev), plateNo: prev.plateNo, customerName: prev.customerName,
          kind: ctx.kind ?? 'tab-close', changes,
          ...(prev.totalAmount ? { lostTotal: prev.totalAmount } : {}),
          ...rebindOf(prev),
        });
      }
      continue;
    }

    // store は map で未変更タブの参照を保つので、ここで大半が抜ける
    if (prev === next) continue;

    const changes = diffOneTab(prev, next, ctx.kind);
    if (changes.length === 0) continue;

    out.push({
      id: id++, startedAt: ctx.at, at: ctx.at,
      tabId: prev.id, generation: ctx.generationOf(prev.id),
      label: getTabLabel(prev), plateNo: prev.plateNo, customerName: prev.customerName,
      // ⚠️ 宣言が無いときは名乗らせない。多欄が同時に動く操作は「クリア」だけではなく
      //    （品名を選ぶと品名・単価・ダスト率が同時に動く）、憶測でラベルを付けると嘘になる。
      //    記録そのものは宣言の有無に関わらず残るので、失われるのはラベルだけ。
      ...(ctx.kind ? { kind: ctx.kind } : {}),
      changes,
      ...(changes.length > 1 && prev.totalAmount ? { lostTotal: prev.totalAmount } : {}),
      ...(changes.length > 1 ? rebindOf(prev) : {}),
    });
  }

  return out;
}

function rebindOf(tab: SlipTabState): Pick<SlipEdit, 'rebind'> | Record<string, never> {
  if (tab.serverDraftId == null) return {};
  return { rebind: { serverDraftId: tab.serverDraftId, serverDraftVersion: tab.serverDraftVersion } };
}

/** タブが消えたときの「全部が空へ動いた」差分 — 埋まっていた欄だけ */
function wipeChanges(tab: SlipTabState): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const f of TRACKED_TAB_FIELDS) {
    const before = toStr((tab as unknown as Record<string, unknown>)[f]);
    if (before !== '') changes.push({ row: null, field: f, before, after: '' });
  }
  tab.items.forEach((it, row) => {
    for (const f of TRACKED_ITEM_FIELDS) {
      const before = toStr(it[f]);
      if (before !== '') changes.push({ row, field: f, before, after: '' });
    }
  });
  return changes;
}

function diffOneTab(prev: SlipTabState, next: SlipTabState, kind?: EditKind): FieldChange[] {
  const changes: FieldChange[] = [];

  // ── ヘッダー欄 ──
  const pRec = prev as unknown as Record<string, unknown>;
  const nRec = next as unknown as Record<string, unknown>;
  const headerMoved = new Set<string>();
  for (const f of TRACKED_TAB_FIELDS) {
    const before = toStr(pRec[f]);
    const after = toStr(nRec[f]);
    if (before !== after) headerMoved.add(f);
  }
  for (const f of headerMoved) {
    // 追随欄は、親も同じ遷移で動いたときだけ載せる。
    // （`customerNameKana` の非同期補完が「ふりがな: → やまだ」を毎回生むのを止める）
    if ((f === 'customerId' || f === 'customerNameKana') && !headerMoved.has('customerName')) continue;
    changes.push({ row: null, field: f, before: toStr(pRec[f]), after: toStr(nRec[f]) });
  }

  // ── 明細 ──
  const rows = Math.max(prev.items.length, next.items.length);
  for (let row = 0; row < rows; row++) {
    const p = prev.items[row];
    const n = next.items[row];
    if (p === n) continue;
    const moved = new Set<keyof SlipFormItem>();
    for (const f of TRACKED_ITEM_FIELDS) {
      if (toStr(p?.[f]) !== toStr(n?.[f])) moved.add(f);
    }
    const driverMoved = AMOUNT_DRIVER_FIELDS.some(f => moved.has(f));
    // 新しい行削除記録は、金額が同じ（空→空を含む）でも明示的に保存する。
    // 旧epoch=1記録にはこの情報が無く、手入力額が欠けたのか元々空か区別できない。
    if (kind === 'row-delete' && driverMoved) moved.add('amount');
    const contentMoved = [...moved].some(f => !ITEM_METADATA.has(f));
    for (const f of moved) {
      // Capture metadata together with content for undo, but do not log save-response IDs alone.
      if (ITEM_METADATA.has(f) && !contentMoved) continue;
      // 通常、駆動欄とともに動く金額は再計算するので記録しない。
      // ただし行削除は splice で後続行がずれる。最後に空行へ移った行では、復元時に
      // 旧 amount が「金額だけの調整行」と誤認されるので明示的に空へ戻す。
      if (f === 'amount' && driverMoved && kind !== 'row-delete') continue;
      if (f === 'productId' && !moved.has('productName')) continue;
      changes.push({ row, field: f, before: toStr(p?.[f]), after: toStr(n?.[f]) });
    }
  }

  return changes;
}

// ─────────────────────────────────────────────────────────────
//  合流
// ─────────────────────────────────────────────────────────────

/**
 * 直前の記録に合流させてよいか。<b>undo の単位はここが決める。</b>
 *
 * <p>⚠️ <b>規則5（空へ向かう変更は絶対に合流しない）が本命。</b>
 * 無いと `'' → '1234.5'` に `'1234.5' → ''`（セルクリア）が合流して
 * `before === after` の空記録になり、<b>捨てられて 1234.5 が履歴から消える</b> —
 * 直そうとしている事故が履歴の中で再現する。</p>
 */
export function canCoalesce(prev: SlipEdit, next: SlipEdit, idleMs: number = COALESCE_IDLE_MS): boolean {
  if (prev.tabId !== next.tabId) return false;
  if (prev.generation !== next.generation) return false;
  if (prev.undone) return false;
  // 破壊的操作は一覧で独立して読めないと意味がないので、合流の相手にしない
  if (prev.kind || next.kind) return false;
  if (prev.changes.length !== 1 || next.changes.length !== 1) return false;
  const a = prev.changes[0];
  const b = next.changes[0];
  if (a.row !== b.row || a.field !== b.field) return false;
  if (next.at - prev.at > idleMs) return false;
  if (b.after === '') return false;
  return true;
}

/**
 * 記録を積む。合流できるなら畳み、`before === after` になったものは捨て、
 * 上限を超えた分は古い側から落とす。<b>配列を受けて新しい配列を返すだけの純関数。</b>
 */
export function appendEdit(
  edits: readonly SlipEdit[],
  next: SlipEdit,
  opts?: { limit?: number; idleMs?: number },
): SlipEdit[] {
  const limit = opts?.limit ?? MAX_EDITS;
  const idleMs = opts?.idleMs ?? COALESCE_IDLE_MS;
  const last = edits[edits.length - 1];

  let out: SlipEdit[];
  if (last && canCoalesce(last, next, idleMs)) {
    const merged: SlipEdit = {
      ...last,
      at: next.at,
      changes: [{ ...last.changes[0], after: next.changes[0].after }],
    };
    out = merged.changes[0].before === merged.changes[0].after
      ? edits.slice(0, -1)          // 打って戻しただけ — 残す意味がない
      : [...edits.slice(0, -1), merged];
  } else {
    out = [...edits, next];
  }

  return out.length > limit ? out.slice(out.length - limit) : out;
}

/** 期限と件数で間引く。⚠️ 最新は絶対に落とさない */
export function pruneEdits(
  edits: readonly SlipEdit[],
  now: number,
  opts?: { limit?: number; maxAgeMs?: number },
): SlipEdit[] {
  const limit = opts?.limit ?? MAX_EDITS;
  const maxAgeMs = opts?.maxAgeMs ?? MAX_AGE_MS;
  const fresh = edits.filter(e => now - e.startedAt <= maxAgeMs);
  const kept = fresh.length > limit ? fresh.slice(fresh.length - limit) : fresh;
  // 期限で全部落ちても、最新の1件だけは残す（「何も無い」と「読めない」を混同させない）
  if (kept.length === 0 && edits.length > 0) return [edits[edits.length - 1]];
  return kept;
}

// ─────────────────────────────────────────────────────────────
//  取り消し / やり直し
// ─────────────────────────────────────────────────────────────

export interface RestorePatch {
  fields: Partial<SlipTabState>;
  items: { row: number; changes: Partial<SlipFormItem> }[];
}

function buildPatch(edit: SlipEdit, side: 'before' | 'after'): RestorePatch {
  const fields: Record<string, unknown> = {};
  const byRow = new Map<number, Record<string, unknown>>();
  for (const c of edit.changes) {
    const v = parseFieldValue(c.field, c[side]);
    if (c.row === null) {
      fields[c.field] = v;
    } else {
      const bucket = byRow.get(c.row) ?? {};
      bucket[c.field] = v;
      byRow.set(c.row, bucket);
    }
  }
  return {
    fields: fields as Partial<SlipTabState>,
    items: [...byRow.entries()].map(([row, changes]) => ({ row, changes: changes as Partial<SlipFormItem> })),
  };
}

/**
 * 取り消しのパッチ（記録の `before` を書き戻す）。
 *
 * <p>⚠️ <b>安全性は型で担保されている。</b> 記録は内容欄しか持たないので、
 * `clientRequestKey`（冪等キー）や `savedSlipId` がここから出ることは<b>ありえない</b>。
 * 冪等キーを古い値で書き戻すと、後端がそれを「さっきの保存のリトライ」と解釈して
 * <b>古い伝票を返し、画面は「保存しました」と出るのに今日の取引はどこにも無い</b>。</p>
 *
 * <p>下書きの紐付けだけは例外で、<b>同じ世代の最新エントリを取り消すときだけ</b>戻す。</p>
 */
export function buildUndoPatch(edit: SlipEdit, opts?: { isLatestInGeneration?: boolean }): RestorePatch {
  const patch = buildPatch(edit, 'before');
  if (opts?.isLatestInGeneration && edit.rebind) {
    (patch.fields as Record<string, unknown>).serverDraftId = edit.rebind.serverDraftId;
    (patch.fields as Record<string, unknown>).serverDraftVersion = edit.rebind.serverDraftVersion;
  }
  return patch;
}

/** やり直しのパッチ（記録の `after` を書き戻す） */
export function buildRedoPatch(edit: SlipEdit): RestorePatch {
  return buildPatch(edit, 'after');
}

function missingLegacyAmountRows(edit: SlipEdit): Set<number> {
  if (edit.kind !== 'row-delete') return new Set();
  const amountRows = new Set(edit.changes.filter(c => c.row !== null && c.field === 'amount').map(c => c.row));
  const missingRows = new Set<number>();
  for (const c of edit.changes) {
    if (c.row !== null && AMOUNT_DRIVER_FIELDS.includes(c.field as keyof SlipFormItem)
        && !amountRows.has(c.row)) missingRows.add(c.row);
  }
  return missingRows;
}

/** 旧記録から計算できない手入力額を復元しようとする undo を止める。 */
export function buildSafeUndoPatch(
  edit: SlipEdit, tab: SlipTabState, opts?: { isLatestInGeneration?: boolean },
): RestorePatch | null {
  const patch = buildUndoPatch(edit, opts);
  for (const row of missingLegacyAmountRows(edit)) {
    const current = tab.items[row];
    if (!current) return null;
    const before = { ...current, ...patch.items.find(item => item.row === row)?.changes, amount: '1' };
    // updateTabItem と同じ判定。amount が元々空でも、重量群・ダスト率・単価が
    // いずれか非ゼロなら計算または空へクリアされ、旧記録に金額がなくても確定できる。
    // すべてゼロなら手入力額だった可能性を否定できないので戻さない。
    if (isManualAmountItem(before)) return null;
  }
  return patch;
}

/**
 * 旧版の行削除記録は、重量・単価が動いた行の amount を残していない。
 * 残った行は一つ上へ移るので、現在の取り消し状態と記録された差分から
 * 削除位置を検証し、移動元の金額を使う。候補によって結果が変わる場合は復元しない。
 */
export function buildSafeRedoPatch(edit: SlipEdit, tab: SlipTabState): RestorePatch | null {
  const patch = buildRedoPatch(edit);
  if (edit.kind !== 'row-delete') return patch;

  const missingRows = missingLegacyAmountRows(edit);
  if (missingRows.size === 0) return patch;

  const outcomes: string[][] = [];
  for (let deleted = 0; deleted < tab.items.length; deleted++) {
    const items = [...tab.items];
    items.splice(deleted, 1);
    while (items.length < tab.items.length) items.push(emptySlipFormItem());
    const simulated = diffTabContent([tab], [{ ...tab, items }], {
      at: edit.at, nextId: edit.id, kind: 'row-delete', generationOf: () => edit.generation,
    })[0]?.changes ?? [];
    const comparable = simulated.filter(c => c.field !== 'amount' || c.row === null || !missingRows.has(c.row));
    if (JSON.stringify(comparable) === JSON.stringify(edit.changes)) {
      // 手入力の調整額は重量・単価から算出できない。旧版の undo が既に元額を
      // 上書きした可能性があるため、現在見える隣行の額を正本とみなしてはいけない。
      if ([...missingRows].some(row => items[row] && isManualAmountItem(items[row]))) return null;
      outcomes.push([...missingRows].map(row => items[row]?.amount ?? ''));
    }
  }
  if (outcomes.length === 0 || outcomes.some(values => JSON.stringify(values) !== JSON.stringify(outcomes[0]))) {
    return null;
  }
  [...missingRows].forEach((row, i) => {
    const target = patch.items.find(item => item.row === row);
    if (target) target.changes.amount = outcomes[0][i];
  });
  return patch;
}

/** そのタブで次に取り消せる記録（最新の未取消） */
export function findUndoTarget(edits: readonly SlipEdit[], tabId: string): SlipEdit | null {
  for (let i = edits.length - 1; i >= 0; i--) {
    const e = edits[i];
    if (e.tabId !== tabId) continue;
    if (e.undone) continue;
    return e;
  }
  return null;
}

/**
 * そのタブで次にやり直せる記録。
 *
 * <p>取り消し済みが<b>末尾に連続している間だけ</b>やり直せる。
 * 取り消した後に新しく打つと分岐が確定するので、そこから先はやり直さない
 * （記録自体は消さない — 読むためのものなので）。</p>
 */
export function findRedoTarget(edits: readonly SlipEdit[], tabId: string): SlipEdit | null {
  const mine = edits.filter(e => e.tabId === tabId);
  let firstUndone = -1;
  for (let i = mine.length - 1; i >= 0; i--) {
    if (mine[i].undone) firstUndone = i;
    else break;
  }
  return firstUndone === -1 ? null : mine[firstUndone];
}

// ─────────────────────────────────────────────────────────────
//  表示
// ─────────────────────────────────────────────────────────────

const TAB_FIELD_LABELS: Record<string, string> = {
  plateNo: '車号',
  customerName: '顧客名',
  transactionAddress: '伝票の住所',
  customerNameKana: 'ふりがな',
  customerId: '顧客の紐付け',
  operatorPickedCustomerId: '顧客の紐付け',
  region: '地域',
  remarks: '備考',
  paymentMethod: '支払方法',
  slipType: '取引区分',
  taxRate: '税率',
  pendingPlateRegion: '車牌 地域',
  pendingPlateClass: '車牌 分類番号',
  pendingPlateKana: '車牌 かな',
};

const ITEM_FIELD_LABELS: Record<string, string> = {
  itemId: '明細の紐付け',
  unit: '記録単位',
  clientItemKey: '入力行の識別',
  productName: '品名',
  productId: '商品の紐付け',
  grossWeight: '総重量',
  emptyWeight: '皮重',
  dustRate: 'ダスト率',
  weightDeduction: '重量引',
  unitPrice: '単価',
  amount: '金額',
};

/** 表示用の t。React の外なので呼び出し側（InputHistoryDialog）の t を受け取る */
export type EditLogT = (key: TranslationKey, params?: TranslateParams) => string;

const TAB_FIELD_KEYS: Record<string, TranslationKey> = {
  plateNo: 'slip.field.plateNo',
  customerName: 'slip.field.customerName',
  transactionAddress: 'transactionProfileChoice.address',
  customerNameKana: 'slip.field.kana',
  customerId: 'slip.field.customerLink',
  operatorPickedCustomerId: 'slip.field.customerLink',
  region: 'slip.field.region',
  remarks: 'slip.field.remarks',
  paymentMethod: 'slip.field.paymentMethod',
  slipType: 'slip.field.slipType',
  taxRate: 'slip.field.taxRate',
  pendingPlateRegion: 'slip.field.platePendingRegion',
  pendingPlateClass: 'slip.field.platePendingClass',
  pendingPlateKana: 'slip.field.platePendingKana',
};

const ITEM_FIELD_KEYS: Record<string, TranslationKey> = {
  productName: 'slip.field.productName',
  productId: 'slip.field.productLink',
  grossWeight: 'slip.field.grossWeight',
  emptyWeight: 'slip.field.emptyWeight',
  dustRate: 'slip.field.dustRate',
  weightDeduction: 'slip.field.weightDeduction',
  unitPrice: 'slip.field.unitPrice',
  amount: 'slip.field.amount',
};

/** 欄の表示名。⚠️ 追跡欄が増えたらここも増やす（テストが全キーを回して空を禁じている） */
export function fieldLabel(change: FieldChange, t: EditLogT): string {
  if (change.row === null) {
    const key = TAB_FIELD_KEYS[change.field];
    return key ? t(key) : TAB_FIELD_LABELS[change.field] ?? change.field;
  }
  const key = ITEM_FIELD_KEYS[change.field];
  const name = key ? t(key) : ITEM_FIELD_LABELS[change.field] ?? change.field;
  return t('slip.field.rowN', { row: change.row + 1, field: name });
}

const WEIGHT_FIELDS: ReadonlySet<string> = new Set(['grossWeight', 'emptyWeight', 'weightDeduction']);
const MONEY_FIELDS: ReadonlySet<string> = new Set(['unitPrice', 'amount']);

/** 値の見せ方。空は「(空)」— 空欄と 0 は違う */
export function formatValue(change: FieldChange, t: EditLogT, side: 'before' | 'after' = 'before'): string {
  const raw = change[side];
  if (raw === '') return t('slip.value.empty');
  // A FieldChange does not carry the row's recorded unit. Appending "kg" here
  // made tire counts appear as kilograms. The expanded row shows its captured
  // unit in a dedicated column; a standalone edit stays unit-neutral.
  if (change.row !== null && WEIGHT_FIELDS.has(change.field)) return raw;
  if (change.row !== null && MONEY_FIELDS.has(change.field)) {
    const n = Number(raw);
    return Number.isFinite(n) ? `¥${n.toLocaleString()}` : raw;
  }
  if (change.field === 'dustRate') return `${raw} %`;
  if (change.field === 'taxRate') return `${raw}%`;
  if (change.field === 'slipType') return raw === 'SALE' ? t('slip.footer.typeSale') : t('slip.footer.typePurchase');
  if (change.field === 'paymentMethod') {
    return raw === 'MONTHLY' ? t('slip.payment.monthly') : raw === 'TRANSFER' ? t('slip.payment.transfer') : t('slip.payment.cash');
  }
  return raw;
}

/** 画面に出す変更か（追随欄は undo のペイロードとしてだけ運ぶ） */
export function isDisplayChange(change: FieldChange): boolean {
  return change.before !== change.after && !SILENT_FIELDS.has(change.field);
}

/** 重量に関わる変更か — 痛点がここに集中しているので絞り込みに使う */
export function isWeightChange(change: FieldChange): boolean {
  return change.row !== null && WEIGHT_FIELDS.has(change.field);
}


const KIND_KEYS: Record<EditKind, TranslationKey> = {
  'clear': 'slip.kind.clear',
  'tab-reset': 'slip.kind.tabReset',
  'complete': 'slip.kind.complete',
  'tab-close': 'slip.kind.tabClose',
  'row-delete': 'slip.kind.rowDelete',
  'cell-clear': 'slip.kind.cellClear',
  'customer-select': 'slip.kind.customerSelect',
  'product-select': 'slip.kind.productSelect',
  'draft-restore': 'slip.kind.draftRestore',
};

export function kindLabel(kind: EditKind | undefined, t: EditLogT): string {
  return kind ? t(KIND_KEYS[kind]) : t('slip.kind.input');
}

/** 一覧に出す「何が起きたか」。宣言が無い多欄変更は憶測せず「まとめて変更」と呼ぶ */
export function eventLabel(edit: SlipEdit, t: EditLogT): string {
  if (edit.kind) return t(KIND_KEYS[edit.kind]);
  return edit.changes.length > 1 ? t('slip.kind.bulkChange') : t('slip.kind.input');
}

/**
 * 消えた明細を伝票の形へ組み直す。<b>ここが監視カメラの代わりになる一行。</b>
 * `before` 値だけから作れる。
 */
export function summarizeLostItems(edit: SlipEdit): { row: number; text: string }[] {
  const byRow = new Map<number, Record<string, string>>();
  for (const c of edit.changes) {
    if (c.row === null || c.before === '') continue;
    const bucket = byRow.get(c.row) ?? {};
    bucket[c.field] = c.before;
    byRow.set(c.row, bucket);
  }
  return [...byRow.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([row, v]) => {
      const parts: string[] = [];
      if (v.productName) parts.push(v.productName);
      if (v.grossWeight) parts.push(`総 ${v.grossWeight}${v.unit ? ` ${v.unit}` : ''}`);
      if (v.unitPrice) parts.push(`@${v.unitPrice}`);
      if (!v.grossWeight && v.amount) parts.push(`¥${Number(v.amount).toLocaleString()}`);
      return { row, text: parts.join(' ') };
    })
    .filter(x => x.text !== '');
}

/** 一覧の 1 行。多欄なら「消えた伝票の姿」、単欄なら「欄: 旧 → 新」 */
/**
 * `maxItems` を渡すと、消えた明細は前から maxItems 行までを出して残りは「ほか N 行」にまとめる（クリア後のトースト用。
 * 50 行の伝票でトーストが画面いっぱいにならないように）。省略すれば従来どおり全行。一覧の表示は全行のまま。
 */
export function summarizeEdit(edit: SlipEdit, t: EditLogT, maxItems?: number): { headline: string; detail: string } {
  const shown = edit.changes.filter(isDisplayChange);
  if (shown.length === 1) {
    const c = shown[0];
    return {
      headline: fieldLabel(c, t),
      detail: `${formatValue(c, t, 'before')} → ${formatValue(c, t, 'after')}`,
    };
  }
  const items = summarizeLostItems(edit);
  const head = t('slip.edit.headline', { event: eventLabel(edit, t), count: shown.length });
  if (items.length > 0) {
    // 「88-01 柳沢商店 ／ 鉄くず 総 247.0kg @40 ／ ¥9,880」の形。
    // トーストに出す一行で、これだけで重量が読めるようにする
    const listed = maxItems !== undefined && items.length > maxItems ? items.slice(0, maxItems) : items;
    const rest = items.length - listed.length;
    const who = [edit.plateNo, edit.customerName].filter(Boolean).join(' ');
    const total = edit.lostTotal ? `¥${edit.lostTotal.toLocaleString()}` : '';
    return {
      headline: head,
      detail: [who, ...listed.map(i => i.text), rest > 0 ? t('slip.edit.moreRows', { count: rest }) : '', total].filter(Boolean).join(' ／ '),
    };
  }
  const names = shown.slice(0, 3).map((c) => fieldLabel(c, t)).join('・');
  return { headline: head, detail: names };
}

/**
 * 表の 1 行に出す値。<b>破壊的な記録なら `before` から、単欄の編集なら動いた欄から</b>組む。
 *
 * <p>⚠️ 総重量を頭に出すのは意図的 — <b>再計量できない唯一の観測</b>で、
 * 監視カメラで探しているのもこの数字だから。皮重やダスト率は主档から取り直せる。</p>
 */
export interface EditRow {
  /** 消えたものの記録か（＝一覧の既定で出す側） */
  destructive: boolean;
  time: number;
  plateNo: string;
  customerName: string;
  /** 品名。単欄の編集なら「1行目 総重量」のような欄名 */
  what: string;
  /** 総重量の数字だけ。無ければ空 */
  grossWeight: string;
  /** 消失前に記録されていた単位。単欄編集で不明なら空 */
  unit: string;
  /** 追加の品目数（「他2品目」の 2） */
  extraItems: number;
  /** 税込合計。単欄の編集なら空 */
  amount: string;
  cause: string;
}

export function toEditRow(edit: SlipEdit, t: EditLogT): EditRow {
  const destructive = isDestructive(edit);
  const base = {
    destructive, time: edit.startedAt,
    plateNo: edit.plateNo, customerName: edit.customerName,
    cause: eventLabel(edit, t),
  };
  if (!destructive) {
    const c = edit.changes.find(isDisplayChange) ?? edit.changes[0];
    return {
      ...base,
      what: c ? fieldLabel(c, t) : '',
      grossWeight: c && c.field === 'grossWeight' ? c.after || c.before : '',
      unit: '',
      extraItems: 0,
      amount: '',
    };
  }
  const rows = new Map<number, Record<string, string>>();
  for (const c of edit.changes) {
    if (c.row === null || c.before === '') continue;
    const b = rows.get(c.row) ?? {};
    b[c.field] = c.before;
    rows.set(c.row, b);
  }
  const ordered = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]);
  const first = ordered[0] ?? {};
  return {
    ...base,
    what: first.productName ?? '',
    grossWeight: first.grossWeight ?? '',
    unit: first.unit ?? '',
    extraItems: Math.max(0, ordered.length - 1),
    // ⚠️ 再計算しない。消える瞬間に控えた値だけを出す（口径違いで嘘の金額を出さないため）
    amount: edit.lostTotal ? String(edit.lostTotal) : '',
  };
}

/** 「何かが消えた」記録か。一覧の既定はこちらだけを出す */
export function isDestructive(edit: SlipEdit): boolean {
  return edit.changes.length > 1 || !!edit.kind;
}

/** 車号・顧客名・値そのもので絞り込む */
export function matchesQuery(edit: SlipEdit, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === '') return true;
  if (edit.label.toLowerCase().includes(q)) return true;
  return edit.changes.some(c =>
    c.before.toLowerCase().includes(q) || c.after.toLowerCase().includes(q));
}
