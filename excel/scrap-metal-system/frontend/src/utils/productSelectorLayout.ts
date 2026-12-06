/**
 * 商品選択の右側を **一画面へ収めつつ、札をできるだけ大きく**するための計算。
 *
 * <h2>🔴 なぜ「描いて溢れを見る」をやめたか</h2>
 *
 * <p>2026-09-18〜19 に 3 通り試して 3 回とも振動した（列を詰める→幅が広がる→塊が低くなる
 * →また列が変わる…）。原因は共通で、<b>列数と札寸法という 2 つの量が互いを動かす</b>こと。</p>
 *
 * <p>ここでは分け方を変える:</p>
 * <ol>
 *   <li><b>列の幅は先に決まる</b>（画面幅から一意。以降動かさない）</li>
 *   <li>その幅で <b>1 回だけ測る</b> —— 各札の「内容だけの高さ」（natural）。
 *       札の最低高を 0 にして描けば、折り返しを含んだ実寸が出る</li>
 *   <li>あとは<b>純粋な計算</b>。どの段（tile）でも
 *       {@code 塊の高さ = Σ max(tile, natural) + 枠} で出せるので、
 *       描き直さずに全段を評価できる</li>
 * </ol>
 *
 * <p>測り直しが要るのは「幅が変わったとき」と「品目が変わったとき」だけ。
 * 札の大きさを変えても<b>再測定は要らない</b>ので、循環そのものが消える。</p>
 */

/**
 * 品名の指紋。**測定キャッシュの鍵に混ぜる**ためのもの。
 *
 * 札の高さを決めるのは品名の折り返しなので、品目数が同じでも<b>名前が変われば高さは変わる</b>
 * （主档で品目を改名した直後など）。数だけを鍵にすると古い測定値を使い続けてしまう。
 * ⚠️ 価格は混ぜない —— 価格は `whitespace-nowrap` の別行で、桁が増えても高さは変わらない
 *    （混ぜると値段が動くたびに測り直しになり、キャッシュの意味が消える）。
 */
export function namesFingerprint(names: readonly string[]): string {
  let h = 5381;
  for (const n of names) {
    for (let i = 0; i < n.length; i++) h = ((h * 33) ^ n.charCodeAt(i)) >>> 0;
    h = ((h * 33) ^ 124) >>> 0; // 区切り（「AB」+「C」と「A」+「BC」を分ける）
  }
  return h.toString(36);
}

/** 塊 1 つ＝1 分類。`naturals` はその分類の札の「内容だけの高さ」 */
export interface MeasuredBlock {
  key: string;
  /** 分類帯 + 内側の余白（札を除いた分） */
  chrome: number;
  naturals: number[];
}

/**
 * 列に入る「分類のひと続き」。
 *
 * 🔴 **大きい分類は複数の段に割れる**（大王裁定 2026-09-20「大分类拆到两列」）。
 * 品目の多い分類が 1 列を使い切ると、**その分類 1 つのせいで全部の札が小さくなる**
 * （実測: 雑品類 13 品が居るせいで札が 44px から上がらなかった）。
 * 割れるようにすると、その分類だけが 2 列に跨り、他は今までどおり置ける。
 *
 * ⚠️ 割るのは**最後の手段**。整ったまま置けるならそうする（`assignColumns` の ①②）。
 */
export interface PlacedSegment {
  key: string;
  /** その分類の何番目から（含む） */
  from: number;
  /** 何番目まで（含まない） */
  to: number;
  /** 何段目か。0 = 先頭。1 以上なら見出しに「続き」の印を出す */
  part: number;
  /** その分類が全部でいくつの段に割れたか（1 なら割れていない） */
  parts: number;
}

/** その段のときの塊の高さ */
export function blockHeightAt(block: MeasuredBlock, tile: number, tileGap: number): number {
  if (block.naturals.length === 0) return block.chrome;
  const items = block.naturals.reduce((sum, n) => sum + Math.max(tile, n), 0);
  return block.chrome + items + tileGap * (block.naturals.length - 1);
}

/**
 * 順序を保ったまま、高さ `capacity` の列へ上から詰めたとき**必要な列数**。
 *
 * ⚠️ 塊は割れないので、入らなければ次の列へ送る。順序が固定なら
 * 「詰められるだけ詰める」が列数を最小にする（先送りしても得をしない）。
 * 1 つでも `capacity` を超える塊が在れば、どう分けても入らない（`Infinity`）。
 */
export function columnsNeeded(blockHeights: number[], capacity: number, blockGap: number): number {
  if (blockHeights.length === 0) return 0;
  let cols = 1;
  let used = 0;
  for (const h of blockHeights) {
    if (h > capacity) return Infinity; // この塊だけで 1 列に入らない
    const add = used === 0 ? h : blockGap + h;
    if (used + add <= capacity) used += add;
    else { cols++; used = h; }
  }
  return cols;
}

/** 何番目から何番目まで（to は含まない）を 1 段として置いたときの高さ */
export function segmentHeight(
  block: MeasuredBlock,
  from: number,
  to: number,
  tile: number,
  tileGap: number
): number {
  const count = to - from;
  if (count <= 0) return block.chrome;
  let items = 0;
  for (let i = from; i < to; i++) items += Math.max(tile, block.naturals[i]);
  return block.chrome + items + tileGap * (count - 1);
}

/**
 * `from` から始めて、高さ `avail` に**いくつ入るか**。
 * ⚠️ 0 を返すのは「1 つも入らない」——呼ぶ側は列を変えること。
 */
function howManyFit(
  block: MeasuredBlock,
  from: number,
  tile: number,
  tileGap: number,
  avail: number
): number {
  let n = 0;
  while (from + n < block.naturals.length) {
    if (segmentHeight(block, from, from + n + 1, tile, tileGap) > avail) break;
    n++;
  }
  return n;
}

/**
 * 順序を保ったまま列へ詰める。**整ったまま置けるならそうする**——
 * 割るのは「1 列まるごと使っても足りない分類」だけ。
 * 入り切らなければ `null`（呼ぶ側が段を下げる）。
 */
export function assignColumns(
  blocks: MeasuredBlock[],
  tile: number,
  tileGap: number,
  blockGap: number,
  capacity: number,
  maxCols: number,
  /**
   * 🔴 **列の上限に収めるためなら、どの分類でも割ってよい**（既定 false）。
   *
   * 既定では ② の「次の列でなら丸ごと入る」を優先するので、いまの列の残りが
   * <b>まるごと捨てられる</b>。分類の境目で遠慮した端数が積もると、
   * 入るはずの品目が列の上限を超える —— 実測 2026-09-20（本番・1512×827）:
   * 6 列に収まらず 9 列を要求し、幅を 125px へ詰めた結果**縦に 32px 溢れて
   * 4 品目が下半分を失った**（右側は捲軸が無いので、切れたら届かない）。
   *
   * 大王裁定「一屏是硬要求」。**札を小さくするより先に、まず端数を無くす。**
   * 割れた段は見出しに 1/3・2/3 と出るので、二重に見えることはない。
   */
  splitFreely = false,
  /** `splitFreely` のとき、この品目数**以上**の分類だけを割ってよい（0＝全部）。
   *  2 件の小分類まで 1+1 に割ると見苦しい（草図 C で実証）ので、均すときは大きい分類だけ割る。 */
  splitMinItems = 0
): PlacedSegment[][] | null {
  const cols: PlacedSegment[][] = [];
  let cur: PlacedSegment[] = [];
  let used = 0;
  const flush = () => {
    if (cur.length > 0) { cols.push(cur); cur = []; used = 0; }
  };

  for (const b of blocks) {
    const total = b.naturals.length;
    if (total === 0) continue;
    const whole = segmentHeight(b, 0, total, tile, tileGap);
    const gapNow = cur.length > 0 ? blockGap : 0;

    // ① いまの列に丸ごと入る
    if (used + gapNow + whole <= capacity) {
      cur.push({ key: b.key, from: 0, to: total, part: 0, parts: 1 });
      used += gapNow + whole;
      continue;
    }
    // ② 次の列でなら丸ごと入る（割らずに済むほうを選ぶ）
    //    ⚠️ `splitFreely` のときは**通らない** —— ここで列を替えると、いまの列の
    //    残りがまるごと端数になる。それが積もって列が 1 本増えるのを止めたい。
    const mayBreak = splitFreely && total >= splitMinItems;
    if (!mayBreak && whole <= capacity) {
      flush();
      cur.push({ key: b.key, from: 0, to: total, part: 0, parts: 1 });
      used = whole;
      continue;
    }
    // ③ 1 列まるごと使っても足りない —— ここで初めて割る
    let idx = 0;
    let part = 0;
    const startCol = cols.length;
    while (idx < total) {
      const gap = cur.length > 0 ? blockGap : 0;
      let fit = howManyFit(b, idx, tile, tileGap, capacity - used - gap);
      // 🔴 尾を 1 件にしない（evenColumns が使えず ここへ落ちたときも同じ規則）:
      //    この段の後に残るのが 1 件なら、この段から 1 件戻して残りを 2 件にする。
      {
        const left = total - idx - fit;
        if (fit > 0 && left > 0 && left < MIN_SEGMENT_ITEMS) {
          const give = MIN_SEGMENT_ITEMS - left;
          if (fit - give >= MIN_SEGMENT_ITEMS) fit -= give;
        }
      }
      if (fit === 0) {
        if (cur.length === 0) return null; // 空の列にすら 1 品目も入らない
        flush();
        continue;
      }
      cur.push({ key: b.key, from: idx, to: idx + fit, part, parts: 0 });
      used += gap + segmentHeight(b, idx, idx + fit, tile, tileGap);
      idx += fit;
      part++;
      if (idx < total) flush(); // 続きは次の列へ
    }
    // 割れた数を後から埋める（この分類の段すべてに同じ値）
    const parts = part;
    for (let c = startCol; c < cols.length; c++) {
      for (const seg of cols[c]) if (seg.key === b.key) seg.parts = parts;
    }
    for (const seg of cur) if (seg.key === b.key) seg.parts = parts;
  }
  flush();
  return cols.length <= maxCols ? cols : null;
}

/**
 * その置き方で、いちばん高い列が容量をどれだけ超えているか（0 なら収まっている）。
 *
 * 🔴 **候補どうしを比べるための物差し。**「収まる／収まらない」の二値では選べない
 * （2026-09-20 実測: 幅を細くするほど品名が折れて、かえって溢れが増える —— 74px では
 * 17 品目が切れた。139px なら 4 品目・最大 25px で済む）。
 * どれも収まらないときは、**いちばんマシなもの**を選ぶしかない。
 */
export function worstOverflow(
  columns: PlacedSegment[][],
  byKey: Record<string, MeasuredBlock>,
  tile: number,
  tileGap: number,
  blockGap: number,
  capacity: number
): number {
  let worst = 0;
  for (const col of columns) {
    let h = 0;
    for (let i = 0; i < col.length; i++) {
      const seg = col[i];
      const block = byKey[seg.key];
      if (!block) continue;
      h += (i > 0 ? blockGap : 0) + segmentHeight(block, seg.from, seg.to, tile, tileGap);
    }
    worst = Math.max(worst, h - capacity);
  }
  return Math.max(0, worst);
}

/** 列の均し方。`none`=詰めるだけ／`blocks`=分類は割らずに均す／`big`=大きい分類だけ割って均す／`free`=何でも割って均す */
export type BalanceMode = 'none' | 'blocks' | 'big' | 'free';
/** `big` で割ってよい分類の最小品目数 */
export const BALANCE_BIG_MIN_ITEMS = 6;
/** 割れた段の最小品目数。1 件だけの尾は作らない */
export const MIN_SEGMENT_ITEMS = 2;

/**
 * **平らに**分ける（大王裁定 2026-09-20「按面积平均分」の本体）。
 *
 * 二分探索で「収まる最小の高さ B」を出して B で詰めると、前の列が満杯で**最後の列だけ短い**
 * （実測: 644/597/585/578/594/521/**422**）。B は上限であって目標ではない。
 * ここでは列ごとに<b>残りを残りの列数で割った目標</b>を持ち、目標に近づく限り足す。
 * 割ってよい分類（mode）だけ品目単位に切れる。どこかの列が容量を超えるなら null。
 */
export function evenColumns(
  blocks: MeasuredBlock[],
  tile: number,
  tileGap: number,
  blockGap: number,
  capacity: number,
  cols: number,
  mode: BalanceMode
): PlacedSegment[][] | null {
  type Unit = { key: string; from: number; to: number; whole: boolean; block: MeasuredBlock };
  const units: Unit[] = [];
  for (const b of blocks) {
    const n = b.naturals.length;
    if (n === 0) continue;
    const splittable = mode === 'free' || (mode === 'big' && n >= BALANCE_BIG_MIN_ITEMS);
    if (!splittable) units.push({ key: b.key, from: 0, to: n, whole: true, block: b });
    else for (let i = 0; i < n; i++) units.push({ key: b.key, from: i, to: i + 1, whole: false, block: b });
  }
  // 単独で置いたときの高さ（列に足すときの増分の見積もり用）
  const standalone = (u: Unit) =>
    u.whole ? segmentHeight(u.block, 0, u.to, tile, tileGap) : u.block.chrome + Math.max(tile, u.block.naturals[u.from]);
  // 残量 ＝ 全部を 1 本の列に積んだときの高さ。⚠️ 品目単位に「枠込み」で足すと枠が品目の数だけ
  //    二重に数えられ、目標が前半で高く出て前の列が満杯・後ろが短くなる（実測 644…422 のまま）。
  //    枠は分類ごとに 1 回だけ。品目を置くたびに「品目＋隙間」、分類の先頭で「枠」を引く。
  let remaining =
    blocks.reduce((a, b) => a + (b.naturals.length ? segmentHeight(b, 0, b.naturals.length, tile, tileGap) : 0), 0) +
    blockGap * Math.max(0, blocks.filter((b) => b.naturals.length > 0).length - 1);
  const consume = (u: Unit) => {
    if (u.whole) return segmentHeight(u.block, 0, u.to, tile, tileGap) + blockGap;
    return (u.from === 0 ? u.block.chrome : tileGap) + Math.max(tile, u.block.naturals[u.from]);
  };

  const heightOfCol = (col: PlacedSegment[]) =>
    col.reduce((h, seg, k) => h + (k > 0 ? blockGap : 0) + segmentHeight(blocks.find((b) => b.key === seg.key)!, seg.from, seg.to, tile, tileGap), 0);
  const remainingFrom = (from: number) => units.slice(from).reduce((a, u) => a + consume(u), 0);
  const out: PlacedSegment[][] = [];
  let i = 0;
  for (let c = 0; c < cols && i < units.length; c++) {
    const target = remaining / (cols - c);
    const col: PlacedSegment[] = [];
    let h = 0;
    while (i < units.length) {
      const u = units[i];
      const last = col[col.length - 1];
      const extends_ = !u.whole && last && last.key === u.key && last.to === u.from;
      const delta = extends_
        ? tileGap + Math.max(tile, u.block.naturals[u.from])
        : (col.length ? blockGap : 0) + standalone(u);
      if (col.length > 0) {
        const wantBreak = h + delta > capacity || h + delta - target >= target - h; // 容量は絶対／目標から遠ざかる
        if (wantBreak) {
          // 🔴 **尾を 1 件にしない。** 分類の途中で切るとき、この列に 1 件しか無いなら
          //    その 1 件を取り消して塊ごと次の列へ送る。残りが 1 件なら（容量内で）入れてしまう。
          //    （2560 幅の実測: アルミ 1/2＝1 件・鉄類 1/3＝1 件 と見苦しい尾が並んだ）
          if (!u.whole && last && last.key === u.key && last.to === u.from) {
            const placed = last.to - last.from;
            const left = u.block.naturals.length - u.from;
            if (left < MIN_SEGMENT_ITEMS && h + delta <= capacity) {
              // 残りが少ない: 入れる（目標は少し超えるが尾は作らない）
            } else if (left < MIN_SEGMENT_ITEMS && placed - (MIN_SEGMENT_ITEMS - left) >= MIN_SEGMENT_ITEMS) {
              // 残りが少なく入れる余地も無い: この列から足りないぶんを**戻して**尾を 2 件にする
              // （実測 1920×945: 線類が 7+1 に割れて 1 件が次の列の頭に来た）
              const give = MIN_SEGMENT_ITEMS - left;
              last.to -= give; i -= give;
              h = heightOfCol(col); remaining = remainingFrom(i);
              break;
            } else if (placed < MIN_SEGMENT_ITEMS && col.length > 1) {
              col.pop(); i -= placed;           // 取り消して塊の先頭へ戻す
              h = heightOfCol(col); remaining = remainingFrom(i);
              break;
            } else break;
          } else break;
        }
      }
      if (extends_) last.to = u.to;
      else col.push({ key: u.key, from: u.from, to: u.to, part: 0, parts: 1 });
      h += delta;
      remaining -= consume(u);
      i++;
    }
    if (h > capacity) return null;
    out.push(col);
  }
  if (i < units.length) return null; // 列が足りない
  // 割れた分類の part / parts を埋める
  const count: Record<string, number> = {};
  for (const col of out) for (const seg of col) count[seg.key] = (count[seg.key] ?? 0) + 1;
  const seen: Record<string, number> = {};
  for (const col of out) for (const seg of col) {
    seg.parts = count[seg.key];
    seg.part = seen[seg.key] ?? 0;
    seen[seg.key] = seg.part + 1;
  }
  return out;
}

/**
 * **列の高さを揃える**（大王裁定 2026-09-20「按面积平均分」）。
 *
 * 上から詰めるだけだと最初の列が満杯で最後の列が空く。ここでは
 * 「n 列に収まる最小の高さ B」を二分探索し、その B で詰め直す —— 順序を保ったまま
 * 各列がいちばん平らになる置き方（線形分割）。
 * `free` は分類を境目で割ってでも平らにする。`blocks` は分類を丸ごと置ける範囲で平らにする。
 */
export function balanceColumns(
  blocks: MeasuredBlock[],
  tile: number,
  tileGap: number,
  blockGap: number,
  capacity: number,
  cols: number,
  mode: BalanceMode
): PlacedSegment[][] | null {
  // 2 通り作って**平らなほう**を採る。
  //   (a) 目標に寄せる詰め方（evenColumns）—— 尾の規則で後半へ寄ることがある（実測 2560: 738…1100）
  //   (b) 「収まる最小の高さ B」を二分探索して B で詰める —— 前へ寄ることがある
  // 物差しは「いちばん高い列」。同じなら段の数が少ないほう（割れ目が少ない）。
  const freely = mode === 'free' || mode === 'big';
  const minItems = mode === 'big' ? BALANCE_BIG_MIN_ITEMS : 0;
  const byKey: Record<string, MeasuredBlock> = {};
  for (const b of blocks) byKey[b.key] = b;
  const tallest = (cs: PlacedSegment[][]) =>
    Math.max(...cs.map((col) => col.reduce((h, seg, k) => h + (k > 0 ? blockGap : 0) + segmentHeight(byKey[seg.key], seg.from, seg.to, tile, tileGap), 0)));
  const even = evenColumns(blocks, tile, tileGap, blockGap, capacity, cols, mode);
  const fits = (cap: number) => assignColumns(blocks, tile, tileGap, blockGap, cap, cols, freely, minItems);
  const atCap = fits(capacity);
  let bound: PlacedSegment[][] | null = atCap;
  if (atCap) {
    let lo = 1, hi = capacity;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const c = fits(mid);
      if (c) { bound = c; hi = mid; } else { lo = mid + 1; }
    }
  }
  if (!even) return bound;
  if (!bound) return even;
  const te = tallest(even), tb = tallest(bound);
  if (te !== tb) return te < tb ? even : bound;
  return even.flat().length <= bound.flat().length ? even : bound;
}

export interface LayoutPlan {
  tile: number;
  /** 各列に入る段。長さ＝実際に使う列数 */
  columns: PlacedSegment[][];
  /** 収めきれず、はみ出しを承知で最小段を採ったか */
  overflowing: boolean;
}

/**
 * 入る中で**いちばん大きい段**を選ぶ。どの段でも入らなければ最小段で妥協する
 * （画面が狭すぎる・品目が多すぎる。隠すよりは小さくても見せる）。
 *
 * @param steps 大きい順に並んだ段（例: [76,68,60,52,44]）
 * @param maxCols その幅に取れる列数
 */
export function planLayout(
  blocks: MeasuredBlock[],
  steps: readonly number[],
  maxCols: number,
  capacity: number,
  tileGap: number,
  blockGap: number,
  balance: BalanceMode = 'none'
): LayoutPlan {
  // 収まる置き方が見つかったら、頼まれた均し方で列の高さを揃える
  // ⚠️ 均すのは**使える列ぜんぶ**（maxCols）に対して。詰めた結果の列数で均すと、
  //    1 列に全部入る小さな品揃えが 1 列に固まって、右が丸ごと空く（テストで実際に踏んだ）。
  //    「按面积平均分」は幅を使い切ることも含む —— 空いた列は大王が最初に指摘した無駄。
  const settle = (tile: number, columns: PlacedSegment[][]): LayoutPlan => {
    if (balance === 'none') return { tile, columns, overflowing: false };
    const even = balanceColumns(blocks, tile, tileGap, blockGap, capacity, maxCols, balance);
    return { tile, columns: even ?? columns, overflowing: false };
  };
  // ① まずは**分類を割らずに済む置き方**を、大きい段から探す。
  for (const tile of steps) {
    const columns = assignColumns(blocks, tile, tileGap, blockGap, capacity, maxCols);
    if (columns) return settle(tile, columns);
  }
  // ② どの段でも列が余る —— 分類の境目で遠慮した端数が原因。
  //    🔴 **札を小さくするより先に、端数を無くす**（大王裁定 2026-09-20「一屏是硬要求」）。
  //    ここでも大きい段から試すので、「割ってでも大きい札」が「割らずに小さい札」より先に来る。
  //    ⚠️ ②を①より先にしてはいけない —— 割らずに収まるのに割るのは、ただ見づらいだけ。
  for (const tile of steps) {
    const columns = assignColumns(blocks, tile, tileGap, blockGap, capacity, maxCols, true);
    if (columns) return settle(tile, columns);
  }
  // ── どの段も「列数の上限」に収まらなかった ──
  //
  // 🔴 **ここで最小段へ飛びついてはいけない。**（2026-09-20 実測で発覚）
  // 上限を超えるとき、必要な列数は段を下げても**同じことがよくある**。
  // 実測（1512×982・13 分類 64 品目・上限 6 列）:
  //     札 76px → 8 列 ／ 68px → 8 列 ／ **60px → 7 列 ／ 52px → 7 列 ／ 44px → 7 列**
  // つまり 44px も 60px も同じ 7 列で済むのに、最小段を選んで**理由もなく札を小さくしていた**
  // （大王が半年見ていた 44px はこれ）。
  //
  // どうせ上限を超えるなら、**列数がいちばん少なくて済む中で、いちばん大きい段**を採る。
  // steps は大きい順なので、最小列数に最初に到達した段がそれ。
  let best: { tile: number; columns: PlacedSegment[][] } | null = null;
  for (const tile of steps) {
    for (const freely of [false, true]) {
      const columns = assignColumns(blocks, tile, tileGap, blockGap, capacity, Number.MAX_SAFE_INTEGER, freely);
      if (!columns) continue;
      if (!best || columns.length < best.columns.length) best = { tile, columns };
    }
  }
  if (best) {
    // 🔴 **横へは絶対にはみ出させない。**（2026-09-20 実測: 横へ 109px 出て右端の列が画面外）
    // 列の幅は「上限の列数」で割ってあるので、それより多い列を返すと必ず横へ出る。
    // 横に出た列は**スクロールも出来ずに届かない** —— 縦に高い列より確実に悪い。
    // 上限を超えたぶんは最後の列へ積む。呼ぶ側は `overflowing` を見て、
    // もう 1 列増やせる幅が残っていれば測り直す（そちらで本当の解決を図る）。
    const cols =
      best.columns.length > maxCols
        ? [...best.columns.slice(0, maxCols - 1), best.columns.slice(maxCols - 1).flat()]
        : best.columns;
    return { tile: best.tile, columns: cols, overflowing: true };
  }
  // 1 品目すら入らない（極端に狭い）。それでも捨てずに並べる。
  const last = steps[steps.length - 1];
  return {
    tile: last,
    columns: [blocks.map((b) => ({ key: b.key, from: 0, to: b.naturals.length, part: 0, parts: 1 }))],
    overflowing: true,
  };
}

/**
 * 長い品名は字を小さくして**折り返しを減らす**（大王裁定 2026-09-20・草図 B）。
 *
 * 一屏に収めるとき効くのは列の幅ではなく<b>札の高さ</b>で、札を高くするのは品名の折り返し。
 * 列を細くすると折り返しが増えて逆効果だった（74px で 17 品目が切れた実測）。
 * 字を 1〜3px 落とすだけで 2 行が 1 行に収まり、1221×677 で 7 列 × 165px・札 48〜50px に届いた。
 * 官网の価格カードで「長い名前は小さい字」を既に裁定済み（同じ考え方）。
 * ⚠️ 品名は切り落とさない（末尾の括弧が単価の違いを担う）。小さくはしても全文出す。
 */
export function nameSizeClass(name: string): string {
  const n = name.length;
  // em で書く: 札の根の字号（列幅で決まる `tileFontPx`）に追従させるため。14px 基準で 12/11/10px。
  if (n >= 14) return 'text-[0.72em]';
  if (n >= 11) return 'text-[0.79em]';
  if (n >= 9) return 'text-[0.86em]';
  return '';
}
