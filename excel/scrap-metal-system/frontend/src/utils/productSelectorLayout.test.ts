import { describe, it, expect } from 'vitest';
import {
  blockHeightAt, columnsNeeded, assignColumns, planLayout, balanceColumns, evenColumns, nameSizeClass, namesFingerprint, type MeasuredBlock,
} from './productSelectorLayout';

const b = (key: string, chrome: number, naturals: number[]): MeasuredBlock => ({ key, chrome, naturals });

describe('blockHeightAt', () => {
  it('段のほうが高ければ段が効く', () => {
    // 枠 40 + 札 3 枚（各 60）+ 隙間 6×2
    expect(blockHeightAt(b('x', 40, [44, 44, 44]), 60, 6)).toBe(40 + 180 + 12);
  });

  it('🔴 内容のほうが高ければ内容が勝つ（長い品名は折り返して段より高くなる）', () => {
    // 2 枚目だけ内容 90。段 60 では 60 + 90 + 60
    expect(blockHeightAt(b('x', 40, [44, 90, 44]), 60, 6)).toBe(40 + (60 + 90 + 60) + 12);
  });

  it('札が 1 枚なら隙間は入らない / 0 枚なら枠だけ', () => {
    expect(blockHeightAt(b('x', 40, [50]), 60, 6)).toBe(40 + 60);
    expect(blockHeightAt(b('x', 40, []), 60, 6)).toBe(40);
  });
});

describe('columnsNeeded', () => {
  it('ちょうど入るなら 1 列', () => {
    expect(columnsNeeded([300, 300], 610, 10)).toBe(1); // 300+10+300 = 610
  });

  it('1 つ溢れたら次の列へ（隙間も数える）', () => {
    expect(columnsNeeded([300, 300], 609, 10)).toBe(2);
  });

  it('🔴 1 つの塊が容量を超えたら、どう分けても入らない', () => {
    expect(columnsNeeded([900], 800, 10)).toBe(Infinity);
    expect(columnsNeeded([100, 900, 100], 800, 10)).toBe(Infinity);
  });

  it('空なら 0 列', () => {
    expect(columnsNeeded([], 800, 10)).toBe(0);
  });
});

describe('assignColumns — 割らずに済むならそのまま', () => {
  it('順に詰めて、入らなくなったら次の列へ（塊は割らない）', () => {
    const blocks = [b('a', 0, [200]), b('b', 0, [200]), b('c', 0, [200])];
    const cols = assignColumns(blocks, 0, 6, 10, 410, 3); // 200+10+200 = 410 で 2 個ずつ
    expect(cols?.map((col) => col.map((x) => x.key))).toEqual([['a', 'b'], ['c']]);
    expect(cols?.flat().every((x) => x.parts === 1)).toBe(true);
  });

  it('🔴 いまの列に入らなくても、次の列に丸ごと入るなら**割らない**', () => {
    const blocks = [b('small', 0, [100]), b('big', 0, [300, 300])];
    // big は丸ごと 606。いまの列（残り 500）には入らないが、空の列には入る
    const cols = assignColumns(blocks, 0, 6, 10, 700, 3);
    expect(cols?.map((col) => col.map((x) => `${x.key}:${x.from}-${x.to}`))).toEqual([
      ['small:0-1'],
      ['big:0-2'],
    ]);
  });

  it('列数の上限を超えたら null（呼ぶ側が段を下げる）', () => {
    const blocks = [b('a', 0, [400]), b('b', 0, [400]), b('c', 0, [400])];
    expect(assignColumns(blocks, 0, 6, 10, 400, 2)).toBeNull();
  });
});

describe('assignColumns — 1 列に収まらない分類だけ割る', () => {
  // 枠 40・札 10 枚（各 100）＝ 40 + 1000 + 9×6 = 1094。容量 700 では丸ごと入らない
  const BIG = b('big', 40, Array(10).fill(100));

  it('🔴 1 列まるごと使っても足りない分類は、続きが次の列へ行く', () => {
    const cols = assignColumns([BIG], 0, 6, 10, 700, 3);
    expect(cols).not.toBeNull();
    expect(cols!.length).toBeGreaterThan(1);
    const segs = cols!.flat();
    expect(segs.every((x) => x.key === 'big')).toBe(true);
    // 品目を 1 つも落とさず、順序どおりに分かれる
    expect(segs[0].from).toBe(0);
    expect(segs[segs.length - 1].to).toBe(10);
    for (let i = 1; i < segs.length; i++) expect(segs[i].from).toBe(segs[i - 1].to);
  });

  it('割れた段は自分が何段目か・全部で何段かを持つ（見出しに出すため）', () => {
    const segs = assignColumns([BIG], 0, 6, 10, 700, 3)!.flat();
    expect(segs.map((x) => x.part)).toEqual(segs.map((_, i) => i));
    expect(new Set(segs.map((x) => x.parts))).toEqual(new Set([segs.length]));
  });

  it('割れる分類の前後に居る分類は、巻き込まれずに丸ごと置かれる', () => {
    const cols = assignColumns([b('x', 0, [100]), BIG, b('y', 0, [100])], 0, 6, 10, 700, 5)!;
    const flat = cols.flat();
    expect(flat.find((s) => s.key === 'x')!.parts).toBe(1);
    expect(flat.find((s) => s.key === 'y')!.parts).toBe(1);
    expect(flat.filter((s) => s.key === 'big').length).toBeGreaterThan(1);
  });

  it('空の列にすら 1 品目も入らないなら null（無理なものは無理と言う）', () => {
    expect(assignColumns([b('huge', 0, [900])], 0, 6, 10, 100, 5)).toBeNull();
  });

  // ── 境目（1px 単位）──
  // 本番は**ちょうど使い切る**ところで動く（2026-09-20 実測: 最も高い列 832 に対し容量 832）。
  // ここが 1px ずれると、画面では「最後の品目だけ枠から出る」形で出る。
  // 3 枚ぶんが ちょうど 352（枠 40 + 札 300 + 隙間 6×2）になるように組んである。
  it('🔴 ちょうど収まるぶんは入れる（1 枚も遠慮しない）', () => {
    const segs = assignColumns([BIG], 0, 6, 10, 352, 9)!.flat();
    expect(segs[0].to).toBe(3);
  });

  it('🔴 1px でも足りなければ入れない（はみ出すより 1 枚減らす）', () => {
    const segs = assignColumns([BIG], 0, 6, 10, 351, 9)!.flat();
    expect(segs[0].to).toBe(2);
  });
});

describe('planLayout', () => {
  const STEPS = [76, 68, 60, 52, 44] as const;

  it('🔴 入る中でいちばん大きい段を選ぶ（小さすぎる段で妥協しない）', () => {
    // 札 4 枚・枠 40。容量 400、1 列だけ。
    //   段 60 → 40 + 4×60 + 3×6 = 298 ≤ 400 ✓ なので 68 以上が入るか確かめる
    //   段 68 → 40 + 272 + 18 = 330 ✓ / 段 76 → 40 + 304 + 18 = 362 ✓
    const plan = planLayout([b('a', 40, [44, 44, 44, 44])], STEPS, 1, 400, 6, 10);
    expect(plan.tile).toBe(76);
    expect(plan.overflowing).toBe(false);
  });

  it('大きい段が入らなければ 1 段ずつ下げる', () => {
    // 容量 340 なら 76(362) は無理、68(330) は入る
    const plan = planLayout([b('a', 40, [44, 44, 44, 44])], STEPS, 1, 340, 6, 10);
    expect(plan.tile).toBe(68);
  });

  it('列が増やせるなら大きい段のまま収まる', () => {
    const blocks = [b('a', 40, [44, 44, 44, 44]), b('b', 40, [44, 44, 44, 44])];
    // 1 列だと 362+10+362=734 > 400 だが、2 列あれば 76 のまま入る
    const two = planLayout(blocks, STEPS, 2, 400, 6, 10);
    expect(two.tile).toBe(76);
    expect(two.overflowing).toBe(false);
  });

  it('🔴 上限を超えるなら、**列数が同じで済む中でいちばん大きい段**を採る', () => {
    const blocks = [b('a', 40, [44, 44, 44, 44]), b('b', 40, [44, 44, 44, 44])];
    // 上限 1 列では**どの段でも 2 列要る**。どうせ 2 列なら札は大きいほうがいい
    // （ここで最小段へ飛びつくのが、本番で札が 44px に張り付いていた原因だった）
    const one = planLayout(blocks, STEPS, 1, 400, 6, 10);
    expect(one.overflowing).toBe(true);
    expect(one.tile).toBe(76);
  });

  it('🔴 収まらなくても**列数は上限を超えない**（横へ出た列は届かないから）', () => {
    // 2026-09-20 実測: 上限より多い列を返すと、幅は上限で割ってあるので必ず横へはみ出し、
    // 右端の列が画面の外へ落ちる（横方向に捲軸は無い＝**選べない**）。
    // 縦に高い列のほうがまだ良い —— 呼ぶ側は overflowing を見てもう一度細い幅で測り直す。
    const blocks = [b('a', 40, [44, 44, 44, 44]), b('b', 40, [44, 44, 44, 44])];
    for (const limit of [1, 2, 3]) {
      const plan = planLayout(blocks, STEPS, limit, 400, 6, 10);
      expect(plan.columns.length).toBeLessThanOrEqual(limit);
      // 品目は 1 つも落とさない
      expect(plan.columns.flat().reduce((n, s) => n + (s.to - s.from), 0)).toBe(8);
    }
  });

  it('🔴 入り切らなくても、品目は 1 つも捨てず・理由もなく札を小さくしない', () => {
    // 枠 40 + 札 3 枚（各 200）= 652。容量 300・1 列では、割っても収まらない。
    // 実寸 200 が段より大きいので、どの段でも塊の高さは同じ ＝ 必要な列数も同じ。
    // ならば札は大きいほうを採る（小さくしても 1 列も減らないので、縮める理由が無い）。
    const plan = planLayout([b('a', 40, [200, 200, 200])], STEPS, 1, 300, 6, 10);
    expect(plan.tile).toBe(76);
    expect(plan.overflowing).toBe(true);
    const segs = plan.columns.flat();
    expect(segs.every((x) => x.key === 'a')).toBe(true);
    // 列数の上限を超えてでも**全部の品目を置く**（隠すより、はみ出しても見せる）
    expect(segs[0].from).toBe(0);
    expect(segs[segs.length - 1].to).toBe(3);
    for (let i = 1; i < segs.length; i++) expect(segs[i].from).toBe(segs[i - 1].to);
  });

  it('全部の塊が必ずどこかの列に入る（1 つも落とさない）', () => {
    const blocks = Array.from({ length: 13 }, (_, i) => b(`c${i}`, 40, [44, 44, 44]));
    const plan = planLayout(blocks, STEPS, 7, 800, 6, 10);
    expect(plan.columns.flat().map((x) => x.key).sort()).toEqual(blocks.map((x) => x.key).sort());
  });
});

describe('balanceColumns — 列の高さを揃える（大王裁定 2026-09-20「按面积平均分」）', () => {
  // 枠 0・札 10 枚（各 50・隙間 0）の分類を 4 つ。容量 2000・4 列。
  // 詰めるだけなら [3,1] のように前へ寄る。均せば各列 1 分類（500）ずつ。
  const blocks = ['a', 'b', 'c', 'd'].map((k) => b(k, 0, Array(10).fill(50)));
  const heightOf = (col: { key: string; from: number; to: number }[]) =>
    col.reduce((h, s) => h + (s.to - s.from) * 50, 0);

  it('🔴 blocks: 分類を丸ごと置ける範囲で、最も高い列が最も低くなる', () => {
    const cols = balanceColumns(blocks, 0, 0, 0, 2000, 4, 'blocks')!;
    expect(cols.length).toBe(4);
    expect(Math.max(...cols.map(heightOf))).toBe(500);
    // 分類は割れていない
    expect(cols.flat().every((s) => s.parts === 1)).toBe(true);
  });

  it('none（詰めるだけ）は前の列へ寄る —— 均す前の姿との対照', () => {
    const packed = assignColumns(blocks, 0, 0, 0, 2000, 4)!;
    expect(Math.max(...packed.map(heightOf))).toBe(2000);
  });

  it('planLayout(balance=blocks) は収まる置き方を均してから返す', () => {
    const plan = planLayout(blocks, [50], 4, 2000, 0, 0, 'blocks');
    expect(plan.overflowing).toBe(false);
    expect(Math.max(...plan.columns.map(heightOf))).toBe(500);
  });
});

describe('nameSizeClass — 長い品名は字を小さくする（草図 B）', () => {
  it('9 字未満は変えない・9/11/14 字で一段ずつ下がる', () => {
    expect(nameSizeClass('銅A')).toBe('');
    expect(nameSizeClass('アルミサッシ')).toBe('');          // 6 字
    expect(nameSizeClass('ブレーカー（付物あり）')).toBe('text-[0.79em]'); // 11 字（括弧も 1 字）
  });
  it('🔴 境目は「以上」', () => {
    expect(nameSizeClass('あ'.repeat(8))).toBe('');
    expect(nameSizeClass('あ'.repeat(9))).toBe('text-[0.86em]');
    expect(nameSizeClass('あ'.repeat(10))).toBe('text-[0.86em]');
    expect(nameSizeClass('あ'.repeat(11))).toBe('text-[0.79em]');
    expect(nameSizeClass('あ'.repeat(13))).toBe('text-[0.79em]');
    expect(nameSizeClass('あ'.repeat(14))).toBe('text-[0.72em]');
  });
});

describe('balanceColumns(big) — 大きい分類だけ割って均す', () => {
  // 大 12 件（600）＋ 小 2 件（100）× 3。容量 1000・2 列。
  // free なら小分類まで割れる。big は小分類を丸ごと保ち、大分類だけ割って [450,450] に近づける。
  const big = b('big', 0, Array(12).fill(50));
  const smalls = ['s1', 's2', 's3'].map((k) => b(k, 0, [50, 50]));
  const heightOf = (col: { key: string; from: number; to: number }[]) =>
    col.reduce((h, s) => h + (s.to - s.from) * 50, 0);

  it('🔴 小分類（6 件未満）は割れない・大分類は割れる', () => {
    const cols = balanceColumns([big, ...smalls], 0, 0, 0, 1000, 2, 'big')!;
    const segs = cols.flat();
    for (const k of ['s1', 's2', 's3']) expect(segs.filter((x) => x.key === k).length).toBe(1);
    expect(segs.filter((x) => x.key === 'big').length).toBeGreaterThan(1);
    expect(Math.max(...cols.map(heightOf))).toBeLessThanOrEqual(500);
  });

  it('free は境目で分類を割って平らにする・big は小分類を保つ（対照）', () => {
    // 4 件 × 3 分類（各 100）を容量 200・2 列へ。合計 300 なので平らにするなら [150,150]、
    // それには s2 を 2+2 に割るしかない（1+1 の尾は作れない規則なので、2 件の分類では割れない）。
    // big は 6 件未満を割らないので [100,200] 止まり。
    const three = ['s1', 's2', 's3'].map((k) => b(k, 0, [25, 25, 25, 25]));
    const heightOf = (col: { key: string; from: number; to: number }[]) =>
      col.reduce((h, s) => h + (s.to - s.from) * 25, 0);
    const free = balanceColumns(three, 0, 0, 0, 200, 2, 'free')!;
    expect(Math.max(...free.map(heightOf))).toBe(150);
    expect(free.flat().filter((x) => x.key === 's2').length).toBe(2);
    const big = balanceColumns(three, 0, 0, 0, 200, 2, 'big')!;
    expect(big.flat().every((x) => x.parts === 1)).toBe(true);
    expect(Math.max(...big.map(heightOf))).toBe(200);
  });
});

describe('evenColumns — 1 件だけの尾を作らない', () => {
  it('🔴 残り 1 件が入らないなら、前の列から 1 件戻して 2 件の尾にする（7+1 → 6+2）', () => {
    // s(2×100)・big(8×100)・t(1×710)、容量 920・2 列。目標 855 → 列 1 は s + big 7 件（900）が目標に近く、
    // 8 件目は容量超え。残り 1 件をそのまま次の列へ送ると 1 件の尾になる —— 1 件戻して 6+2 にする。
    const s = b('s', 0, [100, 100]);
    const big = b('big', 0, Array(8).fill(100));
    const t = b('t', 0, [710]);
    const cols = evenColumns([s, big, t], 0, 0, 0, 920, 2, 'free')!;
    expect(cols).not.toBeNull();
    const segs = cols.flat().filter((x) => x.key === 'big');
    expect(segs.map((x) => x.to - x.from)).toEqual([6, 2]);
    expect(cols.flat().reduce((n, x) => n + (x.to - x.from), 0)).toBe(11);
  });

  it('🔴 列の境目で分類を 1 件だけ置いて切らない（取り消して塊ごと次へ）', () => {
    // s1（2 件・各 30＝60）＋ big（枠 40・3 件×50）。2 列・目標 125。
    // 目標に寄せるだけなら col1 = s1 + big 1 件（150）で切って big が 1+2 に割れる。
    const s1 = b('s1', 0, [30, 30]);
    const big = b('big', 40, [50, 50, 50]);
    const cols = evenColumns([s1, big], 0, 0, 0, 1000, 2, 'free')!;
    expect(cols).not.toBeNull();
    const segs = cols.flat();
    expect(segs.filter((x) => x.key === 'big').length).toBe(1);   // 割れていない
    expect(segs.every((x) => x.to - x.from >= 2)).toBe(true);     // 尾が 1 件の段は無い
    expect(cols.flat().reduce((n, x) => n + (x.to - x.from), 0)).toBe(5); // 1 件も落とさない
  });
});

describe('namesFingerprint — 測定キャッシュの鍵', () => {
  it('🔴 品名が変われば指紋も変わる（改名しても古い測定値を使わないため）', () => {
    expect(namesFingerprint(['銅A', '銅B'])).not.toBe(namesFingerprint(['銅A', '銅C']));
    expect(namesFingerprint(['銅A'])).not.toBe(namesFingerprint(['銅A', '銅B']));
  });

  it('🔴 区切りが効いている（「AB」+「C」と「A」+「BC」は別物）', () => {
    expect(namesFingerprint(['AB', 'C'])).not.toBe(namesFingerprint(['A', 'BC']));
  });

  it('同じ品名なら同じ（キャッシュが命中するため）', () => {
    expect(namesFingerprint(['鉄くず', 'H鋼'])).toBe(namesFingerprint(['鉄くず', 'H鋼']));
  });

  it('順番が変われば変わる（並べ替えは高さを変えないが、鍵としては別で構わない）', () => {
    expect(namesFingerprint(['A', 'B'])).not.toBe(namesFingerprint(['B', 'A']));
  });
});
