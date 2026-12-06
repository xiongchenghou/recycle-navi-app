import { describe, it, expect } from 'vitest';
import { canDraftTab } from './slipDraftSave';
import { emptySlipFormItem } from '../types';
import type { SlipTabState } from '../types';

/**
 * 「下書きにして閉じる」を出すかどうかの判定。
 *
 * 守りたい性質は 2 つだけ:
 *   1. 確定できないタブ(相手先が空など)こそ逃がせること — ここが崩れると
 *      計量済みの入力が「保存せずに閉じる」しか道が無くなり、捨てられる。
 *   2. 既に伝票になったタブは対象外 — 番号が付いた後に下書きへ戻すと、
 *      開き直したとき同じ取引に 2 枚目の番号が振られる。
 */

function tab(patch: Partial<SlipTabState>): SlipTabState {
  return {
    plateNo: '',
    customerName: '',
    remarks: '',
    items: Array.from({ length: 7 }, () => emptySlipFormItem()),
    savedSlipId: null,
    ...patch,
  } as SlipTabState;
}

describe('canDraftTab — 下書きに逃がせるタブの判定', () => {
  it('車号だけのタブも下書きにできる（確定条件は問わない）', () => {
    // 大王のスクショの状況そのもの: 車号 66 だけ、顧客名も品目も空。
    // 以前はここで「保存不可」と赤字だけ出て、捨てる以外の道が無かった。
    expect(canDraftTab(tab({ plateNo: '66' }))).toBe(true);
  });

  it('品目だけ打ったタブも下書きにできる', () => {
    const items = Array.from({ length: 7 }, () => emptySlipFormItem());
    items[0] = { ...items[0], productName: '銅A', grossWeight: '120' };
    expect(canDraftTab(tab({ items }))).toBe(true);
  });

  it('備考だけでも内容とみなす', () => {
    expect(canDraftTab(tab({ remarks: '午後もう一台来る' }))).toBe(true);
  });

  it('空のタブは対象外（保存する価値が無い）', () => {
    expect(canDraftTab(tab({}))).toBe(false);
  });

  it('既に伝票になったタブは対象外 — 番号が付いた後に下書きへ戻さない', () => {
    // 戻すと開き直したとき伝票紐付けが空の新規タブになり、
    // もう一度確定すると同じ取引に 2 つ目の伝票番号が振られる。
    expect(canDraftTab(tab({ plateNo: '66', customerName: '田中', savedSlipId: 123 }))).toBe(false);
  });

  it('確定できるタブ(全部入り)も下書きにできる — 相手先が決まっていても逃がせる', () => {
    const items = Array.from({ length: 7 }, () => emptySlipFormItem());
    items[0] = { ...items[0], productName: '銅A', grossWeight: '120' };
    expect(canDraftTab(tab({ plateNo: '66', customerName: '田中', items }))).toBe(true);
  });
});
