import type { TranslationKey } from '../i18n';
import { mergeColumnOrder } from './columnOrder';

/**
 * 取引履歴の列。<b>どの幅でどれを出すか</b>の唯一の出どころ。
 *
 * <h3>直したもの（2026-09-16）</h3>
 * <p>表は `min-w-[1400px]` の固定幅で、はみ出したぶんは横スクロールに送っていた。
 * 実測: 固定列の合計 1064px に対し、1440 の画面で使える幅は
 * 1440 − 208（サイドバー `w-52`）− 48（`md:px-6`）= <b>1184px</b>。
 * つまり右の 216px が画面の外にあり、<b>「画像」列は丸ごと見えなかった</b>
 * （大王が「写真の機能が無くなった」と言った直接の原因。機能は在って、画面の外に居た）。</p>
 *
 * <p>直し方は「横に詰める」ではなく<b>出す列を幅に合わせて減らす</b>。
 * 取引回数と顧客区分は顧客セルの中へ畳んだので、列としては既定で出さない。</p>
 */
export interface HistoryColumnDef {
  id: string;
  labelKey: TranslationKey;
  /** Tailwind の幅クラス。空 = 残り幅を吸う（顧客セル） */
  width: string;
  align: 'left' | 'right' | 'center';
  /**
   * 表示の段階。
   * 1 = どの幅でも出す / 2 = 1280 以上 / 3 = 1440 以上 / 4 = 手で開いたときだけ
   */
  tier: 1 | 2 | 3 | 4;
  /** 端に貼り付けて横スクロールしても消えない列（並べ替えの対象外・閉じさせない） */
  pinned?: 'left' | 'right';
  /**
   * 左に貼り付けた列の<b>固定幅（px）</b>。右隣の貼り付け列の `left` を積み上げるのに要る。
   *
   * <p>⚠️ 左の貼り付け列が 2 本以上あるとき、<b>最後の 1 本以外は必ず持つこと</b>
   * （`pinnedLeftOffsets` が投げる）。幅が決まっていない列の右に貼ると、
   * 横スクロールした瞬間に 2 本が重なって伝票番号が顧客の下に隠れる。</p>
   */
  fixedWidthPx?: number;
}

/**
 * 取引履歴の列（正本）。ページはこれを読むだけ。
 *
 * <p>取引回数と顧客区分は<b>顧客セルの中へ畳んだ</b>ので、列としては既定で出さない
 * （顧客区分は税務の突き合わせで要る日があるので、手で開ける側に残す）。</p>
 */
/** 伝票No 列の固定幅。6 桁の番号（等幅 11px）＋左右余白＋並べ替え矢印が 1 行に収まる幅 */
export const SLIP_NO_COLUMN_PX = 76;

/**
 * 証件列の固定幅。小図 52px ＋ 左右 6px（`px-1.5`）＝ 64px（草稿 v8 の 64px・規格 §2.6.1 の既定幅）。
 * 小図は 52×34 の `object-fit: contain`。
 */
export const ID_DOCUMENT_COLUMN_PX = 64;

export const HISTORY_COLUMNS: HistoryColumnDef[] = [
  // ── 左に貼り付ける（横スクロールしても消えない・閉じさせない） ──
  // 伝票No は<b>いちばん左</b>（2026-10-10 大王「交易履历页面怎么没有订单番号啊…应该是把番号放在最左边」・
  // 草稿 v8 で承認済みの並び）。以前は段階 3（器 1300px 以上）でしか出さず、
  // 大王の画面（器 ≈1255px）では一覧のどこにも番号が無かった。
  // 幅は固定（右隣の顧客を貼り付ける `left` を積むため）。テスト印は番号の下の段へ回して幅を守る。
  { id: 'slipNo', labelKey: 'history.column.number', width: '', align: 'left', tier: 1, pinned: 'left', fixedWidthPx: SLIP_NO_COLUMN_PX },
  // 証件はその<b>すぐ右</b>（2026-10-10 大王 Q-20261010-02「伝票No の後ろの列に、この伝票で使った
  // 客の証件の絵。有れば出す、無ければ空」・同日「这要命啊」）。草稿 v8 の並び（伝票No → 証件 → 顧客）。
  // 規格 §2.6.1 は「手で閉じられる」だが、いまの列の仕組みでは左の貼り付け＝閉じさせない列になる
  // （伝票No と並べて横スクロールでも消さないため）。列の作り直し（規格 §4.2）で手で閉じられる形へ移す。
  { id: 'idDocument', labelKey: 'history.header.idDocument', width: '', align: 'center', tier: 1, pinned: 'left', fixedWidthPx: ID_DOCUMENT_COLUMN_PX },
  { id: 'customerName', labelKey: 'history.column.customer', width: '', align: 'left', tier: 1, pinned: 'left' },

  // ── 真ん中（並べ替え・段階つき） ──
  { id: 'plateNo', labelKey: 'history.column.plate', width: 'w-20', align: 'left', tier: 1 },
  { id: 'transactionDate', labelKey: 'history.column.dateTime', width: 'w-28', align: 'left', tier: 1 },
  { id: 'totalAmount', labelKey: 'history.column.total', width: 'w-28', align: 'right', tier: 1 },
  { id: 'status', labelKey: 'history.column.status', width: 'w-20', align: 'center', tier: 1 },
  // 取引区分は独立した列。以前は顧客名セルの中の橙色バッジだけで、34 枚並ぶと
  // 「どれが売りか」が読み取れなかった（バッジは売りのときしか出ないため、
  // 仕入は「何も無い」という消極的な表示になっていた）。
  { id: 'slipType', labelKey: 'history.column.type', width: 'w-20', align: 'center', tier: 1 },
  // 伝票の写真（V73）。撮ってあるかどうかが一覧で分かるのが要点なので、
  // 詳細を開かないと見えない置き方にはしない。並べ替えはできないので
  // SLIP_SORTABLE_KEYS には入れない（押しても動かない矢印になる）
  { id: 'photos', labelKey: 'history.column.images', width: 'w-16', align: 'center', tier: 2 },
  { id: 'operatorName', labelKey: 'history.column.operator', width: 'w-24', align: 'left', tier: 3 },
  // 顧客区分（法人/個人事業主/個人）。顧客セルの札と同じ事実なので既定では出さない。
  { id: 'customerCategory', labelKey: 'history.column.customerCategory', width: 'w-24', align: 'center', tier: 4 },

  // ── 右に貼り付ける ──
  { id: 'actions', labelKey: 'history.column.actions', width: 'w-24', align: 'center', tier: 1, pinned: 'right' },
];

/** 先頭の選択チェック列の幅（`w-10`）。左の貼り付け列はこの右から積む */
export const SELECT_COLUMN_PX = 40;

/**
 * 左に貼り付けた列それぞれの `left`（px）。並びは `defs` の順のまま。
 *
 * <p>2026-10-10 大王「交易履历页面怎么没有订单番号啊…应该是把番号放在最左边」で
 * 伝票No を顧客の左へ貼り付けたため、左の貼り付けが 1 本から 2 本になった。
 * 以前は全部 `left-10` 決め打ちで、2 本目が 1 本目の上に重なる形だった。</p>
 */
export function pinnedLeftOffsets(defs: readonly HistoryColumnDef[]): Map<string, number> {
  const left = defs.filter((d) => d.pinned === 'left');
  const out = new Map<string, number>();
  let offset = SELECT_COLUMN_PX;
  left.forEach((def, index) => {
    out.set(def.id, offset);
    if (index === left.length - 1) return;
    if (def.fixedWidthPx == null) {
      throw new Error(`左に貼り付けた列 ${def.id} に fixedWidthPx が無い（右隣が重なる）`);
    }
    offset += def.fixedWidthPx;
  });
  return out;
}

/**
 * 並べ替えできる列の順で、`id` を 1 つ前（-1）／後ろ（+1）へ動かす。
 * 端なら何もしない（同じ配列を返す ＝ 保存もしない目印）。
 *
 * <p>見出しを掴んで引きずる並べ替えは前から在るが、<b>引きずれると気付かない</b>・
 * キーボードでは動かせない。「列」の窓に ↑↓ を置いて同じ順序を動かす。</p>
 */
export function moveColumn(order: readonly string[], id: string, delta: -1 | 1): readonly string[] {
  const from = order.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return order;
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

export type ViewportTier = 1 | 2 | 3;

/**
 * 段階の境目。<b>実ブラウザで測った列幅の合計</b>から決めてある（2026-09-16）。
 *
 * <p>測った値（1440 画面・日本語）: 選択 40 / 顧客 可変・下限 284 / 車号 87 /
 * 日時 117 / 取引区分 117 / 合計 117 / 状態 87 / 操作 166 → <b>段階 1 で 1015px</b>。
 * そこへ 画像 67 を足すと 1082、伝票No 87 と 入力者 117 まで足すと 1286。</p>
 *
 * <p>⚠️ <b>`window.innerWidth` から引き算で推定しない。</b> 最初そうしたが、
 * サイドバーは畳んだ幅 56px で常駐して<b>指した時だけ広がる</b>ので、
 * 208px を引く見積りは 150px も外れていた（1280 の画面で段階 2 に上げられるのに
 * 段階 1 まで落ちていた）。表を入れる器の幅を<b>実際に測る</b>。</p>
 */
// 2026-10-10 再実測: 伝票No（76px）が段階 1 へ入ったので、画像列まで入る下限は 1104px
// （器 1100 で 4px はみ出し、画像列が右の「操作」の下へ潜った）。
// 同日、証件列（固定 64px・貼り付け）を足したので下限は 1104 + 64 = <b>1168px</b>（計算。実ブラウザでは未測）。
// 境目は 1172 —— 1280 の画面（器 1174）を段階 2 に残す（＝画像列を消さない）ため、
// 以前の 11px の余裕は取れず、器 1174 で残りは 6px しかない。
// 1280 で画像列が「操作」の下へ潜るのを実測したら、1180 へ上げて 1280 では画像列を畳む（手で開ける）。
export const TIER_2_MIN_WIDTH = 1172;
// 段階 3（入力者まで）の下限は 1104 + 入力者 117 + 証件 64 ≒ 1285px（計算）。1300 のままで足りる
//（1440 の画面＝器 1334 は段階 3 のまま）。
export const TIER_3_MIN_WIDTH = 1300;

export function viewportTier(availableWidth: number): ViewportTier {
  if (availableWidth >= TIER_3_MIN_WIDTH) return 3;
  if (availableWidth >= TIER_2_MIN_WIDTH) return 2;
  return 1;
}

export interface ColumnPrefs {
  /** 既定では出ない列を、人が明示的に開いた */
  show: string[];
  /** 既定では出る列を、人が明示的に閉じた */
  hide: string[];
}

export const EMPTY_COLUMN_PREFS: ColumnPrefs = { show: [], hide: [] };

/** 壊れた保存値は「指定なし」に倒す（表示だけ通して落ちるより、既定に戻るほうが直せる） */
export function parseColumnPrefs(raw: unknown): ColumnPrefs {
  if (!raw || typeof raw !== 'object') return EMPTY_COLUMN_PREFS;
  const obj = raw as Record<string, unknown>;
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return { show: list(obj.show), hide: list(obj.hide) };
}

/**
 * いま描く列 id の集合。
 *
 * <p>⚠️ <b>貼り付けた列（伝票No・顧客・操作）は閉じさせない。</b> 伝票No と顧客が消えたら
 * どの取引か分からず、操作が消えたら行から何もできない —— 「護りには出口を」の逆で、
 * <b>出口そのものを閉じられる設定</b>を作らない。</p>
 *
 * <p>段階 1 の列（車号・日時・合計・状態・区分）は<b>既定で出すが、人が閉じてよい</b>。
 * 2026-10-10 大王「可自定义显示列」。以前は段階 1 も閉じさせなかったので、
 * 「列」の窓には写真・入力者など 4 本しか出ず、自分で選べる感じが無かった。</p>
 */
export function visibleColumnIds(
  defs: readonly HistoryColumnDef[],
  tier: ViewportTier,
  prefs: ColumnPrefs = EMPTY_COLUMN_PREFS,
): Set<string> {
  const known = new Set(defs.map((d) => d.id));
  const show = new Set(prefs.show.filter((id) => known.has(id)));
  const hide = new Set(prefs.hide.filter((id) => known.has(id)));
  const out = new Set<string>();
  for (const def of defs) {
    if (def.pinned != null) {
      out.add(def.id);
      continue;
    }
    if (show.has(def.id)) {
      out.add(def.id);
      continue;
    }
    if (hide.has(def.id)) continue;
    if (def.tier <= tier) out.add(def.id);
  }
  return out;
}

/** 手で開け閉めできる列（＝「列」の窓に出す候補）。貼り付けた列だけ出さない */
export function togglableColumns(defs: readonly HistoryColumnDef[]): HistoryColumnDef[] {
  return defs.filter((d) => d.pinned == null);
}

/**
 * 保存してある並び順を、貼り付けた列を除いた<b>真ん中の列</b>にだけ適用する。
 *
 * <p>既存の `th-column-order` には `customerName` や `actions` も入っているが、
 * それらは端に貼り付いたので並べ替えの対象から外れる。`mergeColumnOrder` が
 * 「知らない id は捨てる／新しい列は既定の位置へ挿す」を既に引き受けているので、
 * 古い保存値のまま持ち込んでも並びは壊れない。</p>
 */
export function splitPinnedOrder(
  saved: unknown,
  defs: readonly HistoryColumnDef[],
): { left: string[]; middle: string[]; right: string[] } {
  const left = defs.filter((d) => d.pinned === 'left').map((d) => d.id);
  const right = defs.filter((d) => d.pinned === 'right').map((d) => d.id);
  const middleDefined = defs.filter((d) => d.pinned == null).map((d) => d.id);
  const savedIds = Array.isArray(saved)
    ? saved.filter((x): x is string => typeof x === 'string')
    : [];
  return { left, middle: mergeColumnOrder(savedIds, middleDefined), right };
}
