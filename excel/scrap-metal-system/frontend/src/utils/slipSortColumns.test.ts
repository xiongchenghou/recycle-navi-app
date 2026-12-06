import { describe, it, expect } from 'vitest';
import { SLIP_SORTABLE_KEYS, initialSortDir } from './slipSortColumns';

/**
 * この一覧は後端 `SlipService.applySlipSortOrder` のホワイトリストと対になっている。
 * **片方だけ変えると「押しても並ばない矢印」になる**（後端は未知キーを既定へ黙って落とすため）。
 * 逐字で固定して、片側だけの変更が diff とテストの両方に出るようにする。
 */
describe('SLIP_SORTABLE_KEYS — 後端のホワイトリストと 1 対 1', () => {
  it('サーバが並べられる 8 列ちょうど', () => {
    expect([...SLIP_SORTABLE_KEYS].sort()).toEqual(
      [
        'customerName',
        'operatorName',
        'plateNo',
        'slipNo',
        'slipType',
        'status',
        'totalAmount',
        'transactionDate',
      ].sort()
    );
  });

  it('後置充填の 2 列は入れない（入れると矢印が出るのに並ばない）', () => {
    // customerSeq: enrichSequences で、customerCategory: enrichCustomerCategory で
    // ページ取得「後」に埋める派生値。slips の列ではないので ORDER BY に載らない
    expect(SLIP_SORTABLE_KEYS.has('customerSeq')).toBe(false);
    expect(SLIP_SORTABLE_KEYS.has('customerCategory')).toBe(false);
  });

  it('操作列は並べ替え対象ではない', () => {
    expect(SLIP_SORTABLE_KEYS.has('actions')).toBe(false);
  });
});

describe('initialSortDir', () => {
  it('金額は大きい順から見たいので降順で始まる', () => {
    expect(initialSortDir('totalAmount')).toBe('desc');
  });

  it('それ以外は昇順で始まる', () => {
    expect(initialSortDir('customerName')).toBe('asc');
    expect(initialSortDir('slipNo')).toBe('asc');
  });
});
