import { describe, expect, it } from 'vitest';
import type { SaleDocumentMeta } from '../api/salesRecords';
import { documentFileName, documentOutlook, documentWhen, orderDocuments, printedVersion } from './saleLedgerDocuments';

const doc = (id: number, version: number): SaleDocumentMeta =>
  ({ id, version, date: '2026-11-10', customerName: '見本メタル', totalAmount: 121000, createdAt: '2026-11-11T09:30:12', createdBy: 'jimu' });

describe('documentOutlook: いま作ると何が出るか', () => {
  it('確定前は未確定（出した版が在っても）', () => {
    expect(documentOutlook({ documents: [], confirmed: false })).toEqual({ kind: 'draft' });
    expect(documentOutlook({ documents: [doc(5, 1)], confirmed: false, currentId: null })).toEqual({ kind: 'draft' });
  });
  it('確定済みで版が無ければ第 1 版になる', () => {
    expect(documentOutlook({ documents: [], confirmed: true })).toEqual({ kind: 'next', version: 1 });
  });
  it('確定済みで同じ数字の版が在れば、その版のまま', () => {
    expect(documentOutlook({ documents: [doc(5, 1), doc(8, 2)], confirmed: true, currentId: 8 })).toEqual({ kind: 'current', version: 2 });
  });
  it('直して確定し直した（同じ数字の版が無い）なら、いちばん大きい版の次', () => {
    expect(documentOutlook({ documents: [doc(8, 2), doc(5, 1)], confirmed: true, currentId: null })).toEqual({ kind: 'next', version: 3 });
    // currentId が一覧に無い（読みの隙間）ときも、在る版と言い張らない
    expect(documentOutlook({ documents: [doc(5, 1)], confirmed: true, currentId: 99 })).toEqual({ kind: 'next', version: 2 });
  });
  it('読めていない・形の違う応答は「分からない」（未確定とも第 n 版とも言わない）', () => {
    expect(documentOutlook(null)).toEqual({ kind: 'unknown' });
    expect(documentOutlook(undefined)).toEqual({ kind: 'unknown' });
    expect(documentOutlook({ documents: [] } as never)).toEqual({ kind: 'unknown' });
    expect(documentOutlook({ confirmed: true } as never)).toEqual({ kind: 'unknown' });
  });
});

describe('並び・時刻・見出し', () => {
  it('新しい版を上に並べ、渡した配列は変えない', () => {
    const given = [doc(5, 1), doc(9, 3), doc(8, 2)];
    expect(orderDocuments(given).map(d => d.version)).toEqual([3, 2, 1]);
    expect(given.map(d => d.version)).toEqual([1, 3, 2]);
  });
  it('時刻は JST の壁時計をそのまま切る', () => {
    expect(documentWhen('2026-11-11T09:30:12.123456')).toBe('2026/11/11 09:30');
    expect(documentWhen(null)).toBe('—');
  });
  it('版の見出しは正の整数だけを版と読む（未確定の紙は null）', () => {
    expect(printedVersion({ 'x-pdf-snapshot-version': '2' })).toBe(2);
    expect(printedVersion({})).toBeNull();
    expect(printedVersion(null)).toBeNull();
    expect(printedVersion({ 'x-pdf-snapshot-version': '0' })).toBeNull();
    expect(printedVersion({ 'x-pdf-snapshot-version': '1.5' })).toBeNull();
    expect(printedVersion({ 'x-pdf-snapshot-version': 2 })).toBeNull();
  });
  it('保存名は後端の名前を使い、無いとき・道の字が混ざるときだけ画面で組む', () => {
    const jp = "inline; filename*=UTF-8''%E5%A3%B2%E4%B8%8A%E6%98%8E%E7%B4%B0%E6%9B%B8_%E8%A6%8B%E6%9C%AC_20261110_%E7%AC%AC1%E7%89%88.pdf";
    expect(documentFileName({ 'content-disposition': jp }, '2026-11-10')).toBe('売上明細書_見本_20261110_第1版.pdf');
    expect(documentFileName({}, '2026-11-10')).toBe('sale-statement-20261110.pdf');
    expect(documentFileName({ 'content-disposition': 'inline; filename="../x.pdf"' }, '2026-11-10')).toBe('sale-statement-20261110.pdf');
    expect(documentFileName(null, '2026-11-10')).toBe('sale-statement-20261110.pdf');
  });
});
