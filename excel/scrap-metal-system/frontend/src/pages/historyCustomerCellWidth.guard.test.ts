import { describe, expect, it } from 'vitest';

/**
 * 取引履歴の顧客セルが<b>列を押し広げない</b>ことを守る番人。
 *
 * <h2>何が起きていたか（2026-09-20 本番実測）</h2>
 *
 * <p>顧客セルの 2 段目（特徴 ＋ 品名の要約）は `truncate` ——
 * すなわち `white-space: nowrap` が付いている。表は `table-layout: auto` で、
 * <b>どの列にも上限が掛かっていない</b>。そのため nowrap な行が
 * <b>列の最小内容幅として品名の全長を要求する</b>。</p>
 *
 * <p>本番の実測値: 顧客列 <b>597px</b>（品名だけで 525px・20 行の分布は 168〜598）、
 * 表の総幅 1339px に対し器は 1254px で <b>85px はみ出す</b>。
 * はみ出した分は右に貼り付いた「操作」列の下へ潜り、
 * その左隣の<b>「画像」列が丸ごと見えなくなる</b> ——
 * 5 行 × 3 点の `elementFromPoint` が 15 回とも「操作」を返した。
 * 大王が最初に苦情を出したのは、まさにこの「画像が見えない」だった。</p>
 *
 * <h2>直し方と、なぜこの 3 つが揃っていないといけないか</h2>
 *
 * <p>`w-0` が<b>内在幅への寄与を 0 にし</b>、`min-w-full` が<b>実際には親いっぱいに伸ばす</b>。
 * `truncate` はそのうえで溢れた分を省略記号にする。<b>3 つで 1 組</b>で、
 * どれが欠けても意味が変わる:</p>
 *
 * <ul>
 *   <li>`w-0` だけ外す → 元の不具合に戻る（列が品名の全長を要求する）</li>
 *   <li>`min-w-full` だけ外す → 行が幅 0 に潰れて何も読めなくなる</li>
 *   <li>`truncate` だけ外す → 溢れが隠れず、隣の列へはみ出して重なる</li>
 * </ul>
 *
 * <p>実測 2026-09-20: はみ出し 85px → <b>0</b>、画像列は「覆われ」→「<b>見える</b>」、
 * 20 行中 9 行が省略表示になるが<b>全行 `title` で全文が読める</b>。</p>
 *
 * <h2>🔴 なぜ描画テストではなく<b>字面</b>の番人なのか</h2>
 *
 * <p><b>jsdom には配置（レイアウト）が無い。</b> 幅も重なりも計算されないので、
 * この不具合は描画テストでは<b>永久に緑のまま通る</b>。実際 #124 は
 * 描画テストが全部緑のまま本番でこの状態になった。
 * だから「効いているか」ではなく「<b>外されていないか</b>」を見る。
 * 効いているかどうかは実ブラウザで見るしかない（上の実測値がその記録）。</p>
 */

/**
 * ⚠️ 源を読むのに `node:fs` を使わないこと。前端の tsconfig は Node の型を含まない
 * ので CI が `TS2307: Cannot find module 'node:fs'` で落ちる。
 * <b>手元では通ってしまう</b> —— 上位ディレクトリの `node_modules` から
 * `@types/node` が解決できるため（2026-09-20 に実際にこれで CI を赤くした）。
 * 仓库の他の番人と同じく Vite の `?raw` で読む。
 */
const sources = import.meta.glob('./TransactionHistory.tsx', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>;

/** 顧客セル 2 段目の目印（特徴の行・品名の行）。`system-caption block` で始まる className */
const SECOND_LINE = /className="system-caption block([^"]*)"/g;

describe('取引履歴の顧客セルは列を押し広げない', () => {
  const src = Object.values(sources)[0] ?? '';
  // 顧客セルの描画（renderCell の case 'customerName'）だけを見る。詳細画面にも同じ形の span が在る
  const cellStart = src.indexOf("case 'customerName': {");
  const cellEnd = src.indexOf("case 'slipType': {", cellStart);
  const cell = cellStart >= 0 && cellEnd > cellStart ? src.slice(cellStart, cellEnd) : '';

  it('母数 —— 対象ファイルと目印の className を実際に読めている', () => {
    // ファイルごと読めていなければ、以下の断言は全部「空振りで緑」になる
    expect(Object.keys(sources)).toHaveLength(1);
    expect(src.length).toBeGreaterThan(10_000);
    expect(cell.length).toBeGreaterThan(1_000);
    const hits = [...cell.matchAll(SECOND_LINE)];
    // 拾えなくなったら、この番人は何も見ていない。構造を変えたなら正規表現も直すこと
    expect(hits.length).toBeGreaterThanOrEqual(1);
  });

  it('🔴 2 段目はどれも `w-0` と `min-w-full` を持つ（列の最小内容幅に寄与させない）', () => {
    const hits = [...cell.matchAll(SECOND_LINE)].map((m) => m[1]);
    // 2 段目＝特徴の行（truncate）と品名の行（折り返し）。どちらも無彩
    const targets = hits.filter((cls) => cls.includes('text-content-tertiary') || cls.includes('text-content-secondary'));
    expect(targets.length).toBeGreaterThanOrEqual(2);
    for (const cls of targets) {
      expect(cls, `w-0 と min-w-full は 1 組。欠けると列が全長を要求し、画像列が操作列の下に隠れる: ${cls}`)
        .toContain('w-0');
      expect(cls).toContain('min-w-full');
      // 溢れの始末は「省略」か「折り返し」のどちらか。どちらも無いと隣の列へはみ出す
      const handled = cls.includes('truncate') || (cls.includes('whitespace-normal') && cls.includes('break-words'));
      expect(handled, `溢れの始末（truncate か whitespace-normal＋break-words）が無い: ${cls}`).toBe(true);
    }
  });

  it('🔴 品名の行は省略せず折り返す（2026-10-10 大王「产品内容…被省略了可不行，要全显示」）', () => {
    const hits = [...cell.matchAll(SECOND_LINE)].map((m) => m[1]);
    const itemLine = hits.filter((cls) => cls.includes('text-content-tertiary'));
    expect(itemLine.length).toBeGreaterThanOrEqual(1);
    for (const cls of itemLine) {
      expect(cls).not.toContain('truncate');
      expect(cls).toContain('whitespace-normal');
      expect(cls).toContain('break-words');
    }
    // 全品目を渡しているか（3 件＋「他 N 件」に戻っていないか）
    expect(cell).toContain('buildItemSummary(slip.items, SUMMARY_ALL_ITEMS)');
  });
});
