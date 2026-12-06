import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 売りの出荷記録が作れなかったときの一行（裁定 110・V170）。後端は新規・更新・復元・区分訂正の 4 経路で
 * `outboundWarning` を載せるので、前端も 4 経路とも `notifyOutboundWarning` を通す（区分訂正の取りこぼし＝A 指摘②）。
 */

const warning = vi.fn();
vi.mock('sonner', () => ({ toast: { warning: (...a: unknown[]) => warning(...a) } }));
const reply = { data: { slipNo: 101780, outboundWarning: '在庫の出荷記録だけ作れませんでした' } };
vi.mock('./client', () => ({
  default: {
    post: () => Promise.resolve(reply),
    put: () => Promise.resolve(reply),
    patch: () => Promise.resolve(reply),
  },
}));

const { slipApi } = await import('./slips');

describe('slipApi —— 出荷記録の失敗を 4 経路とも知らせる', () => {
  beforeEach(() => warning.mockReset());

  it.each([
    ['create', () => slipApi.create({} as never)],
    ['update', () => slipApi.update(1, {} as never)],
    ['restore', () => slipApi.restore(1)],
    ['correctSlipType', () => slipApi.correctSlipType(1, 'SALE', 3)],
  ])('%s', async (_name, call) => {
    await call();
    expect(warning).toHaveBeenCalledTimes(1);
    expect(String(warning.mock.calls[0][0])).toContain('101780');
  });
});
