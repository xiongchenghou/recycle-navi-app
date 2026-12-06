/**
 * 商品選択の「手で並べた配置」— 品目単位で任意の列・任意の位置（大王 2026-10-09 D 草稿 v5 採用）。
 *
 * <p><b>配置は id の列の並びだけ</b>。見出しは保存しない・並びから算出する:
 * 列頭、または同じ列の中で同じ分類が再び現れたら「（続き）」。分類の名前そのものは動かさない
 * （主档の分類は変わらない。ここは<b>見た目の置き場所</b>だけ）。</p>
 *
 * <p>満杯の列へ入れると、その列の<b>最後の 1 つが次の列の頭へ順送り</b>（連鎖）。
 * 最後の列でも入らなければ <code>null</code> を返す（呼ぶ側は飛び戻す）。
 * 「入るか」は呼び出し側が測った高さで決める（<code>fits</code>）— ここは高さを知らない。</p>
 *
 * <p>手で並べていない人は配置が無い（null）＝従来どおり自動で面積平均分。
 * 配置があれば新しい品目は<b>いちばん短い列の末尾</b>へ。</p>
 */

export interface ManualLayout {
  /** 各列の品目 id（上から）。長さ＝使う列数 */
  cols: number[][];
  /**
   * 保存したときの分類（品目 id → 分類キー）。**あとで品目の分類が変わっていたら**、その品目は
   * 古い位置に残さず新しい分類の末尾へ自動で移す（古い場所に孤立した見出しを残さない）。
   * 無ければ（古い保存）判定しない。
   */
  cats?: Record<number, string>;
}

/** 列 `col`（上から）が一画面に入るか。呼び出し側が測った高さで決める */
export type FitsFn = (col: readonly number[], colIndex: number) => boolean;

/** 品目 id → 分類キー */
export type CategoryOf = (id: number) => string | undefined;

export function cloneLayout(l: ManualLayout): ManualLayout {
  return { cols: l.cols.map((c) => c.slice()), ...(l.cats ? { cats: { ...l.cats } } : {}) };
}

/** いまの分類を保存用に控える（分類が後から変わった品目を見つけるため） */
export function withCats(layout: ManualLayout, catOf: CategoryOf): ManualLayout {
  const cats: Record<number, string> = {};
  for (const id of layout.cols.flat()) {
    const c = catOf(id);
    if (c !== undefined) cats[id] = c;
  }
  return { ...layout, cats };
}

/**
 * 現在の自動配置（列ごとの段＝分類のひと続き）から配置を起こす。
 * 最初の 1 回の拖拽で「いま見えている並び」をそのまま保存の出発点にするため。
 */
export function layoutFromColumns(
  columns: ReadonlyArray<ReadonlyArray<{ key: string; from: number; to: number }>>,
  itemsOf: (catKey: string) => ReadonlyArray<{ id: number }>
): ManualLayout {
  return {
    cols: columns.map((segs) => segs.flatMap((s) => itemsOf(s.key).slice(s.from, s.to).map((p) => p.id))),
  };
}

/**
 * 配置に載っていない品目を最短の列の末尾へ足し、居なくなった品目を除く。列の数は変えない。
 * `catOf` を渡すと、**保存後に分類が変わった品目**を新しい分類の最後の品目の直後へ移す
 * （その分類がまだ配置に無ければ最短の列の末尾）。
 */
export function reconcileLayout(layout: ManualLayout, availableIds: readonly number[], catOf?: CategoryOf): ManualLayout {
  const avail = new Set(availableIds);
  const seen = new Set<number>();
  const cols = layout.cols.map((c) => c.filter((id) => avail.has(id) && !seen.has(id) && (seen.add(id), true)));
  if (cols.length === 0) return { cols: [availableIds.slice()] };
  const shortest = () => {
    let best = 0;
    for (let i = 1; i < cols.length; i++) if (cols[i].length < cols[best].length) best = i;
    return best;
  };
  for (const id of availableIds) {
    if (seen.has(id)) continue;
    cols[shortest()].push(id);
    seen.add(id);
  }
  if (catOf && layout.cats) {
    const moved = availableIds.filter((id) => layout.cats?.[id] !== undefined && layout.cats[id] !== catOf(id));
    for (const id of moved) {
      for (const c of cols) { const i = c.indexOf(id); if (i >= 0) c.splice(i, 1); }
      const cat = catOf(id);
      let at: [number, number] | null = null;
      cols.forEach((c, k) => c.forEach((x, j) => { if (catOf(x) === cat) at = [k, j + 1]; }));
      if (at) cols[at[0]].splice(at[1], 0, id);
      else cols[shortest()].push(id);
    }
  }
  const out: ManualLayout = { cols };
  if (layout.cats) out.cats = catOf ? withCats(out, catOf).cats : layout.cats;
  return out;
}

export interface Run {
  cat: string;
  ids: number[];
  /** 同じ分類の 2 つめ以降のひと続き（見出しに「（続き）」を出す） */
  continued: boolean;
  /** 列の中の開始位置（含む） */
  from: number;
}

/** 列をひと続きの分類ごとに切る。`seen` は左の列までに現れた分類（続きの判定） */
export function runsOfColumns(layout: ManualLayout, catOf: CategoryOf): Run[][] {
  const seen = new Set<string>();
  return layout.cols.map((col) => {
    const runs: Run[] = [];
    col.forEach((id, i) => {
      const cat = catOf(id) ?? '';
      const last = runs[runs.length - 1];
      if (last && last.cat === cat) { last.ids.push(id); return; }
      runs.push({ cat, ids: [id], continued: seen.has(cat), from: i });
      seen.add(cat);
    });
    return runs;
  });
}

/**
 * 1 つ（または複数）を入れた後の列に溢れが出たら、その列の最後を次の列の頭へ順送りする。
 * どこかで最後の列まで溢れたら `null`（入らない）。
 */
function cascade(cols: number[][], from: number, fits: FitsFn): number[][] | null {
  const out = cols.map((c) => c.slice());
  for (let k = from; k < out.length; k++) {
    while (out[k].length > 0 && !fits(out[k], k)) {
      if (k + 1 >= out.length) return null;
      out[k + 1].unshift(out[k].pop() as number);
    }
  }
  // 順送りされた列より左は触っていない。右の列は上で順に確かめた
  return out;
}

/**
 * 元の列に空いた穴を、右の列の**先頭**を左へ詰めて埋める（`from`〜`to-1` の列）。
 * 各列の個数は変わらず、読む順序も保たれる。戻り値の `removedFromHead` は `to` の列から抜けた先頭の数。
 */
function pullLeft(cols: number[][], from: number, to: number, n: number): { cols: number[][]; removedFromHead: number } {
  const out = cols.map((c) => c.slice());
  let removed = 0;
  for (let k = from; k < to; k++) {
    const take = out[k + 1].splice(0, Math.min(n, out[k + 1].length));
    out[k].push(...take);
    if (k + 1 === to) removed = take.length;
  }
  return { cols: out, removedFromHead: removed };
}

/**
 * 品目 1 つを列 `toCol` の `toIdx`（0〜長さ）へ。入らなければ `null`。
 *
 * ① 満杯の列の末尾は次の列の頭へ順送り（草稿どおり）。
 * ② ①で最後の列まで溢れ、かつ**右の列へ動かすとき**は、元の列に空いた穴へ右の列の先頭を左へ詰めてから入れ直す。
 *    一画面いっぱいに平均分された配置では、穴が左に空いたまま右へ溢れるだけになり、**右へはほぼ動かせなかった**
 *    （実測 2026-10-09）。詰め直しは各列の個数と読む順序を保つ。
 */
export function moveItem(
  layout: ManualLayout, id: number, toCol: number, toIdx: number, fits: FitsFn
): ManualLayout | null {
  if (toCol < 0 || toCol >= layout.cols.length) return null;
  const fromCol = layout.cols.findIndex((c) => c.includes(id));
  const cols = layout.cols.map((c) => c.filter((x) => x !== id));
  const at = Math.max(0, Math.min(toIdx, cols[toCol].length));
  const plain = cols.map((c) => c.slice());
  plain[toCol].splice(at, 0, id);
  const done = cascade(plain, 0, fits);
  if (done) return keepCats(layout, done);
  if (fromCol >= 0 && toCol > fromCol) {
    const pulled = pullLeft(cols, fromCol, toCol, 1);
    const at2 = Math.max(0, Math.min(at - pulled.removedFromHead, pulled.cols[toCol].length));
    pulled.cols[toCol].splice(at2, 0, id);
    const done2 = cascade(pulled.cols, 0, fits);
    if (done2) return keepCats(layout, done2);
  }
  return null;
}

/**
 * `cols`（掴んだ品目を除いた列）の `at` へ `id` を入れる。入らなければ、右の列へ動かすときに限り
 * 元の列の穴を右の列の先頭で詰めてから入れ直す（`moveItem` と同じ②）。
 * 平均分された一画面の配置では、穴が左に空いたまま右へ溢れるだけで**分類変更の確認すら出せなかった**（実測 2026-10-10）。
 */
function insertWithPullLeft(
  layout: ManualLayout, cols: number[][], id: number, at: [number, number], fits: FitsFn
): ManualLayout | null {
  const plain = cols.map((c) => c.slice());
  plain[at[0]].splice(at[1], 0, id);
  const done = cascade(plain, 0, fits);
  if (done) return keepCats(layout, done);
  const fromCol = layout.cols.findIndex((c) => c.includes(id));
  if (fromCol >= 0 && at[0] > fromCol) {
    const pulled = pullLeft(cols, fromCol, at[0], 1);
    const at2 = Math.max(0, Math.min(at[1] - pulled.removedFromHead, pulled.cols[at[0]].length));
    pulled.cols[at[0]].splice(at2, 0, id);
    const done2 = cascade(pulled.cols, 0, fits);
    if (done2) return keepCats(layout, done2);
  }
  return null;
}

function keepCats(from: ManualLayout, cols: number[][]): ManualLayout {
  return from.cats ? { cols, cats: from.cats } : { cols };
}

/**
 * 分類を丸ごと（列をまたいだ「続き」も一緒に）列 `toCol` の `toIdx` へ。
 * 落とし先は大類と大類の境目だけ — `toIdx` が品目の途中なら、手前の境目へ寄せる。
 */
export function moveBlock(
  layout: ManualLayout, catKey: string, toCol: number, toIdx: number, catOf: CategoryOf, fits: FitsFn
): ManualLayout | null {
  if (toCol < 0 || toCol >= layout.cols.length) return null;
  const moving: number[] = [];
  const cols = layout.cols.map((c) => c.filter((id) => {
    if (catOf(id) === catKey) { moving.push(id); return false; }
    return true;
  }));
  if (moving.length === 0) return null;
  const fromCols = layout.cols
    .map((c, i) => (c.some((id) => moving.includes(id)) ? i : -1))
    .filter((i) => i >= 0);
  const at = snapToBoundary(cols[toCol], toIdx, catOf);
  const plain = cols.map((c) => c.slice());
  plain[toCol].splice(at, 0, ...moving);
  const done = cascade(plain, 0, fits);
  if (done) return keepCats(layout, done);
  // 右の列へ動かすとき: 元の列（いちばん左）に空いた穴へ、右の列の先頭を詰めてから入れ直す（moveItem と同じ考え方）
  const src = fromCols.length ? Math.min(...fromCols) : -1;
  if (src >= 0 && toCol > src) {
    const pulled = pullLeft(cols, src, toCol, moving.length);
    const at2 = snapToBoundary(pulled.cols[toCol], Math.max(0, at - pulled.removedFromHead), catOf);
    pulled.cols[toCol].splice(at2, 0, ...moving);
    const done2 = cascade(pulled.cols, 0, fits);
    if (done2) return keepCats(layout, done2);
  }
  return null;
}

/**
 * 品目を、指定した分類の**先頭**へ置く（分類を変える確認中の「未確定」の置き場所）。
 * その分類がまだ配置に無ければ最短の列の末尾。入らなければ `null`。
 */
export function placeAtCategoryHead(
  layout: ManualLayout, id: number, catKey: string, catOf: CategoryOf, fits: FitsFn
): ManualLayout | null {
  const cols = layout.cols.map((c) => c.filter((x) => x !== id));
  let at: [number, number] | null = null;
  cols.forEach((c, k) => c.forEach((x, j) => { if (!at && catOf(x) === catKey) at = [k, j]; }));
  if (!at) {
    let best = 0;
    for (let i = 1; i < cols.length; i++) if (cols[i].length < cols[best].length) best = i;
    at = [best, cols[best].length];
  }
  return insertWithPullLeft(layout, cols, id, at as [number, number], fits);
}

/** 元の隣（次→前の順に探す）のそばへ戻す。どちらも居なければ最短の列の末尾 */
export function restoreNear(
  layout: ManualLayout, id: number, neighbors: { prev?: number | null; next?: number | null }, fits: FitsFn
): ManualLayout | null {
  const cols = layout.cols.map((c) => c.filter((x) => x !== id));
  let at: [number, number] | null = null;
  const find = (n: number | null | undefined, after: boolean) => {
    if (n == null || at) return;
    cols.forEach((c, k) => { const j = c.indexOf(n); if (j >= 0) at = [k, j + (after ? 1 : 0)]; });
  };
  find(neighbors.next, false);
  find(neighbors.prev, true);
  if (!at) {
    let best = 0;
    for (let i = 1; i < cols.length; i++) if (cols[i].length < cols[best].length) best = i;
    at = [best, cols[best].length];
  }
  return insertWithPullLeft(layout, cols, id, at as [number, number], fits);
}

/** 列の中の「分類の境目」（0・各ひと続きの終わり）。落とし先として許す位置 */
export function boundariesOf(col: readonly number[], catOf: CategoryOf): number[] {
  const out = [0];
  for (let i = 1; i <= col.length; i++) {
    if (i === col.length || catOf(col[i]) !== catOf(col[i - 1])) out.push(i);
  }
  return out;
}

/** `idx` に最も近い境目（同距離なら手前） */
export function snapToBoundary(col: readonly number[], idx: number, catOf: CategoryOf): number {
  const bs = boundariesOf(col, catOf);
  let best = bs[0];
  for (const b of bs) if (Math.abs(b - idx) < Math.abs(best - idx)) best = b;
  return best;
}

/** 配置の整合: 全品目がちょうど 1 回ずつ載っているか（試験・保存前の確認用） */
export function isCompleteLayout(layout: ManualLayout, ids: readonly number[]): boolean {
  const flat = layout.cols.flat();
  return flat.length === ids.length && new Set(flat).size === ids.length && ids.every((id) => flat.includes(id));
}
