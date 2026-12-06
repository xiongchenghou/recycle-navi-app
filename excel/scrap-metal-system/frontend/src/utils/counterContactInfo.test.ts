import { describe, expect, it } from 'vitest';
import type { CounterContactView } from '../api/counter';
import { buildContactCorrection, contactProblem, initialContactForm } from './counterContactInfo';

const view = (over: Partial<CounterContactView> = {}): CounterContactView => ({
  customerId: 7,
  declared: { name: '架空 太朗', address: '旧住所', phone: '' },
  correction: null,
  master: { name: '架空 太朗', address: '旧住所', phone: '045-000-1111' },
  ...over,
});

describe('客户资料弹窗の判断', () => {
  it('初期値は 訂正層 → 客の申告 → 主档 の順', () => {
    expect(initialContactForm(view())).toEqual({ name: '架空 太朗', address: '旧住所', phone: '045-000-1111' });
    expect(initialContactForm(view({ correction: { fields: { name: '架空 太郎', phone: '090-1' } } })))
      .toEqual({ name: '架空 太郎', address: '旧住所', phone: '090-1' });
  });

  it('保存で送るのは主档と違う項目だけ。expected は主档の今の値', () => {
    const body = buildContactCorrection(view(), { name: '架空 太郎', address: '旧住所', phone: '045-000-1111' });
    expect(body).toEqual({ expectedName: '架空 太朗', expectedAddress: '旧住所', expectedPhone: '045-000-1111', name: '架空 太郎' });
  });

  it('何も違わなければ null（保存の意味が無い）。電話が空なら送らない（消す操作は客户管理から）', () => {
    expect(buildContactCorrection(view(), { name: '架空 太朗', address: '旧住所', phone: '' })).toBeNull();
  });

  it('空の氏名・住所・不正な電話は保存不可', () => {
    expect(contactProblem({ name: ' ', address: 'x', phone: '' })).toBe('name');
    expect(contactProblem({ name: 'a', address: '', phone: '' })).toBe('address');
    expect(contactProblem({ name: 'a', address: 'b', phone: 'abc' })).toBe('phone');
    expect(contactProblem({ name: 'a', address: 'b', phone: '090-1234-5678' })).toBeNull();
  });
});
