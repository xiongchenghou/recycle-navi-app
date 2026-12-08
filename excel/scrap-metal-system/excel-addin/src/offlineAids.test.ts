/**
 * 断網の表の 3 つの穴埋め（大王 11-20）:
 *   ① 断網用の控え（名簿・品目）をいつ取ったか → 台帳 D2
 *   ② 品名は _品目 の ▼ から（違う名前は注意だけ・止めない）
 *   ③ 手書きが 7 行を超えたら次の仮番へ → 台帳 A2
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CACHE_AT_CELLS, DEVICE_MARK_CELL, F_CACHE_AT, F_HAND_OVERFLOW, F_NEXT_HAND, F_PRICE_AT, PRODUCT_LIST_ALERT, PRODUCT_LIST_SOURCE, cacheStamp, ledgerFormulas, staleFormulaColumns } from './formulas';
import { handOverflowNote, nextHandKey } from './provisional';

const book = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');

describe('① 断網用の控えの時刻（台帳 D2）', () => {
  it('人が読む字にする（名簿は年つき・品目は年なし、どちらも同じ形）', () => {
    expect(cacheStamp('2026/11/20 21:05')).toBe('11月20日 21:05');
    expect(cacheStamp('11/20 09:05')).toBe('11月20日 09:05');
    expect(cacheStamp('01/02 7:00')).toBe('1月2日 07:00');
    expect(cacheStamp('?')).toBe('?');
  });
  it('名簿と品目を取り直すたびに _端末 B8・B9 へ時刻を書く', () => {
    expect(CACHE_AT_CELLS).toEqual({ customers: 'B8', products: 'B9' });
    const cust = book.slice(book.indexOf('async writeCustomers('), book.indexOf('async readProducts('));
    const prod = book.slice(book.indexOf('async writeProducts('), book.indexOf('async showPrint('));
    expect(cust).toContain("writeCacheAt(ctx, 'customers', '名簿を取った時刻', at);");
    expect(prod).toContain("writeCacheAt(ctx, 'products', '品目を取った時刻', at);");
    expect(book).toMatch(/r\.values = \[\[label, cacheStamp\(at\)\]\];/);
  });
  it('D2 の式: 1 度も取っていない工作簿は「網のある所で一度開いて」・取ったら名簿と品目の時刻', () => {
    expect(F_CACHE_AT).toContain("'_端末'!$B$8");
    expect(F_CACHE_AT).toContain("'_端末'!$B$9");
    expect(F_CACHE_AT).toContain('まだありません → 網のある所で一度「開単」を開いてください');
    expect(F_CACHE_AT).toMatch(/"断網用の控え：名簿 "&.*&" ／ 品目 "&.*&" 更新"/);
    expect(book).toMatch(/getRange\('D2'\);\s+cached\.formulas = \[\[F_CACHE_AT\]\];/);
  });
});

describe('② 品名の ▼（_品目 から）', () => {
  it('一覧は品目表の品名列・注意（Warning）で止めない＝一覧が空でも手で書ける', () => {
    expect(PRODUCT_LIST_SOURCE).toBe('=INDIRECT("tblProducts[品名]")');
    const fn = book.slice(book.indexOf('function productDropdown('), book.indexOf('function writeCacheAt('));
    expect(fn).toContain("t.columns.getItem('品名').getDataBodyRange().dataValidation");
    expect(fn).toContain('inCellDropDown: true, source: PRODUCT_LIST_SOURCE');
    expect(fn).toContain('Excel.DataValidationAlertStyle.warning');
    expect(fn).not.toContain('.stop');
    expect(PRODUCT_LIST_ALERT.message.length).toBeLessThanOrEqual(225); // Excel の上限
    expect(PRODUCT_LIST_ALERT.title.length).toBeLessThanOrEqual(32);
  });
  it('前からある工作簿にも毎回かける（新しく表を作ったときだけではない）', () => {
    const ensure = book.slice(book.indexOf('async function ensure('), book.indexOf('ready = true;'));
    expect(ensure).toContain('productDropdown(ctx.workbook.tables.getItem(T_LEDGER));');
    expect(ensure.indexOf('productDropdown(')).toBeGreaterThan(ensure.lastIndexOf('if (tables[0].isNullObject)'));
  });
});

describe('③ 手書きが 7 行を超えたら（台帳 A2）', () => {
  const M = 'ABC234', D = '2026-11-20', P = '仮-ABC234-H261120-';
  const rows = (k: string, n: number) => Array.from({ length: n }, () => ({ 伝票番号: k }));
  it('7 行未満は何も出さない・面板を開いたことの無い工作簿（記号が空）も出さない', () => {
    expect(handOverflowNote(M, rows(`${P}01`, 6), D)).toBe('');
    expect(handOverflowNote(M, [], D)).toBe('');
    expect(handOverflowNote('', rows(`${P}01`, 9), D)).toBe('');
  });
  it('7 行ちょうど: 次の行からは次の番号', () => {
    expect(handOverflowNote(M, rows(`${P}01`, 7), D)).toBe(`${P}01 は 7 行目まで入りました。次の行からは ${P}02`);
  });
  it('8 行以上: 8 行目からは次の番号に（次の番号は A1 の「次の手書き仮番」と同じ）', () => {
    const r = rows(`${P}03`, 9);
    expect(handOverflowNote(M, r, D)).toBe(`⚠ ${P}03 が 9 行。1 枚は 7 行まで：8 行目からは番号を ${P}04 に`);
    expect(handOverflowNote(M, r, D)).toContain(nextHandKey(M, r, D));
    expect(handOverflowNote(M, rows(`${P}01`, 8), D)).toBe(`⚠ ${P}01 が 8 行。1 枚は 7 行まで：8 行目からは番号を ${P}02 に`); // ちょうど 8 行目で出る
  });
  it('次の番号は A1 と同じ: 仮番の列にもっと大きい番号があればそちらの次（A 予審）', () => {
    const r = [...rows(`${P}02`, 8), { 伝票番号: '39300', 仮番: `${P}05` }];
    expect(nextHandKey(M, r, D)).toBe(`${P}06`);
    expect(handOverflowNote(M, r, D)).toBe(`⚠ ${P}02 が 8 行。1 枚は 7 行まで：8 行目からは番号を ${P}06 に`);
  });
  it('見るのは今日・この端末のいちばん新しい手書きだけ（前の番号・別の日・別の端末・送り済みの正式番号は数えない）', () => {
    const r = [...rows(`${P}01`, 9), ...rows(`${P}02`, 2), ...rows('仮-ZZZ999-H261120-05', 9), ...rows('仮-ABC234-H261119-09', 9), ...rows('39250', 9)];
    expect(handOverflowNote(M, r, D)).toBe('');
  });
  it('式は面板と同じ形: 記号のセル・今日・伝票番号の列だけ・7 で分ける・2 桁', () => {
    expect(F_HAND_OVERFLOW).toContain(`IF(${DEVICE_MARK_CELL}="",""`);
    expect(F_HAND_OVERFLOW).toContain(`"仮-"&${DEVICE_MARK_CELL}&"-H"&TEXT(TODAY(),"yymmdd")&"-"`);
    expect(F_HAND_OVERFLOW).toContain('v,tblLedger[伝票番号]&""');
    expect(F_HAND_OVERFLOW).toContain('c,IF(n=0,0,SUM(--(v=k)))'); // 数えるのは伝票番号の列だけ
    expect(F_HAND_OVERFLOW).toContain('w,VSTACK(tblLedger[伝票番号],tblLedger[仮番])&""'); // 次の番号は A1 と同じ列
    expect(F_NEXT_HAND).toContain('v,VSTACK(tblLedger[伝票番号],tblLedger[仮番])&""');
    expect(F_HAND_OVERFLOW).toContain('IF(c>7,');
    expect(F_HAND_OVERFLOW).toContain('IF(c=7,');
    expect(F_HAND_OVERFLOW).toContain('nx,p&TEXT(m+1,"00")');
    expect(book).toMatch(/getRange\('A2'\);\s+over\.formulas = \[\[F_HAND_OVERFLOW\]\];/);
  });
  it('括弧が釣り合っている（Excel に拒まれない最低限）', () => {
    for (const f of [F_HAND_OVERFLOW, F_CACHE_AT]) {
      const s = f.replace(/"[^"]*"/g, '');
      let d = 0;
      for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; expect(d).toBeGreaterThanOrEqual(0); }
      expect(d).toBe(0);
    }
  });
});

describe('④ 単価時点（#1690 線上実測: 「単価は46350.0576388889時点」）', () => {
  it('品目表の取得時刻（Excel が日時の数に変える）を読まず、_端末 B9 の人が読む字（11月24日 01:23）を出す', () => {
    expect(F_PRICE_AT).not.toContain('取得時刻');
    expect(F_PRICE_AT).toContain(`"単価は"&'_端末'!$B$9&"時点"`);
  });
  it('品名が空・単価を手で入れた・品目に無い名前・B9 が空なら何も出さない', () => {
    expect(F_PRICE_AT).toMatch(/^=IF\(OR\(\[@品名\]="",\[@単価入力\]<>""\),"",/);
    expect(F_PRICE_AT).toContain(`COUNTIF(tblProducts[品名],[@品名])=0`);
    expect(F_PRICE_AT).toContain(`'_端末'!$B$9=""`);
  });
  it('前からある簿の古い式は開いたときに書き直す（staleFormulaColumns）', () => {
    const old = `=IF(OR([@品名]="",[@単価入力]<>""),"",IFERROR("単価は"&XLOOKUP([@品名],tblProducts[品名],tblProducts[取得時刻])&"時点",""))`;
    expect(staleFormulaColumns({ ...ledgerFormulas(), 単価時点: old })).toEqual(['単価時点']);
  });
  it('品目を書くとき取得時刻の列は比べない（時刻だけ変わった 64 行を毎回書き直さない）', () => {
    const prod = book.slice(book.indexOf('async writeProducts('), book.indexOf('async showPrint('));
    expect(prod).toContain("PRODUCT_COLUMNS.length, undefined, [PRODUCT_COLUMNS.indexOf('取得時刻')]");
  });
});
