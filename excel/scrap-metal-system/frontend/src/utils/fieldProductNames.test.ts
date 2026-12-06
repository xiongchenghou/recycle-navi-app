import { describe, expect, it } from 'vitest';
import { buildProductNameIndex, resolveProductLabel } from './fieldProductNames';

describe('外場の品目 ID → 品名', () => {
  const index = buildProductNameIndex([
    { id: 42, name: ' 真鍮 ' },
    { id: 7, name: '' },
    { id: 8, name: '   ' },
    { id: 9, name: '銅線' },
    { id: 1e300, name: '桁あふれ' },
  ]);

  it('品名があれば名前（前後の空白は除く）を返す。陽性対照: 42 → 真鍮', () => {
    expect(resolveProductLabel('42', index, 'ready')).toEqual({ kind: 'name', id: '42', name: '真鍮' });
    expect(resolveProductLabel('9', index, 'ready')).toEqual({ kind: 'name', id: '9', name: '銅線' });
  });

  it('品名が空・空白だけの品目は引き当てない（ID のまま）', () => {
    expect(resolveProductLabel('7', index, 'ready')).toEqual({ kind: 'id', id: '7', reason: 'unknown' });
    expect(resolveProductLabel('8', index, 'ready')).toEqual({ kind: 'id', id: '8', reason: 'unknown' });
  });

  it('見つからなければ ID のまま（推測しない）。19 桁の ID は数値化せず文字列で比べる', () => {
    expect(resolveProductLabel('9223372036854775807', index, 'ready')).toEqual({
      kind: 'id', id: '9223372036854775807', reason: 'unknown',
    });
    expect(index.has('1e+300')).toBe(false); // 安全な整数でない id は索引に入れない
  });

  it('読み込み中・失敗中は ID のまま、理由だけ違う', () => {
    expect(resolveProductLabel('42', null, 'loading')).toEqual({ kind: 'id', id: '42', reason: 'loading' });
    expect(resolveProductLabel('42', null, 'failed')).toEqual({ kind: 'id', id: '42', reason: 'failed' });
    // 読み込み中は、索引が手元にあっても名前を出さない（古い索引で誤表示しない）
    expect(resolveProductLabel('42', index, 'loading')).toMatchObject({ kind: 'id', reason: 'loading' });
  });
});
