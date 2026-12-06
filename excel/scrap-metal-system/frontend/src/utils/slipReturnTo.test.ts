import { describe, it, expect, vi } from 'vitest';
import { slipSavedToastOptions } from './slipReturnTo';

describe('保存後に「取引履歴へ戻る」を添えるか', () => {
  it('帰り道が在れば添える。押したときだけ移動する', () => {
    const go = vi.fn();
    const opts = slipSavedToastOptions('/history?q=90037', '取引履歴へ戻る', go);
    expect(opts?.action.label).toBe('取引履歴へ戻る');
    // 🔴 作った時点では移動しない（自動で飛ばさない）
    expect(go).not.toHaveBeenCalled();
    opts!.action.onClick();
    expect(go).toHaveBeenCalledWith('/history?q=90037');
  });

  it('🔴 帰り道が無ければ添えない — 押しても何も起きない釦を作らない', () => {
    const go = vi.fn();
    expect(slipSavedToastOptions(null, 'x', go)).toBeUndefined();
    expect(slipSavedToastOptions(undefined, 'x', go)).toBeUndefined();
    expect(slipSavedToastOptions('', 'x', go)).toBeUndefined();
    expect(slipSavedToastOptions('   ', 'x', go)).toBeUndefined();
  });
});
