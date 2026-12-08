/**
 * 表の中身を rows に差し替える —— 中身が同じなら 1 セルも書かない・変わったところだけ 1 回で書く・書く間は再計算を止める。
 *
 * 11-23 Mac 実測（9007 行の名簿）: 旧版は毎回「全行を消して rows.add で足し直す」だった。客 1 人の updated_at が
 * 変わっただけで 5 秒の拉回が名簿を丸ごと書き直し、3.5 秒 CPU 97%。3 台の Excel が同時に同じことをする。
 * 台帳の行ごとの式（COUNTIF/XLOOKUP が tblCustomers を読む）も毎回全部計算し直しになる。
 *
 * 比べるのは「セルに見えている文字」（String(値)）。数字と文字の違いで等しいものを違うと見ても、余分に書くだけで
 * 中身は必ず rows になる（安全側）。等しくないものを等しいと見ることはない。
 * 覚え（memo）はこのセッションで最後に書いた／読んだ中身。工作簿の行数が覚えと違えば読み直す。
 */
export type Cell = string | number;
/** 表名 → 行ごとの文字キー */
export type Memo = Map<string, string[]>;
const sessionMemo: Memo = new Map();

const keyOf = (ignore: readonly number[]) => (r: readonly unknown[]) =>
  r.map((v, j) => (v == null || ignore.includes(j) ? '' : String(v))).join('\u0001');

/**
 * @param ignore 比べない列（0 始まり）。品目の「取得時刻」は拉回のたびに変わるが中身ではない → それだけ違う行は書かない
 *   （#1690 後⑤: 64 行と台帳の「単価時点」が毎回計算し直しになっていた）。違う行を書くときはその列も rows の値で書く
 * @returns 書いた（足した分も含む）行数。0 = 何も書いていない
 */
export async function replaceTableRows(ctx: Excel.RequestContext, name: string, rows: Cell[][], width: number, memo: Memo = sessionMemo, ignore: readonly number[] = []): Promise<number> {
  const rowKey = keyOf(ignore);
  const data = rows.length ? rows : [Array<Cell>(width).fill('')];
  const want = data.map(rowKey);
  const t = ctx.workbook.tables.getItem(name);
  const body = t.getDataBodyRange();
  const known = memo.get(name);
  // 覚えがあって中身も同じ → 工作簿に触らない（行数の確かめも省く: 2 回目以降の拉回は Excel に 1 命令も送らない）
  if (known && known.length === want.length && known.every((k, i) => k === want[i])) return 0;
  body.load(known ? 'rowCount' : ['rowCount', 'values']);
  await ctx.sync();
  const m = body.rowCount, n = data.length, k = Math.min(m, n);
  let old: string[] | null = known && known.length === m ? known : null;
  if (!old && !known) old = (body.values as unknown[][]).map(rowKey);
  let from = 0, to = k - 1;
  if (old) {
    while (from < k && old[from] === want[from]) from++;
    while (to >= from && old[to] === want[to]) to--;
  }
  if (old && m === n && from > to) { memo.set(name, want); return 0; }
  // 覚えの行数が工作簿と違う（人が触った等）→ 先頭から全部書く（old=null のまま）
  memo.delete(name);
  ctx.application.suspendApiCalculationUntilNextSync?.();
  if (m > n) body.getRow(n).getResizedRange(m - n - 1, 0).delete('Up');
  if (to >= from) body.getRow(from).getResizedRange(to - from, 0).values = data.slice(from, to + 1);
  if (n > m) t.rows.add(undefined, data.slice(m));
  await ctx.sync();
  memo.set(name, want);
  return Math.max(0, to - from + 1) + Math.max(0, n - m);
}

/**
 * 開いている間に人が表を手で直したら覚えを捨てる（#1690 後④: 覚えと同じ中身を書こうとすると工作簿に触らず、手の直しが残った）。
 * 次の書き込みは工作簿を読み直して、違う行だけ書き戻す（9000 行を読むのは 1 回・約 0.5 秒）。
 * 自分で書いたときも呼ばれるが、そのときは次に 1 回読み直すだけ（書く物は無い）。ExcelApi 1.7（Mac・Windows とも）
 */
export async function watchTable(ctx: Excel.RequestContext, name: string, memo: Memo = sessionMemo): Promise<void> {
  ctx.workbook.tables.getItem(name).onChanged.add(async () => { memo.delete(name); });
  await ctx.sync();
}
