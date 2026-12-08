import { describe, it, expect, vi } from 'vitest';
import { installPickerAuth } from './pickerSession';

type H = (x: any) => any;
function fakeClient() {
  const req: H[] = []; const resOk: H[] = []; const resErr: H[] = [];
  const calls: any[] = [];
  const client: any = (cfg: any) => { calls.push(cfg); return Promise.resolve({ status: 200, config: cfg }); };
  client.interceptors = {
    request: { use: (f: H) => req.push(f) },
    response: { use: (ok: H, err: H) => { resOk.push(ok); resErr.push(err); } },
  };
  return { client, req, resErr, calls };
}
const e401 = (url = '/products', extra = {}) => ({ config: { url, headers: {}, ...extra }, response: { status: 401 } });

describe('installPickerAuth（期限切れでも /login へ飛ばさない・面板で入り直したら続ける）', () => {
  it('どの要求にも skipAuthRedirect を付ける（Web の client が頁を /login へ移さない）', () => {
    const f = fakeClient();
    installPickerAuth(f.client, { onExpired: () => undefined });
    expect(f.req[0]({ url: '/products', headers: {} }).skipAuthRedirect).toBe(true);
  });
  it('401 → 面板に知らせ、入り直したら同じ要求を 1 回だけ出し直す', async () => {
    const f = fakeClient();
    const onExpired = vi.fn();
    const gate = installPickerAuth(f.client, { onExpired });
    const p = f.resErr[0](e401());
    await Promise.resolve();
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(f.calls).toHaveLength(0);
    gate.renewed();
    const r = await p;
    expect(r.status).toBe(200);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]._xlRetried).toBe(true);
  });
  it('同時に何本 401 が来ても知らせは 1 回', async () => {
    const f = fakeClient();
    const onExpired = vi.fn();
    const gate = installPickerAuth(f.client, { onExpired });
    const ps = [f.resErr[0](e401('/products')), f.resErr[0](e401('/product-selector-templates'))];
    await Promise.resolve();
    expect(onExpired).toHaveBeenCalledTimes(1);
    gate.renewed();
    await Promise.all(ps);
    expect(f.calls).toHaveLength(2);
  });
  it('出し直しでもまた 401 なら、それ以上は回さず断る', async () => {
    const f = fakeClient();
    installPickerAuth(f.client, { onExpired: () => undefined });
    await expect(f.resErr[0](e401('/products', { _xlRetried: true }))).rejects.toBeTruthy();
  });
  it('閉じたら待っている要求は断る（待たせっぱなしにしない）', async () => {
    const f = fakeClient();
    const gate = installPickerAuth(f.client, { onExpired: () => undefined });
    const p = f.resErr[0](e401());
    await Promise.resolve();
    gate.abandoned();
    await expect(p).rejects.toBeTruthy();
    expect(f.calls).toHaveLength(0);
  });
  it('401 以外（断網・500）はそのまま断る', async () => {
    const f = fakeClient();
    const onExpired = vi.fn();
    installPickerAuth(f.client, { onExpired });
    await expect(f.resErr[0]({ config: { url: '/products' } })).rejects.toBeTruthy();
    await expect(f.resErr[0]({ config: { url: '/products' }, response: { status: 500 } })).rejects.toBeTruthy();
    expect(onExpired).not.toHaveBeenCalled();
  });
  it('待っている間かどうかを見られる（帯を出す・消す）', async () => {
    const f = fakeClient();
    const seen: boolean[] = [];
    const gate = installPickerAuth(f.client, { onExpired: () => undefined, onWaiting: (w) => seen.push(w) });
    const p = f.resErr[0](e401());
    await Promise.resolve();
    gate.renewed();
    await p;
    expect(seen).toEqual([true, false]);
  });
});
