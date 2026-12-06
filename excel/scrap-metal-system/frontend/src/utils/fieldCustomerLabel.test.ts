import { describe, expect, it } from 'vitest';
import { FIELD_CUSTOMER_LABEL_MAX, fieldCustomerLabelChanged, fieldCustomerLabelOf } from './fieldCustomerLabel';

// 外場に見せる客の名（2.0 裁定・任務 3）: PC のタブの客名（手で打った名も）を名前だけ。空・消した＝null（外場は何も出さない）
describe('fieldCustomerLabelOf（後端 FieldLaunchService.customerLabelOf と同じ値になる）', () => {
  it('前後の空白を落とす・空は null', () => {
    expect(fieldCustomerLabelOf('  山田 太郎  ')).toBe('山田 太郎');
    expect(fieldCustomerLabelOf('')).toBeNull();
    expect(fieldCustomerLabelOf('   ')).toBeNull();
    expect(fieldCustomerLabelOf(undefined)).toBeNull();
    expect(fieldCustomerLabelOf(null)).toBeNull();
  });
  it('制御文字（改行・タブ）は空白にする（後端は 400 で断る＝送り続けない）', () => {
    expect(fieldCustomerLabelOf('山田\n太郎\t')).toBe('山田 太郎');
    expect(fieldCustomerLabelOf('\u0007')).toBeNull();
  });
  it('64 字（符号点）で切る・サロゲートを割らない・切った後の空白も落とす', () => {
    const long = '𠮷'.repeat(70);
    const out = fieldCustomerLabelOf(long)!;
    expect([...out]).toHaveLength(FIELD_CUSTOMER_LABEL_MAX);
    expect(out).toBe('𠮷'.repeat(64));
    expect(fieldCustomerLabelOf('a'.repeat(63) + ' b')).toBe('a'.repeat(63));
  });
});

describe('fieldCustomerLabelChanged（本機の名が変わった時だけ送る・A #1567）', () => {
  it('初めて見たタブ: 名があれば送る・空なら送らない（他の PC の名を消さない）', () => {
    expect(fieldCustomerLabelChanged(false, undefined, '山田')).toBe(true);
    expect(fieldCustomerLabelChanged(false, undefined, null)).toBe(false);
  });
  it('見たことのあるタブ: 前と違えば送る（客を消した＝null も送る）・同じなら送らない', () => {
    expect(fieldCustomerLabelChanged(true, null, '山田')).toBe(true);
    expect(fieldCustomerLabelChanged(true, '山田', null)).toBe(true);
    expect(fieldCustomerLabelChanged(true, '山田', '佐藤')).toBe(true);
    expect(fieldCustomerLabelChanged(true, '山田', '山田')).toBe(false);
    expect(fieldCustomerLabelChanged(true, null, null)).toBe(false);
  });
});
