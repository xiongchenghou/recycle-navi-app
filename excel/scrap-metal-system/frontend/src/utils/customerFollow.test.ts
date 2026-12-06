import { describe, expect, it } from 'vitest';
import type { RetentionAbsentCustomer, RetentionOverview, RetentionReturnedCustomer } from '../api/retention';
import {
  addDays, awayCounts, cheaperText, largestMaxGap, channelLabelKey, resultLabelKey, awayRows, candidateRows, competitorName, contactFormError, focusProductOptions, gapText,
  largestGapToday, pendingCandidateCount, quoteDateBounds, quoteFormError, ratioText, returnRate, shortDate,
  shortDateTime, telHref, toggleFocus, usualDays, type ReviewAnswer,
} from './customerFollow';

const absent = (id: number, o: Partial<RetentionAbsentCustomer> = {}): RetentionAbsentCustomer => ({
  customerId: id, name: `客${id}`, watched: false, candidate: false, lastVisit: '2026-11-01',
  daysAbsent: 20, visits: 5, keyVisits: 3, ...o,
});
const returned = (id: number, o: Partial<RetentionReturnedCustomer> = {}): RetentionReturnedCustomer => ({
  customerId: id, name: `戻${id}`, watched: false, flaggedOn: '2026-11-10', returnedOn: '2026-11-20', ...o,
});
const overview = (o: Partial<RetentionOverview> = {}): RetentionOverview => ({
  today: '2026-11-21', since: '2026-08-23', competitorCode: 'SHINEI', alertThreshold: 20,
  officialFetchedToday: true, candidateCount: 0, watchedCount: 0, ...o,
});

describe('competitorName', () => {
  it('SHINEI は新栄・知らない符号はそのまま・空は空', () => {
    expect(competitorName('SHINEI')).toBe('新栄');
    expect(competitorName('OTHER')).toBe('OTHER');
    expect(competitorName(null)).toBe('');
  });
});

describe('gapText', () => {
  it('当社が安い時だけ金額・同じか高い時は書かない', () => {
    expect(gapText(30)).toEqual({ kind: 'cheaper', text: '−¥30' });
    expect(gapText(1234)).toEqual({ kind: 'cheaper', text: '−¥1,234' });
    expect(gapText(0)).toEqual({ kind: 'notCheaper' });
    expect(gapText(-15)).toEqual({ kind: 'notCheaper' });
    // 1 円未満は丸めると 0：「−¥0」を出さない。0.5 からは −¥1
    expect(gapText(0.4)).toEqual({ kind: 'notCheaper' });
    expect(gapText(0.5)).toEqual({ kind: 'cheaper', text: '−¥1' });
    expect(gapText(null)).toEqual({ kind: 'notCheaper' });
  });
});

describe('largestGapToday', () => {
  it('当社が安い品目のうち差のいちばん大きい物・無ければ null', () => {
    const g = (productId: number, gap: number) => ({ productId, productName: `p${productId}`, ourPrice: 1000, competitorPrice: 1000 + gap, gap, overThreshold: gap >= 20 });
    expect(largestGapToday([g(1, 10), g(2, 40), g(3, -50)])?.productId).toBe(2);
    expect(largestGapToday([g(1, 0), g(2, -5)])).toBeNull();
    expect(largestGapToday([g(1, 0.4)])).toBeNull();
    expect(largestGapToday(null)).toBeNull();
  });
});

describe('候補', () => {
  const ov = overview({ absent: [absent(1, { candidate: true }), absent(2), absent(3, { candidate: true })] });
  it('candidate の行だけ・後端の順のまま', () => {
    expect(candidateRows(ov).map(r => r.customerId)).toEqual([1, 3]);
    expect(candidateRows(null)).toEqual([]);
  });
  it('答えた行は数から外れる（行そのものは残る）', () => {
    const rows = candidateRows(ov);
    const answers = new Map<number, ReviewAnswer>([[1, { decision: 'YES', reviewId: 9, at: '10:12' }]]);
    expect(pendingCandidateCount(rows, answers)).toBe(1);
    expect(rows).toHaveLength(2);
  });
});

describe('awayRows', () => {
  const ov = overview({
    absent: [absent(1, { watched: true }), absent(2), absent(3, { watched: true, candidate: false })],
    returned: [returned(7, { watched: true }), returned(8)],
  });
  it('敏感なお客様は札付きだけ・戻った人は後ろ', () => {
    expect(awayRows(ov, 'watched').map(r => `${r.kind}:${r.row.customerId}`)).toEqual(['absent:1', 'absent:3', 'returned:7']);
  });
  it('常連すべては全部', () => {
    expect(awayRows(ov, 'all').map(r => r.row.customerId)).toEqual([1, 2, 3, 7, 8]);
    expect(awayCounts(ov)).toEqual({ watched: 3, all: 5 });
  });
  it('読めていない時は空', () => {
    expect(awayRows(null, 'all')).toEqual([]);
  });
});

describe('文字の形', () => {
  it('倍率は 1 桁・無ければ —', () => {
    expect(ratioText(2.44)).toBe('2.4×');
    expect(ratioText(null)).toBe('—');
  });
  it('ふだんの間隔は丸めて 1 以上・無ければ null', () => {
    expect(usualDays(6.6)).toBe(7);
    expect(usualDays(0.2)).toBe(1);
    expect(usualDays(0)).toBeNull();
    expect(usualDays(undefined)).toBeNull();
  });
  it('日付と時刻', () => {
    expect(shortDate('2026-11-03')).toBe('11/03');
    expect(shortDate(null)).toBe('—');
    expect(shortDateTime('2026-11-03T09:05:00')).toBe('11/03 09:05');
    expect(shortDateTime('2026-11-03')).toBe('11/03');
  });
  it('tel: は数字と + だけ・全角も半角へ・番号が無ければ出さない', () => {
    expect(telHref('090-1234-5678')).toBe('tel:09012345678');
    expect(telHref('０９０１２３４５６７８')).toBe('tel:09012345678');
    expect(telHref('')).toBeNull();
    expect(telHref(null)).toBeNull();
  });
});

describe('returnRate', () => {
  it('入った人が 0 なら出さない（0% と書かない）', () => {
    expect(returnRate({ entered: 0, returned: 0 })).toBeNull();
    expect(returnRate({ entered: 3, returned: 1 })).toBe(33);
    expect(returnRate(null)).toBeNull();
  });
});

describe('連絡の記録', () => {
  it('手段と結果は必須・メモは 500 字まで', () => {
    expect(contactFormError({ channel: null, result: 'REACHED', note: '' })).toBe('channel');
    expect(contactFormError({ channel: 'PHONE', result: null, note: '' })).toBe('result');
    expect(contactFormError({ channel: 'PHONE', result: 'REACHED', note: 'x'.repeat(501) })).toBe('noteTooLong');
    expect(contactFormError({ channel: 'PHONE', result: 'REACHED', note: 'x'.repeat(500) })).toBeNull();
  });
});

describe('店頭価格の記録', () => {
  const today = '2026-11-21';
  it('日付の幅は 60 日前〜今日（月を跨いでも暦で数える）', () => {
    expect(quoteDateBounds(today)).toEqual({ min: '2026-09-22', max: today });
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('品目・値段・日付の順で止める', () => {
    expect(quoteFormError({ productId: null, price: '1200', quotedOn: today }, today)).toBe('product');
    expect(quoteFormError({ productId: 1, price: '', quotedOn: today }, today)).toBe('price');
    expect(quoteFormError({ productId: 1, price: '0', quotedOn: today }, today)).toBe('price');
    expect(quoteFormError({ productId: 1, price: '100001', quotedOn: today }, today)).toBe('price');
    expect(quoteFormError({ productId: 1, price: 'abc', quotedOn: today }, today)).toBe('price');
    expect(quoteFormError({ productId: 1, price: '1200', quotedOn: '2026-11-22' }, today)).toBe('date');
    expect(quoteFormError({ productId: 1, price: '1200', quotedOn: '2026-09-21' }, today)).toBe('date');
    expect(quoteFormError({ productId: 1, price: '1200', quotedOn: '2026-09-22' }, today)).toBeNull();
    expect(quoteFormError({ productId: 1, price: '100000', quotedOn: today }, today)).toBeNull();
  });
});

describe('focusProductOptions', () => {
  it('後端が重点とした名前だけ・gaps の id を優先・重複しない', () => {
    const products = [{ id: 1, name: '銅線' }, { id: 2, name: '砲金' }, { id: 3, name: '鉄' }, { id: 4, name: '真鍮' }];
    const ov = {
      gaps: [{ productId: 1, productName: '銅線', ourPrice: 1, competitorPrice: 2, gap: 1, overThreshold: false }],
      noPriceProducts: ['砲金', '真鍮'],
    };
    expect(focusProductOptions(products, ov).map(p => p.id)).toEqual([1, 2, 4]);
    expect(focusProductOptions(products, null)).toEqual([]);
  });
  it('押すと付く・もう一度押すと外れる', () => {
    expect(toggleFocus([1], 2)).toEqual([1, 2]);
    expect(toggleFocus([1, 2], 1)).toEqual([2]);
  });
});

describe('記録の手段・結果の名前', () => {
  it('知っている符号は鍵・知らない符号は null（符号のまま出す）', () => {
    expect(channelLabelKey('IN_PERSON')).toBe('customerFollow.channel.IN_PERSON');
    expect(channelLabelKey('OTHER')).toBe('customerFollow.channel.OTHER');
    expect(channelLabelKey('FAX')).toBeNull();
    expect(resultLabelKey('WILL_COME')).toBe('customerFollow.result.WILL_COME');
    expect(resultLabelKey('???')).toBeNull();
  });
});

describe('cheaperText / largestMaxGap', () => {
  it('安い時だけ文・最大差は当社が安かった物だけから', () => {
    expect(cheaperText(25)).toBe('−¥25');
    expect(cheaperText(0)).toBeNull();
    expect(largestMaxGap([{ productName: 'a', maxGap: 10 }, { productName: 'b', maxGap: 35 }, { productName: 'c', maxGap: -40 }])?.productName).toBe('b');
    expect(largestMaxGap([{ productName: 'a', maxGap: 0 }])).toBeNull();
    expect(largestMaxGap([{ productName: 'a', maxGap: 0.4 }])).toBeNull();
    expect(largestMaxGap(null)).toBeNull();
  });
});
