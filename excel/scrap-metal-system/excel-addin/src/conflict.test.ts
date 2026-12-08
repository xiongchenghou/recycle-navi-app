import { describe, expect, it } from 'vitest';
import { conflictRows, conflictTexts, conflictTitle, totalRow } from './conflict';

/** 大窓「No.39271 は Web でも直されています。どちらの版を使いますか」の表（草稿 v3 ②）。値は後端 diff のまま・言葉だけ日本語に */
describe('違う所の表', () => {
  it('欄の名前を画面の言葉に・数は桁区切り・行は「n 行目 品名の欄」', () => {
    const rows = conflictRows([
      { field: 'customerName', excel: '架空工業', server: '架空工業（株）' },
      { field: 'items[1].grossWeight', excel: 1300, server: 1280 },
      { field: 'items[2].unitPrice', excel: 1240, server: 1260 },
      { field: 'items.length', excel: 3, server: 2 },
      { field: 'items[3].line', excel: 'あり', server: null },
      { field: 'paymentMethod', excel: 'CASH', server: 'MONTHLY' },
      { field: 'slipType', excel: 'PURCHASE', server: 'SALE' },
      { field: 'remarks', excel: null, server: '午後に再計量' },
      { field: 'itemsTotal', excel: 186240, server: 146400 },
    ]);
    expect(rows).toEqual([
      { label: 'お客様', excel: '架空工業', server: '架空工業（株）' },
      { label: '1 行目 総重量', excel: '1,300', server: '1,280' },
      { label: '2 行目 単価', excel: '1,240', server: '1,260' },
      { label: '行の数', excel: '3', server: '2' },
      { label: '3 行目', excel: 'あり', server: 'なし' },
      { label: '支払', excel: '現金', server: '月結' },
      { label: '区分', excel: '買取', server: '販売' },
      { label: '備考', excel: '—', server: '午後に再計量' },
      { label: '品目の合計（税の前）', excel: '¥186,240', server: '¥146,400' },
    ]);
  });
  it('お客様の ID だけの差は出さない（名前の行で見える）・知らない欄はそのままの名前で出す（黙って捨てない）', () => {
    expect(conflictRows([{ field: 'customerId', excel: 12, server: 13 }, { field: 'newField', excel: 'a', server: 'b' }])).toEqual([
      { label: 'newField', excel: 'a', server: 'b' },
    ]);
  });
  it('見出し: 誰が・いつ（分かる分だけ）', () => {
    expect(conflictTitle({ slipNo: 39271, changedBy: '山田', changedAt: '2026-11-18T11:42:10' })).toBe('No.39271 は Web でも直されています（11:42 山田）。どちらの版を使いますか');
    expect(conflictTitle({ slipNo: 39271 })).toBe('No.39271 は Web でも直されています。どちらの版を使いますか');
  });
  it('列名・按钮・下の一文も見出しと同じ出どころ。EXCEL だけ「別の Excel」、WEB・null・知らない値は Web のまま', () => {
    expect(conflictTexts('EXCEL')).toEqual({
      sub: '違うところ（左が Excel で直した値、右が 別の Excel の今の値）', col: '別の Excel', web: '別の Excel の版を使う',
      note: '選ぶまで系統は 別の Excel の版のままです。台帳には「要選択」と出ます。',
    });
    for (const v of ['WEB', null, undefined, 'VBA']) expect(conflictTexts(v)).toEqual({
      sub: '違うところ（左が Excel で直した値、右が Web の今の値）', col: 'Web', web: 'Web の版を使う',
      note: '選ぶまで系統は Web の版のままです。台帳には「要選択」と出ます。',
    });
  });
  it('見出し: 出どころ（409 の changedVia）。EXCEL＝別の Excel、WEB・null＝Web', () => {
    expect(conflictTitle({ slipNo: 39271, changedVia: 'EXCEL', changedBy: '山田', changedAt: '2026-11-18T11:42:10' })).toBe('No.39271 は 別の Excel でも直されています（11:42 山田）。どちらの版を使いますか');
    expect(conflictTitle({ slipNo: 39271, changedVia: 'WEB' })).toBe('No.39271 は Web でも直されています。どちらの版を使いますか');
    expect(conflictTitle({ slipNo: 39271, changedVia: null })).toBe('No.39271 は Web でも直されています。どちらの版を使いますか');
  });
});

describe('合計の行（草稿 v3: 表の一番下に合計）', () => {
  it('🔴 Excel は大窓に出ている合計、Web は系統の合計（税込）', () => {
    expect(totalRow(209000, 211200)).toEqual({ label: '合計（税込）', excel: '¥209,000', server: '¥211,200' });
    expect(totalRow(209000, '211200.00')).toEqual({ label: '合計（税込）', excel: '¥209,000', server: '¥211,200' });
  });
  it('系統の合計が無い時は —（作らない）', () => {
    expect(totalRow(209000, null).server).toBe('—');
  });
});
