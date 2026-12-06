import { describe, it, expect, vi, beforeEach } from 'vitest';

const warning = vi.fn();
vi.mock('sonner', () => ({ toast: { warning: (...a: unknown[]) => warning(...a) } }));

import { hasOutboundWarning, notifyOutboundWarning } from './slipOutboundWarning';
import type { Slip } from '../types';

describe('slipOutboundWarning', () => {
  beforeEach(() => warning.mockReset());

  it('後端が outboundWarning を載せたときだけ一行出す（伝票番号つき）', () => {
    const res = { data: { slipNo: 101780, outboundWarning: '在庫の出荷記録だけ作れませんでした' } as Slip };
    expect(notifyOutboundWarning(res)).toBe(res);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(String(warning.mock.calls[0][0])).toContain('101780');
  });

  it('成功時（null・空・無し）は何も出さない', () => {
    for (const data of [{ slipNo: 1 }, { slipNo: 1, outboundWarning: '' }, { slipNo: 1, outboundWarning: '  ' }, null]) {
      notifyOutboundWarning({ data: data as Slip | null });
    }
    expect(warning).not.toHaveBeenCalled();
    expect(hasOutboundWarning(undefined)).toBe(false);
  });
});
