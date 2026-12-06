import { describe, expect, it } from 'vitest';
import {
  PRICE_NOTIFY_STOP_REASONS, formatPriceNotifyAt, priceNotifyHistoryRows, priceNotifyPcAction, priceNotifyPcDetail, priceNotifyPcStatus,
  priceNotifyReasonKey,
} from './priceNotifyPc';

describe('306③ PC: 価格のお知らせの行', () => {
  it('状態は ON/OFF/REASK のほかは全部 NONE（無い・古い後端・知らない字）', () => {
    expect(priceNotifyPcStatus({ status: 'ON' })).toBe('ON');
    expect(priceNotifyPcStatus({ status: 'OFF' })).toBe('OFF');
    expect(priceNotifyPcStatus({ status: 'REASK' })).toBe('REASK');
    expect(priceNotifyPcStatus({ status: 'NONE' })).toBe('NONE');
    expect(priceNotifyPcStatus({})).toBe('NONE');
    expect(priceNotifyPcStatus(null)).toBe('NONE');
    expect(priceNotifyPcStatus({ status: 'WHAT' })).toBe('NONE');
  });

  it('🔴 店員の釦は 1 つだけ。ON にする釦はどの状態にも無い', () => {
    expect(priceNotifyPcAction('ON')).toBe('stop');
    expect(priceNotifyPcAction('OFF')).toBe('reask');
    expect(priceNotifyPcAction('REASK')).toBe('cancelReask');
    expect(priceNotifyPcAction('NONE')).toBeNull();
  });

  it('止める理由は後端 STOP_REASONS と同じ 3 つの字（並びも）', () => {
    expect(PRICE_NOTIFY_STOP_REASONS.map(r => r.value)).toEqual(['お客様が不要と言った', '番号が本人のものではない', 'その他']);
    expect(priceNotifyReasonKey('その他')).toBe('customerDetail.priceNotify.reason.other');
    expect(priceNotifyReasonKey('何か')).toBeNull();
    expect(priceNotifyReasonKey(null)).toBeNull();
  });

  it('時刻は換算せず JST の壁時計のまま分まで', () => {
    expect(formatPriceNotifyAt('2026-11-23T08:05:59.123456')).toBe('2026/11/23 08:05');
    expect(formatPriceNotifyAt(null)).toBe('—');
  });

  it('誰が・いつ: PC で止めたら店員の名前、iPad で止めたら本人', () => {
    expect(priceNotifyPcDetail({ customerId: 1, status: 'ON', consentedAt: '2026-11-23T10:00:00' }))
      .toEqual({ key: 'customerDetail.priceNotify.onSince', date: '2026/11/23 10:00', who: '' });
    expect(priceNotifyPcDetail({ customerId: 1, status: 'OFF', stoppedSource: 'PC', stoppedBy: '田中', stoppedAt: '2026-11-24T09:00:00' }))
      .toEqual({ key: 'customerDetail.priceNotify.stoppedPc', date: '2026/11/24 09:00', who: '田中' });
    expect(priceNotifyPcDetail({ customerId: 1, status: 'OFF', stoppedSource: 'IPAD', stoppedAt: '2026-11-24T09:00:00' }).key)
      .toBe('customerDetail.priceNotify.stoppedIpad');
    expect(priceNotifyPcDetail({ customerId: 1, status: 'REASK', reaskBy: '佐藤', reaskAt: '2026-11-25T11:30:00' }))
      .toEqual({ key: 'customerDetail.priceNotify.reaskBy', date: '2026/11/25 11:30', who: '佐藤' });
    expect(priceNotifyPcDetail({ customerId: 1, status: 'NONE', lastAskedAt: '2026-11-20T12:00:00' }).key).toBe('customerDetail.priceNotify.lastAsked');
    expect(priceNotifyPcDetail(null).key).toBe('customerDetail.priceNotify.neverAsked');
  });

  it('履歴: PC の行だけ店員の名前・理由は訳・知らない種類（ASKED 等）は出さない', () => {
    const rows = priceNotifyHistoryRows([
      { kind: 'OFF', source: 'PC', actor: '田中', reason: '番号が本人のものではない', createdAt: '2026-11-24T09:00:00' },
      { kind: 'ASKED', source: 'IPAD', createdAt: '2026-11-23T09:59:00' },
      { kind: 'ON', source: 'IPAD', actor: 'x', phoneMasked: '090-****-0123', createdAt: '2026-11-23T10:00:00' },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kindKey: 'customerDetail.priceNotify.event.OFF', actor: '田中', reasonKey: 'customerDetail.priceNotify.reason.wrongNumber' });
    expect(rows[1]).toMatchObject({ kindKey: 'customerDetail.priceNotify.event.ON', actor: '', sourceKey: 'customerDetail.priceNotify.source.IPAD', phoneMasked: '090-****-0123' });
    expect(priceNotifyHistoryRows(undefined)).toEqual([]);
  });
});
