/**
 * 出納帳テーブルの列構成。
 *
 * <p>このページには描画層のテストが無い（jsdom / @testing-library を入れない方針）。
 * そのため「列を触ったら何かが赤くなる」形の守りが作れない。せめて<b>守るべき並び順の
 * 契約だけ</b>をここへ純関数として出し、vitest で固定する。</p>
 *
 * <p><b>限界を正直に書いておく</b>: このモジュールが実際に画面を支配しているのは
 * <b>列幅（{@link LedgerColumnDef.width}）と colSpan（{@link ledgerColSpan}）</b>だけで、
 * thead / tbody のセルの並び自体は JSX 側に手で書かれている。
 * ここのテストが緑でも JSX の並びが違っていれば画面は壊れる。
 * <b>列を足す・消す・入れ替えるときは、この配列と JSX の両方を同時に直すこと。</b></p>
 */

/** 出納帳テーブルの列 ID。JSX の thead / tbody と<b>同じ順序</b>で並べる */
export type LedgerColumnId =
  | 'daySeq'
  | 'entryDate'
  | 'slipNo'
  | 'customerName'
  | 'plateNo'
  | 'paymentMethod'
  | 'amount'
  | 'runningTotal'
  | 'operatorName'
  | 'confirmedAt';

export interface LedgerColumnDef {
  id: LedgerColumnId;
  /** 画面に出す見出し */
  label: string;
  /** Tailwind の幅クラス。省略＝残り幅を吸う（顧客名だけ） */
  width?: string;
  align: 'left' | 'right' | 'center';
  /** 期間表示のときだけ出す列 */
  rangeOnly?: boolean;
  /** この断点未満では隠す（`hidden xl:table-cell` 相当） */
  hideBelow?: 'xl';
}

/**
 * 列の定義。<b>並び順そのものが契約</b>（下のテストが固定している）。
 *
 * 幅の合計は単日で 728px。1440 の画面・サイドバー展開時に日中段が持てるのは 1184px
 * なので、顧客名に 456px 残る = 横スクロールしない。
 * 期間表示は日付 (w-24) が増えて 824px、顧客名 360px。
 */
export const LEDGER_COLUMNS: readonly LedgerColumnDef[] = [
  // この表の行番号。大王の裁定（2026-08-09）「飛んでも欠けてもいけない」。
  // 後端の daySeq（その日の何枚目の伝票か）は記帳していない伝票も採番するので、
  // 印刷済み未記帳が1枚あるだけで出納帳の番号が 1,2,4 と飛んでいた。
  // 取引履歴の「当日 N 件目」とは**別物**なので、ラベルも別にする（`#` と `当日 N 件目`）。
  { id: 'daySeq', label: '#', width: 'w-10', align: 'center' },
  { id: 'entryDate', label: '日付', width: 'w-24', align: 'left', rangeOnly: true },
  { id: 'slipNo', label: '伝票No', width: 'w-20', align: 'left' },
  // 幅指定なし＝残りを全部吸う。初回バッジもこのセルに同居する。
  //
  // **摘要 = 顧客名 + 品目**。大王が何年も使ってきた実物の出納帳がこの形で、
  // 一行で「誰から何を買ったか」が読めるのが要点（それが無いと品目を見るのに
  // 行ごとにモーダルを開くことになり、1日50〜90回になる）。
  // id は customerName のまま — 表頭のソートは顧客名で行う（品目込みの文字列で
  // 並べても意味が無い）。折り返しを許すので行高は可変。
  { id: 'customerName', label: '摘　要', align: 'left' },
  { id: 'plateNo', label: '車号', width: 'w-28', align: 'left' },
  // ↓ この 2 つは隣り合っていなければならない（下のテストが固定）
  { id: 'paymentMethod', label: '支払', width: 'w-16', align: 'left' },
  // 呼び名は大王の帳簿に合わせる。「貸方 = 客に渡した金額」「差引残高 = 会社から出た累計」。
  // 借方（客が金を出す）は仕入では構造的に常に空なので画面には置かない — CSV は帳簿どおり持つ。
  { id: 'amount', label: '貸方金額', width: 'w-32', align: 'right' },
  { id: 'runningTotal', label: '差引残高', width: 'w-32', align: 'right' },
  // 直下の担当者別集計が同じ情報を持つので、狭い画面では譲る
  { id: 'operatorName', label: '担当者', width: 'w-24', align: 'left', hideBelow: 'xl' },
  { id: 'confirmedAt', label: '時刻', width: 'w-20', align: 'left' },
] as const;

/* ========================================================================
 *  表の見出し（日付）
 * ===================================================================== */

/**
 * 曜日は自前で持つ。
 *
 * <p>`toLocaleDateString('ja-JP', {weekday:'short'})` は Node の ICU ビルドによって
 * `(金)` と `金` が揺れる。vitest で文字列を固定できなくなるので使わない。</p>
 */
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'] as const;

/** `YYYY-MM-DD` を厳密に読む。壊れた入力は null（見出しは「出納帳」だけになる） */
function parseYmd(raw?: string | null): Date | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const [, y, mo, d] = m;
  const date = new Date(Number(y), Number(mo) - 1, Number(d));
  // 2026-02-31 のような「形は正しいが存在しない日」を弾く
  if (date.getFullYear() !== Number(y) || date.getMonth() !== Number(mo) - 1 || date.getDate() !== Number(d)) {
    return null;
  }
  return date;
}

/**
 * 表の見出しに出す日付つきタイトル。
 *
 * <p><b>なぜ要るのか</b>: 大王「出納帳テーブルの時刻も不対、没有年月日啊」。
 * 単日モードでは行の時刻が HH:mm しか無く、日付は画面上部の日付ピッカーにしか無い。
 * そして<b>全画面表示にするとその上部が全部隠れる</b> — つまり画面のどこにも
 * 日付が無くなる。昨日の帳簿を開いたまま全画面にすると今日と見分けが付かない。
 * （この穴は 2026-08-08 に自分が追加した全画面機能が作った）</p>
 *
 * <p><b>行には日付を足さない。</b> 1日60〜90行に同じ値を書くのは列幅の無駄で、
 * 帳簿の作法も「見出しに1回」。期間表示では日付グループの見出しが既にその役をしている。</p>
 */
export function formatLedgerTitle(dateFrom?: string | null, dateTo?: string | null): string {
  const from = parseYmd(dateFrom);
  if (!from) return '出納帳';

  const fromLabel = `${from.getFullYear()}年${from.getMonth() + 1}月${from.getDate()}日(${WEEKDAYS[from.getDay()]})`;

  // 単日（範囲へ切り替えた直後は dateTo が空になる瞬間がある → 「〜」で開いたままを示す）
  if (dateTo === undefined || dateTo === null) return `出納帳 ${fromLabel}`;
  if (dateTo.trim() === '') return `出納帳 ${from.getFullYear()}/${from.getMonth() + 1}/${from.getDate()}〜`;

  const to = parseYmd(dateTo);
  if (!to) return `出納帳 ${fromLabel}`;
  if (dateFrom === dateTo) return `出納帳 ${fromLabel}`;

  // 年をまたぐときだけ両側に年を出す（同年なら右側の年は読む値打ちが無い）
  if (from.getFullYear() !== to.getFullYear()) {
    return `出納帳 ${from.getFullYear()}/${from.getMonth() + 1}/${from.getDate()}〜${to.getFullYear()}/${to.getMonth() + 1}/${to.getDate()}`;
  }
  return `出納帳 ${from.getMonth() + 1}/${from.getDate()}〜${to.getMonth() + 1}/${to.getDate()}`;
}

/** その表示モードで実際に出る列 */
export function visibleLedgerColumns(isRangeMode: boolean): LedgerColumnDef[] {
  return LEDGER_COLUMNS.filter((c) => (c.rangeOnly ? isRangeMode : true));
}

/**
 * 列幅の Tailwind クラス。JSX の `<th>` はここから取る
 * — 幅が JSX に散らばっていると、上の合計テストが実物を守らなくなる。
 */
export function ledgerColWidth(id: LedgerColumnId): string {
  return LEDGER_COLUMNS.find((c) => c.id === id)?.width ?? '';
}

/**
 * 見出しの文言。JSX の `<th>` はここから取ること。
 *
 * <p>以前は文言が JSX に手書きされていて、この配列の label と<b>二重定義</b>だった。
 * 実際「摘要 / 貸方金額 / 差引残高」へ改名したとき、定義だけ変わって画面は
 * 「顧客名 / 金額 / 現金累計」のままだった（テストは定義を見ているので緑）。
 * 呼び名は大王の帳簿と揃える約束なので、出どころを 1 つにする。</p>
 */
export function ledgerColLabel(id: LedgerColumnId): string {
  return LEDGER_COLUMNS.find((c) => c.id === id)?.label ?? '';
}

/** 狭い画面で隠す列に付けるクラス（隠さない列は空文字） */
export function ledgerColHideClass(id: LedgerColumnId): string {
  return LEDGER_COLUMNS.find((c) => c.id === id)?.hideBelow === 'xl' ? 'hidden xl:table-cell' : '';
}

/**
 * 期間表示の日付グループ見出し行が跨ぐ列数。
 *
 * <p>直書きの colSpan={12} が列数変更に取り残されて、見出し行だけ幅が壊れる —
 * という事故を防ぐためにここから取る。`hideBelow` で隠れる列も
 * DOM 上は存在する（display:none）ので数に入れる。</p>
 */
export function ledgerColSpan(isRangeMode: boolean): number {
  return visibleLedgerColumns(isRangeMode).length;
}

/**
 * 時間軸のソートキーか（confirmedAt=時刻 / entryDate=日付）。
 *
 * <p>「累計が読めるか」（{@link isRunningTotalMeaningful}）と「グループの並びが
 * dir に追従するか」（`CashManagementPage.tsx` の `dateGroups`）は、どちらも
 * この同じ事実の上に立つ判断なので、出どころを1つにする — 別々に
 * `key === 'confirmedAt' || key === 'entryDate'` を書くと、将来3つ目の時間軸キーが
 * 増えたときに片方だけ直し忘れる（このリポジトリで繰り返し起きている事故の形）。</p>
 */
export function isLedgerTimeAxisKey(sortKey: string): boolean {
  return sortKey === 'confirmedAt' || sortKey === 'entryDate';
}

/**
 * 「現金累計」列が意味を持つソート順かどうか。
 *
 * <p>累計は確認時刻の昇順に現金行だけを足したもの（`buildLedgerRunningTotals`）。
 * 金額順や顧客名順に並べ替えると、値そのものは正しいまま<b>画面上では
 * 増えたり減ったりする無意味な数列に見える</b>ため、その並びのときは列を全部「—」にする
 * （裁定 179・2026-10-30 大王問答卡。以前は淡くするだけで数字は残していた）。</p>
 *
 * <p>時間軸（confirmedAt / entryDate）に沿っている限りは<b>向きに関係なく読める</b>
 * （大王の裁定 2026-08-21・既定が desc に変わったのに合わせて改定）。
 * 累計は同じ時間軸で計算された確定値であり、desc はその同じ軸を逆向きに歩くだけ —
 * 隣接する行の差分は常に「1行分の金額」のままで、増減がランダムに見えることはない。
 * 変わるのは<b>照合の基準点</b>だけ：asc なら「最終行＝当日合計」、desc なら
 * 「最上行＝当日合計」。これに対し amount/customerName など時間と無関係な軸で
 * 並べ替えたときは、隣接行が時間軸上の隣接行ではないため、累計が本当にランダムな
 * 増減に見える。この違いこそが「意味があるか」の本質で、向きとは無関係。</p>
 */
export function isRunningTotalMeaningful(
  sortKey: string,
  // 向きは判定に使わない（上のJSDoc参照）。呼び出し側のシグネチャ互換のため引数は残す
  _sortDir: 'asc' | 'desc',
  isSearching = false
): boolean {
  // 検索で行を絞ると、累計（絞る前の全行から作る「その日の事実」）と表示行が
  // 噛み合わなくなる。値は正しいまま飛び飛びに見えるので、絞っている間は列を「—」にする（裁定 179）。
  if (isSearching) return false;
  return isLedgerTimeAxisKey(sortKey);
}

/**
 * 差引残高の 1 マスに出す数（null なら「—」）。非現金の行（累計が null）と、
 * 累計が読めない並び・検索中（{@link isRunningTotalMeaningful} が false）は「—」（裁定 179）。
 */
export function ledgerRunningCellValue(running: number | null | undefined, meaningful: boolean): number | null {
  if (!meaningful || running == null) return null;
  return running;
}

/* ========================================================================
 *  並び替え（B-3/B-4）
 *
 *  ページ側には localStorage の読み書き（I/O）だけを残し、判断はすべてここに置く。
 *  vitest は node 環境（jsdom なし）なので、こうしておけば storage を差す儀式なしで
 *  全分岐をテストできる。
 * ===================================================================== */

import { paymentMethodSortRank } from './payables';
import type { CashLedgerEntry } from '../types';

export type LedgerSortKey =
  | 'entryDate'
  | 'slipNo'
  | 'customerName'
  | 'plateNo'
  | 'paymentMethod'
  | 'amount'
  | 'operatorName'
  | 'confirmedAt';

export interface LedgerSortState {
  key: LedgerSortKey;
  dir: 'asc' | 'desc';
}

/**
 * 既定 = 時刻の降順（最新が最上段。大王の裁定 2026-08-21）。
 * 累計の値そのものは向きに関係なく正しい（`isRunningTotalMeaningful` 参照）が、
 * 検算の基準点は「最上行 = 当日合計」に変わる（asc 時代は「最終行」だった）。
 */
export const LEDGER_DEFAULT_SORT: LedgerSortState = { key: 'confirmedAt', dir: 'desc' };

/** 並びの記憶キー。形を変えるときは v2 へ上げて旧値は黙って捨てる */
export const LEDGER_SORT_STORAGE_KEY = 'cash-ledger-sort-v1';

const LEDGER_SORT_KEYS: readonly string[] = [
  'entryDate',
  'slipNo',
  'customerName',
  'plateNo',
  'paymentMethod',
  'amount',
  'operatorName',
  'confirmedAt',
];

/**
 * 記憶した並びを読む。壊れた値（null / 空 / 壊れ JSON / 未知キー / 未知 dir / 配列 / 数値）は
 * <b>全部黙って既定へ</b> — 起動時に例外で白くなるくらいなら既定で開く方がよい。
 */
export function parseLedgerSort(raw: string | null | undefined): LedgerSortState {
  if (!raw) return LEDGER_DEFAULT_SORT;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return LEDGER_DEFAULT_SORT;
    const key = (v as Record<string, unknown>).key;
    const dir = (v as Record<string, unknown>).dir;
    if (typeof key !== 'string' || !LEDGER_SORT_KEYS.includes(key)) return LEDGER_DEFAULT_SORT;
    if (dir !== 'asc' && dir !== 'desc') return LEDGER_DEFAULT_SORT;
    return { key: key as LedgerSortKey, dir };
  } catch {
    return LEDGER_DEFAULT_SORT;
  }
}

export function serializeLedgerSort(state: LedgerSortState): string {
  return JSON.stringify({ key: state.key, dir: state.dir });
}

/**
 * 表示時の解決。<b>state は書き換えない。</b>
 *
 * <p>entryDate は範囲表示にしか列が無い。単日でこの並びが記憶されていると、
 * 矢印もクリック対象も無い状態で固まる（記憶があるとリロード後もそこから始まる）。
 * 描画時にここで既定へ落とせば、「範囲で日付順 → 単日（時刻降順=最新が最上段に落ちる）→
 * 範囲へ戻る（日付順が戻る）」が state を触らずに成立する。</p>
 */
export function resolveLedgerSort(state: LedgerSortState, isRangeMode: boolean): LedgerSortState {
  if (!isRangeMode && state.key === 'entryDate') return LEDGER_DEFAULT_SORT;
  return state;
}

/** 出納帳の行の並び替え。ページから移した純関数（テストで守るため） */
export function sortLedger(
  entries: readonly CashLedgerEntry[],
  key: LedgerSortKey,
  dir: 'asc' | 'desc'
): CashLedgerEntry[] {
  return [...entries].sort((a, b) => {
    let cmp = 0;
    switch (key) {
      case 'entryDate': {
        const d = (a.entryDate || '').localeCompare(b.entryDate || '');
        if (d !== 0) {
          cmp = d;
          break;
        }
        // 同じ日の中も dir に追従する（大王の裁定 2026-08-21・既定desc化に合わせて改定）。
        // 以前はここを向きに関係なく常に昇順に固定していたが、それだと「グループの並びだけ
        // 新しい順、グループの中は相変わらず古い順」という非対称が生まれる。
        const t = (a.confirmedAt || '').localeCompare(b.confirmedAt || '');
        return dir === 'asc' ? t : -t;
      }
      case 'slipNo':
        cmp = (a.slipNo ?? 0) - (b.slipNo ?? 0);
        break;
      case 'amount':
        cmp = (a.amount ?? 0) - (b.amount ?? 0);
        break;
      case 'customerName':
        cmp = (a.customerName || '').localeCompare(b.customerName || '');
        break;
      case 'plateNo':
        cmp = (a.plateNo || '').localeCompare(b.plateNo || '');
        break;
      case 'paymentMethod':
        // 昇順で 月結→振込→現金。既定 dir が asc なので、1クリックで非現金だけ上に集まる
        cmp = paymentMethodSortRank(a.paymentMethod) - paymentMethodSortRank(b.paymentMethod);
        break;
      case 'operatorName':
        cmp = (a.operatorName || '').localeCompare(b.operatorName || '');
        break;
      case 'confirmedAt':
        cmp = (a.confirmedAt || '').localeCompare(b.confirmedAt || '');
        break;
    }
    return dir === 'asc' ? cmp : -cmp;
  });
}

/** 出納帳の検索。ページから移した純関数（テストで守るため） */
export function filterLedger(
  entries: CashLedgerEntry[],
  query: string,
  /** 品目（摘要の後半＝`itemSummary`）も探すか。/ledger 改版だけが true（裁定 178〔仮番〕「伝票No・お名前・車番・品目」）。
      既定 false — /cash/old の表（LedgerTab）は今までどおり 3 項目だけ */
  opts: { includeItems?: boolean } = {}
): CashLedgerEntry[] {
  if (!query.trim()) return entries;
  const q = query.trim().toLowerCase();
  return entries.filter(
    (e) =>
      String(e.slipNo).includes(q) ||
      (e.customerName || '').toLowerCase().includes(q) ||
      (e.plateNo || '').toLowerCase().includes(q) ||
      (opts.includeItems === true && (e.itemSummary || '').toLowerCase().includes(q))
  );
}
