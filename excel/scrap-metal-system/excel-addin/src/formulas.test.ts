import { describe, expect, it } from 'vitest';
import { calcSlipTotals, calculateLine } from '@calc';
import { AMOUNT, DUST, NET, SLIP_TOTAL, TAX, evaluate, excelRound, ledgerFormulas, render, staleFormulaColumns } from './formulas';

/** 1 行を式で算出（Excel と同じ順: ダスト引 → 正味 → 金額） */
function viaFormulas(g: number, e: number, rate: number, wd: number, price: number, kind = '買取') {
  const row: Record<string, number | string> = { 区分: kind, 総重量: g, 皮重: e, ダスト率: rate, 重量引: wd, 単価: price };
  const env = { get: (c: string) => row[c], sumBy: () => 0 };
  row['ダスト引'] = evaluate(DUST, env);
  row['正味'] = evaluate(NET, env);
  row['金額'] = evaluate(AMOUNT, env);
  return { dustDeduction: row['ダスト引'], netWeight: row['正味'], amount: row['金額'] };
}

function totalsViaFormulas(amounts: number[], kind = '買取', taxRate: number | '' = '') {
  const sum = amounts.reduce((a, b) => a + b, 0);
  const row: Record<string, number | string> = { 区分: kind, 税率: taxRate };
  const env = { get: (c: string) => row[c], sumBy: () => sum };
  row['伝票合計'] = evaluate(SLIP_TOTAL, env);
  row['消費税'] = evaluate(TAX, env);
  return { totalAmount: row['伝票合計'], taxAmount: row['消費税'] };
}

// 決まった乱数（毎回同じ組）
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}

describe('台帳の式 ＝ calculation.ts（同じ入力で同じ金額）', () => {
  const edge: [number, number, number, number, number][] = [
    [1820, 1240, 5, 0, 40], // 草稿 1 行目
    [86.5, 0, 0, 1.5, 350],
    [42.3, 0, 0, 0, 650],
    [100, 0, 0.29, 0, 1], // 0.29×100 の 2 進誤差
    [100, 0, 0.705, 0, 33], // 0.705 の誤差
    [10.3, 0, 0, 0, 267],
    [1, 0, 0, 0, 33],
    [12.35, 0, 3, 0, 1234],
    [5, 10, 0, 0, 40], // 皮重 > 総重量 → 正味 0
    [999999.99, 0.01, 12.5, 3.33, 9999],
  ];
  it.each(edge)('境界: 総%s 皮%s ダスト%s%% 引%s 単価%s', (g, e, r, w, p) => {
    expect(viaFormulas(g, e, r, w, p)).toEqual(calculateLine(g, e, r, w, p, true));
    expect(viaFormulas(g, e, r, w, p, '販売')).toEqual(calculateLine(g, e, r, w, p, false));
  });

  it('台帳の式でも 116.85kg × ¥33 → ¥3,855、2 行 116.95kg × ¥33 → 各 3,855・合計 ¥7,710', () => {
    expect(viaFormulas(116.85, 0, 0, 0, 33).amount).toBe(3855);
    const a = viaFormulas(116.95, 0, 0, 0, 33).amount;
    expect(a).toBe(3855);
    expect(totalsViaFormulas([a, a]).totalAmount).toBe(7710);
    expect(viaFormulas(1, 0, 0, 0, 33, '販売').amount).toBe(33);
  });

  it('乱数 5,000 行（重量 0.01kg 刻み・ダスト 0〜20% 0.1 刻み・単価 1〜2,000 円）', () => {
    const r = rng(20261117);
    for (let i = 0; i < 5000; i++) {
      const g = Math.round(r() * 300000) / 100;
      const e = Math.round(r() * g * 100) / 100;
      const rate = r() < 0.5 ? 0 : Math.round(r() * 200) / 10;
      const wd = r() < 0.7 ? 0 : Math.round(r() * 1000) / 100;
      const p = Math.round(r() * 2000) || 1;
      const sale = i % 2 === 1;
      const a = viaFormulas(g, e, rate, wd, p, sale ? '販売' : '買取');
      const b = calculateLine(g, e, rate, wd, p, !sale); // 買取は行ごとに 5 円切下・販売はしない
      if (a.amount !== b.amount || a.netWeight !== b.netWeight || a.dustDeduction !== b.dustDeduction) {
        throw new Error(`不一致 #${i}: ${JSON.stringify({ g, e, rate, wd, p, a, b })}`);
      }
    }
  });

  it('伝票合計・消費税: 5 円向下取整と内税逆算', () => {
    for (const amounts of [[22040, 29750, 27495], [33, 41], [4], [0], [3995], [12345678, 1, 2]]) {
      const sum = amounts.reduce((a, b) => a + b, 0);
      expect(totalsViaFormulas(amounts)).toEqual(calcSlipTotals('PURCHASE', sum));
    }
    const r = rng(7);
    for (let i = 0; i < 2000; i++) {
      const sum = Math.floor(r() * 5_000_000);
      expect(totalsViaFormulas([sum])).toEqual(calcSlipTotals('PURCHASE', sum));
    }
  });

  it('販売: 税抜の和 ＋ 外税 10%（四捨五入）', () => {
    for (const amounts of [[22040, 29750, 27495], [33, 41], [4], [5], [15], [0], [3995], [12345678, 1, 2]]) {
      const sum = amounts.reduce((a, b) => a + b, 0);
      expect(totalsViaFormulas(amounts, '販売')).toEqual(calcSlipTotals('SALE', sum, 10));
    }
    const r = rng(11);
    for (let i = 0; i < 2000; i++) {
      const sum = Math.floor(r() * 5_000_000);
      expect(totalsViaFormulas([sum], '販売')).toEqual(calcSlipTotals('SALE', sum, 10));
    }
  });
});

describe('販売の税率は台帳の「税率」列（客の販売税率・空＝会社既定 10%）', () => {
  // 後端 SlipTaxCalculator.resolveRate / normalizeRate と同じ: 空・負・100 超は 10、0 は 0（免税の客）
  const cases: Array<[number | '', number | null]> = [['', null], [8, 8], [10, 10], [0, 0], [5.5, 5.5], [150, 150], [-1, -1]];
  it('式の評価 ＝ calcSlipTotals(SALE, 和, 率)', () => {
    for (const [cell, rate] of cases) {
      for (const amounts of [[22040, 29750, 27495], [15], [3995], [-500, 120], [0]]) {
        const sum = amounts.reduce((a, b) => a + b, 0);
        expect(totalsViaFormulas(amounts, '販売', cell), `率 ${cell} 和 ${sum}`).toEqual(calcSlipTotals('SALE', sum, rate));
      }
    }
  });
  it('買取は税率列を見ない（内税 10% 固定）', () => {
    expect(totalsViaFormulas([10000], '買取', 8)).toEqual(calcSlipTotals('PURCHASE', 10000));
  });
});

describe('Excel に書く文字列', () => {
  it('構造化参照で書かれ、評価したのと同じ木から出ている', () => {
    expect(render(AMOUNT)).toBe('IF(([@区分]="販売"),INT(ROUND(([@正味]*[@単価]),6)),(INT(ROUND((INT(ROUND(([@正味]*[@単価]),6))/5),6))*5))');
    expect(render(SLIP_TOTAL)).toBe('IF(([@区分]="販売"),(SUMIFS([金額],[伝票番号],[@伝票番号])+ROUND(ROUND(((SUMIFS([金額],[伝票番号],[@伝票番号])*IF(([@税率]=""),10,IF((0<=[@税率]),IF(([@税率]<=100),[@税率],10),10)))/100),6),0)),(INT(ROUND((SUMIFS([金額],[伝票番号],[@伝票番号])/5),6))*5))');
    const f = ledgerFormulas();
    for (const v of Object.values(f)) expect(v!.startsWith('=')).toBe(true);
    expect(f.ダスト引).toContain('[@ダスト率]');
  });

  it('Excel の ROUND は 0 から遠い方へ', () => {
    expect(excelRound(2.5, 0)).toBe(3);
    expect(excelRound(-2.5, 0)).toBe(-3);
    expect(excelRound(0.285, 2)).toBe(0.29);
  });
});

describe('前からある台帳の式が古いままにならない（5 円切下を足した時の様に、列は同じで式だけ変わる）', () => {
  const want = ledgerFormulas();
  it('今の式と同じなら書き直さない', () => expect(staleFormulaColumns(want)).toEqual([]));
  it('金額の式が古い（行の 5 円切下なし）→ 金額列を書き直す', () => {
    expect(staleFormulaColumns({ ...want, 金額: '=INT(ROUND(([@正味]*[@単価]),6))' })).toEqual(['金額']);
  });
  it('Excel が返す大小文字の違いは同じと見なす', () => {
    expect(staleFormulaColumns({ ...want, 金額: want.金額!.toLowerCase() })).toEqual([]);
  });
});
