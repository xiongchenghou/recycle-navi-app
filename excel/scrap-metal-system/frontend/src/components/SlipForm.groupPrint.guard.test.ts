import { describe, expect, it } from 'vitest';
import slipFormSrc from './SlipForm.tsx?raw';
import historySrc from '../pages/TransactionHistory.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';
import { parseGroupIds } from '../utils/printPdf';

/**
 * 🔴 続き伝票の束は<b>1 つの PDF・1 回の印刷画面</b>で刷る（2026-09-27 本番 JW-100109: 1/2 だけ刷られ 2/2 が出なかった）。
 * 1 枚ずつ {@code printSlip} を続けて呼ぶと、Chrome は 1 枚目の印刷画面が開いている間の 2 回目の print() を黙って捨てる。
 */
describe('続き伝票の束の印刷', () => {
  it('開単頁は束ごとの印刷（printSlipGroup）だけを使い、1 枚ずつの printSlip を呼ばない', () => {
    const code = codeOnly(slipFormSrc);
    expect(code).toContain('printSlipGroup(');
    expect(code).not.toMatch(/\bprintSlip\(/);
  });

  it('取引履歴も束ごと（初回・再印刷とも）。続きの枚にも印刷済みを付ける', () => {
    const code = codeOnly(historySrc);
    expect(code).toContain('printedIdsRef.current = await printSlipGroup(slipId, { reprint: isReprintStatus(target?.status) })');
    expect(code).not.toMatch(/\bprintSlip\(/);
    expect(code).toMatch(/continuationIds: printedIdsRef\.current\.filter\(/);
    expect(code).toMatch(/for \(const id of paymentTypeSlip\.continuationIds \?\? \[\]\) \{\s*await slipApi\.markPrinted\(id\);/);
  });

  it('束を 1 回で刷る —— printSlipGroup を繰り返しの中で呼ばない（1 枚ずつ呼ぶと 2 回目の印刷画面が捨てられる）', () => {
    for (const src of [codeOnly(slipFormSrc), codeOnly(historySrc)]) {
      // 繰り返しの本体（閉じ括弧 } を越えない範囲）の中に printSlipGroup があるか
      expect(src).not.toMatch(/\b(for|while)\s*\([^)]*\)[^}]{0,160}?printSlipGroup\(/);
      expect(src).not.toMatch(/\.(forEach|map)\([^}]{0,160}?printSlipGroup\(/);
    }
  });

  it('束の再印刷で初めて紙が出た続きの枚にも印刷済みを付ける（本番 JW-100109: 1/2 だけ印刷済）', () => {
    expect(codeOnly(slipFormSrc)).toMatch(/continuationSlips \?\? \[\]\)\.filter\(r => !isReprintStatus\(r\.status\)\)\) \{\s*try \{\s*const r2 = await slipApi\.markPrinted\(ref\.slipId\);/);
    expect(codeOnly(historySrc)).toMatch(/for \(const id of printedIdsRef\.current\.filter\(\(x\) => x !== printConfirmSlipId\)\) \{\s*slipApi\.markPrinted\(id\)/);
  });

  it('刷った伝票の id を応答ヘッダから紙の順に読む', () => {
    expect(parseGroupIds('12,13')).toEqual([12, 13]);
    expect(parseGroupIds(' 12 , x, 0, 14')).toEqual([12, 14]);
    expect(parseGroupIds(undefined)).toEqual([]);
  });
});
