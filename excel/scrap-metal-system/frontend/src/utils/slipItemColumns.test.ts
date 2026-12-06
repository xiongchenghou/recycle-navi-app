import { describe, it, expect } from 'vitest';
// CSS 本体を読んで検算する。字号の段は CSS にしか無いので、ここを写経すると
// 「CSS だけ変わって門番が気づかない」形に戻る（2026-09-16 に実際そうなった）。
import entryCss from '../styles/index.css?raw';
import {
  SLIP_ITEM_COLUMNS,
  TABLE_MIN_WIDTH_PX,
  PRODUCT_NAME_FLOOR_PX,
  fixedColumnsTotal,
  productNameGuaranteedWidth,
  overflowingColumns,
  contentWidthPx,
  distributedWidths,
  CELL_PADDING_PX,
  fitFinancialColumnWidths,
  FONT_STEPS,
  FONT_STEPS_DOWN,
  requiredTableWidth,
  entryFontPxForContainer,
  scaledColumnWidths,
} from './slipItemColumns';

/**
 * 品目明細の幅予算テスト。
 *
 * ここが赤くなったら「SlipForm.tsx の列幅を変えたのに予算書を更新していない」か
 * 「予算そのものが破綻している（数字が入り切らない列がある）」のどちらか。
 * 8888 が 888 に見える回帰を二度と起こさないための門番。
 */
describe('slipItemColumns 幅予算', () => {
  it('全列の maxContent が列の内寸に収まる（切り捨てゼロ）', () => {
    expect(overflowingColumns()).toEqual([]);
  });

  it('品名の最低保証幅が可読底線 194px を下回らない', () => {
    expect(productNameGuaranteedWidth()).toBeGreaterThanOrEqual(PRODUCT_NAME_FLOOR_PX);
  });

  it('固定列の合計 = テーブル min-width（全列固定なので、合計がそのまま底線）', () => {
    expect(fixedColumnsTotal()).toBe(TABLE_MIN_WIDTH_PX);
  });

  // ⚠️ かつて品名だけが弾性列で、table-fixed の余剰を**全部**受けていた。
  //    1440 の画面で品名が 459px（全角32文字ぶん）を占め、実在する最長品名
  //    「タイヤ小（15インチ以下）」= 全角12文字（192px）の 2.4 倍を空けていた。
  //    数字列はどれも余裕 5.5〜8.5px しか無いのに、である。
  //    全列固定にすると table-fixed は余剰を**比例配分**するので、広い画面では全列が一緒に太る。
  it('弾性列は 1 つも無い — 余剰は比例配分され、品名が独り占めしない', () => {
    const flexible = SLIP_ITEM_COLUMNS.filter((c) => c.widthClass === null);
    expect(flexible.map((c) => c.id)).toEqual([]);
  });

  it('品名は実在する最長品名（全角12文字）が収まる', () => {
    const col = SLIP_ITEM_COLUMNS.find((c) => c.id === 'productName')!;
    expect(col.widthPx).not.toBeNull();
    expect(col.widthPx!).toBeGreaterThanOrEqual(PRODUCT_NAME_FLOOR_PX);
    // 内寸に「タイヤ小（15インチ以下）」が入ること（全角=16px で数える）
    const inner = col.widthPx! - CELL_PADDING_PX - col.innerPaddingPx;
    expect(contentWidthPx('タイヤ小（15インチ以下）')).toBeLessThanOrEqual(inner);
  });

  it('広い画面では全列が比例で太る — 品名だけが伸びない', () => {
    const at1128 = distributedWidths(1128);
    const at1347 = distributedWidths(1347);
    // 品名の伸び率と、数字列の伸び率が同じであること
    const nameRatio = at1347.productName / at1128.productName;
    for (const id of ['grossWeight', 'unitPrice', 'amount', 'dust']) {
      expect(at1347[id] / at1128[id]).toBeCloseTo(nameRatio, 1);
      expect(at1347[id]).toBeGreaterThan(at1128[id]); // 実際に太る
    }
  });

  it('1440 の画面（表幅 1347 実測）で品名は 340px 未満に収まる', () => {
    // 改修前は 459px だった。いまは約 326px（2026-11-08 に品名の基準を 316 に正したため 309 → 326）。
    // 独り占めが解消できていればよい（余剰は全列に比例配分）
    expect(distributedWidths(1347).productName).toBeLessThan(340);
  });

  // ⚠️ この表の innerPaddingPx は「セル内で**幅を食う兄弟要素**」も数える規約
  //    （ダスト列の `56 + 6 + 16` が先例）。品名セルは
  //    枠 border(2) + input の px-1(8) + 商品選択▼(28) + 非kg単位チップ(22)。
  //    ここを 24 と過小申告していたせいで、予算テストが緑のまま実画面では
  //    最長品名が 10px 切れていた（2026-08-09 の対抗査読で発覚）。
  //    **数え落とすと、この予算書は嘘をついたまま緑になる。**
  it('品名の innerPaddingPx が兄弟要素（商品選択▼ w-7 = 28px）を数え落としていない', () => {
    const col = SLIP_ITEM_COLUMNS.find((c) => c.id === 'productName')!;
    expect(col.innerPaddingPx).toBeGreaterThanOrEqual(50);
  });

  it('雑質率の小数4桁と100%も16pxで見切れない', () => {
    const rateTextWidth = 76 - 4 - 2; // 固定76px、px-0.5、border。クリア釦は枠の外
    for (const value of ['100', '100.00', '12.50', '99.9999']) {
      expect(contentWidthPx(value)).toBeLessThanOrEqual(rateTextWidth);
    }
  });

  it('表そのものが1400px以上なら18px文字と82px雑質率欄を収められる', () => {
    expect(overflowingColumns(SLIP_ITEM_COLUMNS, 1400, 18)).toEqual([]);
    expect(contentWidthPx('99.9999') * 18 / 16).toBeLessThanOrEqual(84 - 4 - 2);
  });

  it('非kgの単位チップを含めても長いタイヤ品名が収まる', () => {
    const name = SLIP_ITEM_COLUMNS.find(c => c.id === 'productName')!;
    expect(name.innerPaddingPx).toBeGreaterThanOrEqual(2 + 8 + 28 + 22 + 30);
    expect(contentWidthPx('タイヤ小（15インチ以下）')).toBeLessThanOrEqual(
      name.widthPx! - CELL_PADDING_PX - name.innerPaddingPx,
    );
  });

  it('列 id に重複が無い', () => {
    const ids = SLIP_ITEM_COLUMNS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('入力主経路の並び: 正味 → 単価 → 金額 が隣接（Enter 動線の前提）', () => {
    const ids = SLIP_ITEM_COLUMNS.map((c) => c.id);
    const net = ids.indexOf('netWeight');
    expect(ids[net + 1]).toBe('unitPrice');
    expect(ids[net + 2]).toBe('amount');
  });

  it('文字幅モデル: 実データの代表値が期待通りに算出される', () => {
    // 金額の本番級の値。モデルが過小評価すると予算テストが嘘をつくので固定する。
    // ⚠️ 定数は実ブラウザ実測（tabular-nums・16px）: 数字/¥ = 10.2 / '.' ',' = 5.0 /
    //    '-' = 7.35 / ASCII = 9.0 / 全角 = 16.0。安全側へ丸めた値を使っている。
    //    2026-09-16 まで数字を 9.5 としていて、実測より 7% 短い尺で全部を測っていた。
    expect(contentWidthPx('¥13,206,000')).toBeCloseTo(10.5 + 8 * 10.5 + 2 * 5.15, 6);
    expect(contentWidthPx('99999.9')).toBeCloseTo(6 * 10.5 + 5.15, 6);
    // 実測との照合（実ブラウザで input 自身に入れて測った値。モデルは必ず「以上」であること）
    // ⚠️ 実測「そのもの」と比べること。切り捨てた地板値（66/99/196）と比べた版では、
    //    font-weight 700 で模型のほうが短いのに断言が通っていた。
    expect(contentWidthPx('99999.9')).toBeGreaterThanOrEqual(67.83);          // 700 実測
    expect(contentWidthPx('¥-99,999.99')).toBeGreaterThanOrEqual(101.38);     // 700 実測
    expect(contentWidthPx('タイヤ小（15インチ以下）')).toBeGreaterThanOrEqual(196.9);
  });
});

describe('formatted financial column widths', () => {
  it('keeps normal values and empty rows at the existing static width contract', () => {
    const base = (id: string) => SLIP_ITEM_COLUMNS.find(c => c.id === id)!.widthPx!;
    const expected = { unitPrice: base('unitPrice'), amount: base('amount'), tableMinWidth: TABLE_MIN_WIDTH_PX };
    expect(fitFinancialColumnWidths([])).toEqual(expected);
    expect(fitFinancialColumnWidths([
      { unitPrice: '', amount: '' },
      { unitPrice: '¥120.50', amount: '¥123,456' },
      { unitPrice: '¥-999.99', amount: '¥-1,234,567' },
    ])).toEqual(expected);
  });

  it('fits the additional digit produced by negative-amount reverse calculation', () => {
    const result = fitFinancialColumnWidths([{ unitPrice: '¥-1,000,000', amount: '¥-100,000,000' }]);
    expect(result.unitPrice).toBe(160);
    expect(result.amount).toBe(181);
    // 基線も字号で伸びるので、増分は「その字号での基礎幅」から測る
    expect(result.tableMinWidth).toBe(
      TABLE_MIN_WIDTH_PX
      + (result.unitPrice - SLIP_ITEM_COLUMNS.find(c => c.id === 'unitPrice')!.widthPx!)
      + (result.amount - SLIP_ITEM_COLUMNS.find(c => c.id === 'amount')!.widthPx!),
    );
    for (const [id, value] of [['unitPrice', '¥-1,000,000'], ['amount', '¥-100,000,000']] as const) {
      const column = SLIP_ITEM_COLUMNS.find(item => item.id === id)!;
      expect(result[id] - CELL_PADDING_PX - column.innerPaddingPx - contentWidthPx(value)).toBeGreaterThanOrEqual(12);
    }
  });

  it('finds each column maximum independently across rows, including an unusually long unit price', () => {
    const rows = Object.freeze([
      Object.freeze({ unitPrice: '¥-123,456,789.123456', amount: '¥500' }),
      Object.freeze({ unitPrice: '¥10', amount: '¥-100,000,000' }),
    ]);
    const result = fitFinancialColumnWidths(rows);
    expect(result.unitPrice).toBe(250);
    expect(result.amount).toBe(181);
    expect(result.tableMinWidth).toBe(fixedColumnsTotal() + (result.unitPrice - SLIP_ITEM_COLUMNS.find(c => c.id === 'unitPrice')!.widthPx!) + (result.amount - SLIP_ITEM_COLUMNS.find(c => c.id === 'amount')!.widthPx!));
  });

  it('shrinks back after long values are cleared without changing the static definitions', () => {
    const before = SLIP_ITEM_COLUMNS.map(column => ({ ...column }));
    expect(fitFinancialColumnWidths([{ unitPrice: '¥-1,000,000', amount: '¥-100,000,000' }]).amount).toBeGreaterThan(160);
    expect(fitFinancialColumnWidths([{ unitPrice: '¥1', amount: '¥100' }])).toEqual({
      unitPrice: SLIP_ITEM_COLUMNS.find(c => c.id === 'unitPrice')!.widthPx!,
      amount: SLIP_ITEM_COLUMNS.find(c => c.id === 'amount')!.widthPx!, tableMinWidth: TABLE_MIN_WIDTH_PX,
    });
    expect(SLIP_ITEM_COLUMNS).toEqual(before);
    expect(fixedColumnsTotal()).toBe(TABLE_MIN_WIDTH_PX);
  });
});

/**
 * 字号の段（`--entry-cell-font-w`）は CSS の容器クエリで決まる。
 * その各段が<b>列幅予算に収まっているか</b>を、CSS から読み出して検算する。
 *
 * <p>なぜ値を書き写さないか: 2026-09-16 に入力の字を 16px → 20px へ上げたとき、
 * 予算書（contentWidthPx は <b>16px 基準</b>）を一切触らなかったため、
 * 総重量・単価・品名が実ブラウザで切れていたのに <code>overflowingColumns()</code> は
 * 空配列を返し、このファイルの 51 例は<b>全部緑のまま</b>だった。
 * 門番が字号を知らなければ、字号を変えた事故は永遠に検出できない。</p>
 *
 * <p>段を足す・数値を変えるときは CSS 側だけ直せばよい — ここが自動で追いかける。</p>
 */
function fontStepsFromCss(css: string): { container: number; font: number }[] {
  const steps: { container: number; font: number }[] = [];
  // 既定値（容器クエリの外）。ファイル内で最初に現れるものが既定
  const base = css.match(/--entry-cell-font-w:\s*(\d+(?:\.\d+)?)px/);
  if (base) steps.push({ container: TABLE_MIN_WIDTH_PX, font: parseFloat(base[1]) });
  const block = /@container\s+entry-worksheet\s*\(\s*min-width:\s*(\d+(?:\.\d+)?)px\s*\)\s*\{([\s\S]*?)\n\}/g;
  let m: RegExpExecArray | null;
  while ((m = block.exec(css)) !== null) {
    const font = m[2].match(/--entry-cell-font-w:\s*(\d+(?:\.\d+)?)px/);
    if (font) steps.push({ container: parseFloat(m[1]), font: parseFloat(font[1]) });
  }
  return steps;
}

/** 下向きの段（max-width）を CSS から拾う。書いてある順＝広い順に返す */
function fontStepsDownFromCss(css: string): { container: number; font: number }[] {
  const steps: { container: number; font: number }[] = [];
  const block = /@container\s+entry-worksheet\s*\(\s*max-width:\s*(\d+(?:\.\d+)?)px\s*\)\s*\{([\s\S]*?)\n\}/g;
  let m: RegExpExecArray | null;
  while ((m = block.exec(css)) !== null) {
    const font = m[2].match(/--entry-cell-font-w:\s*(\d+(?:\.\d+)?)px/);
    if (font) steps.push({ container: parseFloat(m[1]), font: parseFloat(font[1]) });
  }
  return steps;
}

describe('字号の段と列幅予算（CSS から読んで検算する門番）', () => {
  const steps = fontStepsFromCss(entryCss);

  // 母数の申告。⚠️ <b>等式で照合する</b>こと。`>= 3` のような下限にすると
  // 「段を 1 つ足して、同時に 1 つ取りこぼす」形で門が黙って瞎になる
  // （例: `(min-width : 1600px)` のようにコロン前へ空白が 1 つ入るだけで失配する）。
  it('CSS に書いてある字号の段を 1 つ残らず取り出せている', () => {
    const declared = (entryCss.match(/--entry-cell-font-w\s*:/g) ?? []).length;
    const down = fontStepsDownFromCss(entryCss);
    expect(steps.length + down.length,
      `CSS の宣言 ${declared} 件に対し、解析できたのは上向き ${JSON.stringify(steps)} / 下向き ${JSON.stringify(down)}`)
      .toBe(declared);
    expect(steps[0]).toEqual({ container: TABLE_MIN_WIDTH_PX, font: 16 });
    // CSS の段と TS の FONT_STEPS が一字一句そろっていること。
    // ⚠️ この 2 つがずれると、画面は 18px で描いているのに列幅の見積もりは 16px、
    //    という食い違いが起きて金額が静かに切れる（2026-09-16 に実際に起きた形）。
    expect(steps.slice(1).map(s2 => ({ minContainerPx: s2.container, fontPx: s2.font })))
      .toEqual(FONT_STEPS.map(s2 => ({ ...s2 })));
    // しきい値の根拠: 表が TABLE_MIN × n まで広がれば全列が同時に足りる
    for (const step of FONT_STEPS) {
      expect(step.minContainerPx, `${step.fontPx}px の段`)
        .toBeGreaterThanOrEqual(Math.ceil(TABLE_MIN_WIDTH_PX * step.fontPx / 16));
      expect(entryFontPxForContainer(step.minContainerPx)).toBe(step.fontPx);
      expect(entryFontPxForContainer(step.minContainerPx - 1)).toBeLessThan(step.fontPx);
    }
    // 下向きの段: CSS と TS が一字一句そろっていること
    expect(down.map(d => ({ maxContainerPx: d.container, fontPx: d.font })))
      .toEqual(FONT_STEPS_DOWN.map(d => ({ ...d })));
    // 広い順に書いてあること（CSS は同特異度の後勝ちなので、narrower が後でないと効かない）
    for (let i = 1; i < down.length; i++) {
      expect(down[i].container, `下向きの段 ${i} が広い順に並んでいない`).toBeLessThan(down[i - 1].container);
      expect(down[i].font, `下向きの段 ${i}`).toBeLessThan(down[i - 1].font);
    }
    // 各段は「その字号で横スクロールを出さずに収まる」こと＝1 段上の必要幅の直下にいること
    for (const step of FONT_STEPS_DOWN) {
      const need = requiredTableWidth(step.fontPx);
      expect(need, `${step.fontPx}px の段は自分の必要幅に収まらない`).toBeLessThanOrEqual(step.maxContainerPx);
      expect(entryFontPxForContainer(step.maxContainerPx)).toBe(step.fontPx);
      expect(entryFontPxForContainer(step.maxContainerPx + 1)).toBeGreaterThan(step.fontPx);
    }
    // 16px は大王裁定で据え置く段。1366px 幅（容器 1284 実測・Windows 1288）で 16px のままであること
    expect(entryFontPxForContainer(1284), '1366px 幅で 16px から落ちてはいけない（裁定）').toBe(16);
    expect(entryFontPxForContainer(1288)).toBe(16);
    // 1280px 幅（容器 1202）は横スクロールを出さずに収まること
    expect(requiredTableWidth(entryFontPxForContainer(1202)),
      '1280×720 で表がはみ出す — 金額列が切れる').toBeLessThanOrEqual(1202);
    // 16px の段だけは裁定で許容 12px までのはみ出しを飲む。それ以外の段は 0 でなければならない
    for (const c of [1171, 1217, 1264, 1308, 1472, 1635]) {
      expect(requiredTableWidth(entryFontPxForContainer(c)), `容器 ${c}`).toBeLessThanOrEqual(c);
    }
    // 許容は 24px（2026-11-08・12 → 24。品名の一覧釦の予算を正したため。金額は右に留まる）
    const lowest16 = FONT_STEPS_DOWN[0].maxContainerPx + 1;
    expect(entryFontPxForContainer(lowest16)).toBe(16);
    expect(requiredTableWidth(16) - lowest16, '16px 段の許容はみ出しが 24px を超えた').toBeLessThanOrEqual(24);
    // 段は容器幅の昇順で、字も単調に大きくなること
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i].container, `段 ${i}`).toBeGreaterThan(steps[i - 1].container);
      expect(steps[i].font, `段 ${i}`).toBeGreaterThanOrEqual(steps[i - 1].font);
    }
  });

  it.each(fontStepsFromCss(entryCss))(
    '表 $container px で $font px の字にしても、どの列も maxContent を切らない',
    ({ container, font }) => {
      // 判断は overflowingColumns に一本化する。ここで式を書き直すと、
      // 「動的に広がる列」の扱いが 2 か所に分かれて片方だけ直る形に戻る。
      expect(
        overflowingColumns(SLIP_ITEM_COLUMNS, container, font),
        `表${container}px / ${font}px で入り切らない列`,
      ).toEqual([]);
    },
  );
});

describe('縮める段は固定部分を縮めない（2026-11-08・1100／1280 幅で数字が切れていた件）', () => {
  // 表がちょうど必要幅のとき（余剰の配分＝0）が一番苦しい。そこで全列が入ることを見る。
  // 旧い式は列幅を丸ごと f/16 倍していたので、kg の帯・消去釦まで縮め、ここで
  // 13px の総重量・重量引、14px のダスト kg が赤になる。
  it.each(FONT_STEPS_DOWN.map(s => s.fontPx))('%ipx で表が必要幅ちょうどでも、どの列も切れない', (font) => {
    expect(overflowingColumns(SLIP_ITEM_COLUMNS, requiredTableWidth(font), font)).toEqual([]);
  });

  it('文字以外の部分（td の余白＋入力の余白・帯・釦）は 16px のときと同じ幅を持つ', () => {
    for (const font of FONT_STEPS_DOWN.map(s => s.fontPx)) {
      const w = scaledColumnWidths(font);
      for (const c of SLIP_ITEM_COLUMNS) {
        if (c.maxContent === '') continue;
        expect(w[c.id] - CELL_PADDING_PX - c.innerPaddingPx, `${font}px の ${c.id} の文字の幅`)
          .toBeGreaterThanOrEqual(Math.floor(((c.widthPx ?? 0) - CELL_PADDING_PX - c.innerPaddingPx) * font / 16));
      }
    }
  });

  it('実測した窓の容器: 1280 幅（容器 1199）は 13px で横スクロール無し・1366 幅（容器 1284）は 16px で 24px 以内', () => {
    expect(entryFontPxForContainer(1199)).toBe(13);
    expect(requiredTableWidth(13)).toBeLessThanOrEqual(1199);
    expect(entryFontPxForContainer(1284)).toBe(16);
    expect(requiredTableWidth(16) - 1284).toBeLessThanOrEqual(24);
  });

  it('品名の予算は一覧釦 40＋右 4・消去釦 24＋6・単位札 20＋2 を数える（10-06 の釦の拡大を取りこぼさない）', () => {
    const pn = SLIP_ITEM_COLUMNS.find(c => c.id === 'productName')!;
    expect(pn.innerPaddingPx).toBeGreaterThanOrEqual(2 + 8 + 30 + 22 + 44);
    expect(pn.widthPx! - CELL_PADDING_PX - pn.innerPaddingPx).toBeGreaterThanOrEqual(contentWidthPx(pn.maxContent));
    // 尺より実物の字（ヒラギノ角ゴ semibold 16px 実測 198.78）が太いので、それも入ること
    expect(pn.widthPx! - CELL_PADDING_PX - pn.innerPaddingPx).toBeGreaterThanOrEqual(198.78);
  });
});
