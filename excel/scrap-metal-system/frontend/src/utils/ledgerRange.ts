/**
 * 出納帳（/ledger）が「何を見ているか」を表す唯一の値。
 *
 * <p><b>なぜ要るのか</b>: 今まで `CashLedgerPage` は年・月の 2 つの state と
 * `dateFrom`/`dateTo` を毎回その場で計算していた。日モードを足すと
 * 「今は日か月か」「単日の日付は何か」まで同じ場所で管理することになり、
 * 判断が JSX 呼び出し側に散らばる（CLAUDE.md「並行窓口の作法」⑦）。
 * ここに 1 つの型へ集め、判断はすべて純関数として持つ。</p>
 *
 * <p><b>単日と単月を type で分けている</b>のは、`dateTo` の有無を
 * 呼び出し側に判断させないため。{@link ledgerApiArgs} が単日なら
 * `dateTo` を絶対に返さないことを型で保証する
 * — ここを間違えると出納帳の日次サマリーが範囲サマリーへ静かに落ち、
 * 繰越や「手元にあるはず」が理由も告げずに消える。</p>
 */

export type LedgerRange =
  | { mode: 'day'; dateFrom: string; dateTo: string }
  | { mode: 'month'; year: number; month: number; dateFrom: string; dateTo: string };

/** `YYYY-MM-DD` を厳密に読む。存在しない日（2026-02-30 等）は無効 */
function parseYmd(raw: string | null | undefined): { y: number; m: number; d: number } | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return { y, m: mo, d };
}

/** `YYYY-MM` を厳密に読む */
function parseYm(raw: string | null | undefined): { y: number; m: number } | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12 || y < 2000 || y > 2999) return null;
  return { y, m: mo };
}

function ymValue(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** その月の末日（`new Date(y, m, 0)` は「翌月0日」＝当月末） */
function lastDayOfMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function buildMonthRange(year: number, month: number): LedgerRange {
  return {
    mode: 'month',
    year,
    month,
    dateFrom: `${ymValue(year, month)}-01`,
    dateTo: `${ymValue(year, month)}-${String(lastDayOfMonth(year, month)).padStart(2, '0')}`,
  };
}

function buildDayRange(dateStr: string): LedgerRange {
  return { mode: 'day', dateFrom: dateStr, dateTo: dateStr };
}

/**
 * URL クエリから範囲を決める。
 *
 * <p>優先順位: `date`（日モード）＞ `ym`（月モード）＞ 両方無い/壊れている＝当月。
 * `date` が在れば `ym` は無視する — 呼び出し側が両方渡してくること自体は
 * 想定していないが、来ても迷わないようにするため。</p>
 */
export function parseLedgerRange(
  raw: { date?: string | null; ym?: string | null },
  today: string,
  /**
   * 期間が URL に無い（または壊れている）ときの既定。月次の査帳は従来どおり `'month'`、
   * /ledger の入口は「日＝今日」（大王 2026-10-09）。**明示した date/ym は常にそちらが勝つ**。
   */
  fallback: 'month' | 'day' = 'month'
): LedgerRange {
  const todayYmd = parseYmd(today);
  const fallbackYear = todayYmd?.y ?? new Date().getFullYear();
  const fallbackMonth = todayYmd?.m ?? new Date().getMonth() + 1;

  const day = parseYmd(raw.date);
  if (day) return buildDayRange(raw.date!.trim());

  const ym = parseYm(raw.ym);
  if (ym) return buildMonthRange(ym.y, ym.m);

  if (fallback === 'day' && todayYmd) return buildDayRange(today.trim());
  return buildMonthRange(fallbackYear, fallbackMonth);
}

/**
 * 範囲を URL クエリへ書き戻すときの値。
 *
 * <p>⚠️ <b>使わない方のキーは必ず `null` を返す</b>（＝ URL から削除する）。
 * 日モードで `ym` を消し忘れると、ブラウザの戻る/進みで `ym` だけが残り、
 * 「date と ym が同時に在る」状態を経由して表示モードが揺れる。</p>
 */
export function ledgerRangeParams(r: LedgerRange): { date: string | null; ym: string | null } {
  if (r.mode === 'day') return { date: r.dateFrom, ym: null };
  return { date: null, ym: ymValue(r.year, r.month) };
}

/** 月を今日より先へ進められるか（未来月には送らない） */
export function canShiftLedgerRange(r: LedgerRange, delta: -1 | 1, today: string): boolean {
  if (delta !== 1) return true;
  if (r.mode === 'day') {
    return r.dateFrom < today;
  }
  const t = parseYmd(today);
  if (!t) return true;
  return r.year < t.y || (r.year === t.y && r.month < t.m);
}

/**
 * 前/次へ送る。日モードは暦日、月モードは暦月で動く。
 * 未来方向は {@link canShiftLedgerRange} が false を返す境界で呼び出し側が止める想定
 * — ここ自体は境界を超えても計算する（表示側の無効化ボタンと二重で守る形。
 * today を引数に取らないのはそのため — 制限は canShiftLedgerRange の役目）。
 */
export function shiftLedgerRange(r: LedgerRange, delta: -1 | 1): LedgerRange {
  if (r.mode === 'day') {
    const p = parseYmd(r.dateFrom);
    if (!p) return r;
    const d = new Date(p.y, p.m - 1, p.d + delta);
    return buildDayRange(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    );
  }
  const d = new Date(r.year, r.month - 1 + delta, 1);
  return buildMonthRange(d.getFullYear(), d.getMonth() + 1);
}

/**
 * 月モード → 日モードへ切り替える。
 *
 * <p>⚠️ <b>今月を見ているときだけ「今日」、それ以外の月は「その月の末日」</b>。
 * 3 月の帳簿を眺めていて日モードへ切り替えたら 8 月へ飛ぶ、では
 * 読みかけの月がいきなり消える。</p>
 */
export function toLedgerDay(r: LedgerRange, today: string): LedgerRange {
  if (r.mode === 'day') return r;
  const t = parseYmd(today);
  const isCurrentMonth = !!t && t.y === r.year && t.m === r.month;
  if (isCurrentMonth) return buildDayRange(today);
  return buildDayRange(r.dateTo); // その月の末日（buildMonthRange が既に計算済み）
}

/** 日モード → 月モードへ切り替える。単日が属する月を開く */
export function toLedgerMonth(r: LedgerRange): LedgerRange {
  if (r.mode === 'month') return r;
  const p = parseYmd(r.dateFrom);
  if (!p) {
    const now = new Date();
    return buildMonthRange(now.getFullYear(), now.getMonth() + 1);
  }
  return buildMonthRange(p.y, p.m);
}

/** 環比（前期間）の `dateFrom`/`dateTo`。日は前日、月は前月 */
export function previousLedgerRange(r: LedgerRange): { dateFrom: string; dateTo: string } {
  if (r.mode === 'day') {
    const p = parseYmd(r.dateFrom)!;
    const d = new Date(p.y, p.m - 1, p.d - 1);
    const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { dateFrom: s, dateTo: s };
  }
  const d = new Date(r.year, r.month - 2, 1);
  const prev = buildMonthRange(d.getFullYear(), d.getMonth() + 1);
  return { dateFrom: prev.dateFrom, dateTo: prev.dateTo };
}

/**
 * 同比（前年同期間）の `dateFrom`/`dateTo`。
 *
 * <p>今のところ呼び出し側は使わない（本番データが 5.5 か月分しか無く、
 * 2026-09-01 の生産リセットで前年同月が存在しないため）。将来データが
 * 積み上がったときのために計算だけ用意しておく。</p>
 */
export function sameRangeLastYear(r: LedgerRange): { dateFrom: string; dateTo: string } {
  if (r.mode === 'day') {
    const p = parseYmd(r.dateFrom)!;
    const d = new Date(p.y - 1, p.m - 1, p.d);
    const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { dateFrom: s, dateTo: s };
  }
  const prev = buildMonthRange(r.year - 1, r.month);
  return { dateFrom: prev.dateFrom, dateTo: prev.dateTo };
}

/**
 * 範囲の末端から遡った `days` 日間。曜日別統計・90 日推移に使う。
 *
 * <p>⚠️ 基準は<b>範囲の末端</b>であって today ではない。3 月の帳簿を見ているときの
 * 「曜日の癖」は 1〜3 月の実績であるべきで、6〜8 月（today 側の直近 90 日）を
 * 混ぜてはいけない。</p>
 */
export function rollingWindow(r: LedgerRange, days: number): { dateFrom: string; dateTo: string } {
  const end = parseYmd(r.dateTo)!;
  const endDate = new Date(end.y, end.m - 1, end.d);
  const startDate = new Date(endDate);
  startDate.setDate(startDate.getDate() - (days - 1));
  const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { dateFrom: fmt(startDate), dateTo: fmt(endDate) };
}

/**
 * 後端 API（`cashApi.getLedgerEntries` / `getDailySummary`）へ渡す引数。
 *
 * <p>★このモジュールで最も事故りやすい 1 関数。単日モードで `dateTo` を
 * 一緒に渡すと、後端は「範囲モード」と判定し `getRangeSummary` へ落ちる —
 * そちらは `openingBalance`/`cashCount`/`prevCloseWarning` を返さない。
 * エラーにも空白にもならず、ただ毎日「基準がありません」になる
 * （その状態自体は合法なので気づけない）。だから単日は
 * <b>`dateTo` を絶対に含めない</b>（`undefined` であって空文字でもない）。</p>
 */
export function ledgerApiArgs(r: LedgerRange): { date: string; dateTo?: string } {
  if (r.mode === 'day') return { date: r.dateFrom };
  return { date: r.dateFrom, dateTo: r.dateTo };
}

/** 見出しに出す「今月かどうか」。次へボタンの disabled 判定にも使う */
export function isCurrentLedgerMonth(r: LedgerRange, today: string): boolean {
  const t = parseYmd(today);
  if (!t) return false;
  if (r.mode === 'day') return false;
  return r.year === t.y && r.month === t.m;
}
