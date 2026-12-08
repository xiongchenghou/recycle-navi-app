import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRINT_GROUP_CELLS, PRINT_KEY_CELL, PRINT_STATE_CELLS, printGroupFormulas, printKeyFormula, printStateFormulas, provisionalPaperFormula } from './printSheet';

/** 統括窗 11-18: 印刷シートに「n/N」（続き伝票の何枚目か）。Web の紙「2/3 続き No.38937」「3 枚合計」と同じ情報 */
describe('印刷シートの n/N', () => {
  const f = printGroupFormulas('伝票台帳');
  it('組は clientId で引く（同じ clientId の伝票番号を小さい順）', () => {
    expect(f.mark).toMatch(/伝票台帳\[clientId\]/);
    expect(f.mark).toMatch(/SORT\(UNIQUE\(FILTER\(伝票台帳\[伝票番号\]/);
  });
  it('1 枚だけなら何も出さない・2 枚目以降は「続き No.先頭」', () => {
    expect(f.mark).toMatch(/IF\(n<=1,""/);
    expect(f.mark).toMatch(/"\/"&n/);
    expect(f.mark).toMatch(/続き No\."&INDEX\(g,1\)/);
  });
  it('最後の 1 枚に組の合計（枚ごとの伝票合計を足す）', () => {
    expect(f.total).toMatch(/伝票台帳\[伝票合計\]/);
    expect(f.total).toMatch(/枚合計/);
    expect(f.total).toMatch(/k<n/);
  });
  it('印刷範囲に入る場所に置く', () => {
    expect(PRINT_GROUP_CELLS).toEqual({ mark: 'G3', total: 'G29' });
    const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
    expect(src).toMatch(/PRINT_AREA = 'A3:G29'/);
    expect(src).toMatch(/setPrintArea\(PRINT_AREA\)/);
  });
  it('前からある工作簿の印刷シートにも足す（作り直しを待たない）', () => {
    const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
    expect(src).toMatch(/upgradePrint\(/);
  });
});

it('この組の枚の一覧（B1 の ▼ の元）: 同じ組の伝票番号を横に並べる', () => {
  const f = printGroupFormulas('伝票台帳');
  expect(f.list).toMatch(/^=LET\(c,XLOOKUP\(\$I\$2,伝票台帳\[伝票番号\],伝票台帳\[clientId\],""\),/);
  expect(f.list).toMatch(/TRANSPOSE\(g\)\)$/);
});

/** 統括窗 11-18: 紙の仮番（続きの「-n」も）で Excel の印刷シートが引けること（Web は仮番で探せる・口径を揃える） */
describe('印刷シートは仮番でも引ける（同期後に伝票番号が正式番号へ替わっても）', () => {
  const k = printKeyFormula('伝票台帳');
  it('B1 を台帳の伝票番号に直す欄を印刷範囲の外に置く', () => {
    expect(PRINT_KEY_CELL).toBe('I2');
  });
  it('まず伝票番号そのもの（大文字小文字は問わない・数字の打ち込みも）', () => {
    expect(k).toMatch(/^=LET\(b,TRIM\(\$B\$1&""\)/);
    expect(k).toMatch(/XLOOKUP\(b,v&"",v\)/);
  });
  it('次に台帳の「仮番」列（1 枚目＝組の先頭）', () => {
    expect(k).toMatch(/q,伝票台帳\[仮番\]&""/);
    expect(k).toMatch(/FILTER\(v,q=b\)/);
  });
  it('続きの「-n」: 最後の「-」の前が仮番、後ろが何枚目（組の n 番目の伝票番号）', () => {
    expect(k).toMatch(/SUBSTITUTE\(b,"-","@",d\)/);
    expect(k).toMatch(/FILTER\(v,q=base\)/);
    expect(k).toMatch(/n>=2,n<=ROWS\(h\)/);
    expect(k).toMatch(/INDEX\(h,n\)/);
  });
  it('紙の中身・n/N・▼ の一覧はすべてこの欄で引く（B1 を直接引かない）', () => {
    const f = printGroupFormulas('伝票台帳');
    for (const x of [f.mark, f.total, f.list]) expect(x).not.toMatch(/\$B\$1/);
    expect(f.list).toMatch(/XLOOKUP\(\$I\$2,/);
    const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
    const body = src.slice(src.indexOf('function buildPrint'), src.indexOf('/** 仮番の伝票だけ'));
    expect(body).not.toMatch(/\[伝票番号\]=\$B\$1|XLOOKUP\(\$B\$1/);
    expect(body).toMatch(/PRINT_KEY_CELL/);
  });
  it('紙の仮番の行は台帳の書き方（B1 の打ち方＝小文字などを写さない）', () => {
    const f = provisionalPaperFormula('伝票台帳');
    expect(f).not.toMatch(/\$B\$1/);
    expect(f).toMatch(/^=LET\(r,\$I\$2,v,伝票台帳\[伝票番号\],q,伝票台帳\[仮番\]&"",/);
    // 同期済: 台帳の仮番列＋組の何枚目（2 枚目から「-n」）
    expect(f).toMatch(/XLOOKUP\(r,v,q\)/);
    expect(f).toMatch(/"仮番 "&p&IF\(m>1,"-"&m,""\)&"（No\."&r&"）"/);
    // 未同期: I2 は台帳の伝票番号そのもの（printKeyFormula が台帳の値を返す）
    expect(f).toMatch(/"仮番 "&r&"（正式番号は後日）"/);
    expect(printKeyFormula('伝票台帳')).toMatch(/XLOOKUP\(b,v&"",v\)/);
  });
  it('前からある工作簿も中身の式を書き直す（upgradePrint が式を全部書く）', () => {
    const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
    const up = src.slice(src.indexOf('async function upgradePrint'), src.indexOf('// 下ごしらえは'));
    expect(up).toMatch(/writePrintBody\(s\)/);
  });
});

it('「次の手書き仮番」は B1 の ▼ に隠れない 2 行目へ（C1 は空ける）', () => {
  const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
  expect(src).toMatch(/getRange\('A2:B2'\)\.formulas = \[\['次の手書き仮番', F_NEXT_HAND\]\]/);
  expect(src).not.toMatch(/getRange\('C1:D1'\)\.formulas = \[\['次の手書き仮番'/);
  const up = src.slice(src.indexOf('async function upgradePrint'), src.indexOf('// 下ごしらえは'));
  expect(up).toMatch(/getRange\('C1:D1'\)\.clear\(/);
});

it('印刷シートの LET は名前の大文字小文字違いを使わない（Excel では同じ名前・K と k で「No.3」になった）', () => {
  const all = [printKeyFormula('伝票台帳'), provisionalPaperFormula('伝票台帳'), ...Object.values(printGroupFormulas('伝票台帳'))];
  for (const f of all) {
    const names = [...f.matchAll(/(?:LET\(|,)([A-Za-z_]\w*),/g)].map((m) => m[1]);
    const seen = new Map<string, string>();
    for (const n of names) {
      const low = n.toLowerCase();
      expect(seen.get(low) ?? n, f).toBe(n);
      seen.set(low, n);
    }
  }
});

/** 草稿 v3: 拉回で台帳が Web の内容に替わったときの印刷シート（統括窗 11-18） */
describe('印刷シート: Web の変更・作廃・要選択', () => {
  const f = printStateFormulas('伝票台帳');
  it('作廃の伝票: 紙の中（印刷範囲）に大きく「作廃」', () => {
    expect(PRINT_STATE_CELLS.void).toBe('D3');
    expect(f.void).toMatch(/伝票台帳\[状態\]/);
    expect(f.void).toMatch(/="作廃"/);
  });
  it('「※未同期」は未同期・要確認だけ（完了・作廃・要選択の紙に未同期と出さない）', () => {
    expect(f.state).toMatch(/s="未同期"/);
    expect(f.state).toMatch(/s="要確認"/);
    expect(f.state).not.toMatch(/s="同期済"/);
    expect(f.state).toMatch(/s="要選択"/);
  });
  it('Web の変更は印刷範囲の外（紙に出ない）に「最後の変更」', () => {
    expect(PRINT_STATE_CELLS.web).toBe('I4');
    expect(f.web).toMatch(/伝票台帳\[最後の変更\]/);
  });
  it('🔴 作廃の伝票には「紙はこの内容で出ます」と言わない（11-18 実機 I4）', () => {
    expect(f.web).toMatch(/s="作廃"/);
    expect(f.web).toContain('この伝票は作廃です。紙は渡さないでください');
    expect(f.web).toContain('紙はこの内容で出ます'); // 作廃でない時は前のまま
  });
  it('excelBook が書く（新しい工作簿も前からある工作簿も）', () => {
    const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
    expect(src).toMatch(/printStateFormulas\(/);
    expect(src).not.toMatch(/s="同期済"\),""\s*,\s*"※未同期/);
  });
});
