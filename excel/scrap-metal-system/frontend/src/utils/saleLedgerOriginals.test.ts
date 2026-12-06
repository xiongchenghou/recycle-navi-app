// 売鉄記録 第 3 便 D（仕切書の原本）: 取り込み方・枚数・並び・理由の判断。名前は全部架空。
import { describe, expect, it } from 'vitest';
import type { SaleOriginal } from '../api/salesRecords';
import {
  ORIGINAL_KEEP_BYTES, ORIGINAL_MAX_BYTES, ORIGINAL_REASON_MAX, base64Bytes, fileSizeLabel, fitWithin, groupOriginalCount, intakePlan, jpegName,
  mimeOfFile, orderOriginals, originalKind, originalWhen, originalsBySlip, reasonProblem, replaceLinks, replacementOf,
} from './saleLedgerOriginals';

const orig = (o: Partial<SaleOriginal> = {}): SaleOriginal => ({
  id: 1, fileName: '架空仕切書.jpg', mime: 'image/jpeg', byteSize: 1000, sha256: 'a'.repeat(64), createdAt: '2026-11-12T09:05:00', createdBy: 'admin', ...o,
});

describe('intakePlan（取り込み方）', () => {
  it('PDF は 1 バイトも変えない。上限ちょうどは通し、1 バイト超えたら断る（縮めない）', () => {
    expect(intakePlan({ type: 'application/pdf', name: 'a.pdf', size: ORIGINAL_MAX_BYTES })).toEqual({ how: 'asIs', mime: 'application/pdf' });
    expect(intakePlan({ type: 'application/pdf', name: 'a.pdf', size: ORIGINAL_MAX_BYTES + 1 })).toEqual({ how: 'reject', why: 'tooBig' });
  });

  it('JPEG・PNG は境目以下ならそのまま、1 バイト超えたら縮める（断らない）', () => {
    expect(intakePlan({ type: 'image/jpeg', name: 'a.jpg', size: ORIGINAL_KEEP_BYTES })).toEqual({ how: 'asIs', mime: 'image/jpeg' });
    expect(intakePlan({ type: 'image/png', name: 'a.png', size: ORIGINAL_KEEP_BYTES })).toEqual({ how: 'asIs', mime: 'image/png' });
    expect(intakePlan({ type: 'image/jpeg', name: 'a.jpg', size: ORIGINAL_KEEP_BYTES + 1 })).toEqual({ how: 'reencode' });
    expect(intakePlan({ type: 'image/png', name: 'a.png', size: 40_000_000 })).toEqual({ how: 'reencode' });
  });

  it('JPEG・PNG 以外の画像（携帯の HEIC など）は読んで JPEG にする', () => {
    expect(intakePlan({ type: 'image/heic', name: 'a.heic', size: 10 })).toEqual({ how: 'reencode' });
    expect(intakePlan({ type: '', name: 'IMG_0001.HEIC', size: 10 })).toEqual({ how: 'reencode' });
    expect(intakePlan({ type: 'image/webp', name: 'a', size: 10 })).toEqual({ how: 'reencode' });
  });

  it('空のファイル・画像でも PDF でもない物は断る', () => {
    expect(intakePlan({ type: 'image/jpeg', name: 'a.jpg', size: 0 })).toEqual({ how: 'reject', why: 'empty' });
    expect(intakePlan({ type: 'application/vnd.ms-excel', name: 'a.xls', size: 10 })).toEqual({ how: 'reject', why: 'type' });
    expect(intakePlan({ type: '', name: '名前だけ', size: 10 })).toEqual({ how: 'reject', why: 'type' });
    expect(intakePlan({ type: 'text/plain', name: 'a.pdf.txt', size: 10 })).toEqual({ how: 'reject', why: 'type' });
  });

  it('種類が空なら拡張子で見る・image/jpg は image/jpeg に寄せる', () => {
    expect(mimeOfFile({ type: '', name: '架空.PDF' })).toBe('application/pdf');
    expect(mimeOfFile({ type: '', name: 'a.JPG' })).toBe('image/jpeg');
    expect(mimeOfFile({ type: 'image/jpg', name: 'a' })).toBe('image/jpeg');
    expect(mimeOfFile({ type: 'IMAGE/PNG', name: 'a.pdf' })).toBe('image/png');
    expect(mimeOfFile({})).toBe('');
    expect(intakePlan({ type: '', name: 'a.pdf', size: 10 })).toEqual({ how: 'asIs', mime: 'application/pdf' });
  });
});

describe('形を整える小物', () => {
  it('originalKind: 保存できる 3 種類だけ答える', () => {
    expect(originalKind('application/pdf')).toBe('pdf');
    expect(originalKind('image/jpeg')).toBe('image');
    expect(originalKind('image/png')).toBe('image');
    expect(originalKind('image/heic')).toBeNull();
    expect(originalKind(null)).toBeNull();
  });

  it('fitWithin: 長い辺を収める・拡大しない・0 にしない', () => {
    expect(fitWithin(4800, 2400, 2400)).toEqual({ width: 2400, height: 1200 });
    expect(fitWithin(1200, 4800, 2400)).toEqual({ width: 600, height: 2400 });
    expect(fitWithin(800, 600, 2400)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(10000, 1, 240)).toEqual({ width: 240, height: 1 });
    expect(fitWithin(0, 0, 240)).toEqual({ width: 1, height: 1 });
  });

  it('jpegName: 中身が JPEG になったら拡張子も JPEG', () => {
    expect(jpegName('IMG_0001.HEIC')).toBe('IMG_0001.jpg');
    expect(jpegName('架空商会 11月.png')).toBe('架空商会 11月.jpg');
    expect(jpegName('拡張子なし')).toBe('拡張子なし.jpg');
    expect(jpegName('')).toBe('original.jpg');
    expect(jpegName(null)).toBe('original.jpg');
  });

  it('base64Bytes: 末尾の = を引く', () => {
    expect(base64Bytes(btoa('a'))).toBe(1);
    expect(base64Bytes(btoa('ab'))).toBe(2);
    expect(base64Bytes(btoa('abc'))).toBe(3);
    expect(base64Bytes('')).toBe(0);
  });

  it('fileSizeLabel・originalWhen', () => {
    expect(fileSizeLabel(1)).toBe('1 KB');
    expect(fileSizeLabel(319_488)).toBe('312 KB');
    expect(fileSizeLabel(1_048_576)).toBe('1.0 MB');
    expect(fileSizeLabel(5_242_880)).toBe('5.0 MB');
    expect(originalWhen('2026-11-12T09:05:33.123456')).toBe('2026/11/12 09:05');
    expect(originalWhen(null)).toBe('—');
  });

  it('reasonProblem: 空白だけは空・上限ちょうどは通す', () => {
    expect(reasonProblem('  　 '.replace('　', ' '))).toBe('empty');
    expect(reasonProblem('写りが悪い')).toBeNull();
    expect(reasonProblem('x'.repeat(ORIGINAL_REASON_MAX))).toBeNull();
    expect(reasonProblem('x'.repeat(ORIGINAL_REASON_MAX + 1))).toBe('tooLong');
  });
});

describe('結びと枚数', () => {
  it('originalsBySlip: 伝票ごとにまとめ、同じ結びが 2 度来ても 1 つ', () => {
    const m = originalsBySlip([{ originalId: 50, slipId: 1 }, { originalId: 51, slipId: 1 }, { originalId: 50, slipId: 1 }, { originalId: 50, slipId: 2 }]);
    expect(m.get(1)).toEqual([50, 51]);
    expect(m.get(2)).toEqual([50]);
    expect(m.get(3)).toBeUndefined();
  });

  it('groupOriginalCount: 1 枚が 2 台に結ばれていても 1 枚。分からなければ null（0 と言わない）', () => {
    const m = originalsBySlip([{ originalId: 50, slipId: 1 }, { originalId: 50, slipId: 2 }, { originalId: 51, slipId: 2 }]);
    expect(groupOriginalCount([1, 2], m)).toBe(2);
    expect(groupOriginalCount([1], m)).toBe(1);
    expect(groupOriginalCount([9], m)).toBe(0);
    expect(groupOriginalCount([1, 2], null)).toBeNull();
    expect(groupOriginalCount([1, 2], undefined)).toBeNull();
  });

  it('replaceLinks: その仕切の結びだけ差し替え、ほかの仕切には触らない（よその伝票の結びが混ざっても入れない）', () => {
    const all = [{ originalId: 50, slipId: 1 }, { originalId: 51, slipId: 2 }, { originalId: 60, slipId: 7 }];
    expect(replaceLinks(all, [1, 2], [{ originalId: 52, slipId: 1 }, { originalId: 99, slipId: 8 }]))
      .toEqual([{ originalId: 60, slipId: 7 }, { originalId: 52, slipId: 1 }]);
    expect(replaceLinks(all, [1, 2], [])).toEqual([{ originalId: 60, slipId: 7 }]);
    expect(replaceLinks(null, [1], [{ originalId: 52, slipId: 1 }])).toEqual([{ originalId: 52, slipId: 1 }]);
  });
});

describe('並びと差し替えの行き先', () => {
  const list = [
    orig({ id: 3, createdAt: '2026-11-12T10:00:00' }),
    orig({ id: 1, createdAt: '2026-11-12T09:00:00', retiredAt: '2026-11-12T11:00:00', retireReason: '写りが悪い' }),
    orig({ id: 2, createdAt: '2026-11-12T09:30:00' }),
    orig({ id: 4, createdAt: '2026-11-12T11:00:00', replacesId: 1 }),
    orig({ id: 5, createdAt: '2026-11-12T09:30:00' }),
    orig({ id: 6, createdAt: '2026-11-12T08:00:00', retiredAt: '2026-11-12T12:00:00', retireReason: '別の紙' }),
  ];

  it('orderOriginals: 生きている原本（取り込んだ順・同時刻は番号順）→ 取り下げた原本。元の並びは壊さない', () => {
    const before = list.map(o => o.id);
    expect(orderOriginals(list).map(o => o.id)).toEqual([2, 5, 3, 4, 6, 1]);
    expect(list.map(o => o.id)).toEqual(before);
  });

  it('replacementOf: 差し替えた新しい 1 枚を答え、ただ取り下げた物は null', () => {
    expect(replacementOf(list, 1)?.id).toBe(4);
    expect(replacementOf(list, 6)).toBeNull();
  });
});
