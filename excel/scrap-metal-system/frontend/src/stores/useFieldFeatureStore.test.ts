import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.hoisted(() => vi.fn());
vi.mock('../api/client', () => ({ default: { get } }));

import { useFieldFeatureStore } from './useFieldFeatureStore';

beforeEach(() => {
  get.mockReset();
  useFieldFeatureStore.getState().reset();
});

describe('外場の開関を一度だけ実測する', () => {
  it('200 のときだけ on（陽性対照）', async () => {
    get.mockResolvedValue({ status: 200, data: '{}' });
    await useFieldFeatureStore.getState().probe('7');
    expect(useFieldFeatureStore.getState().status).toBe('on');
  });

  it.each([404, 403, 401, 500])('%i は off（閉じている側に倒す）', async status => {
    get.mockResolvedValue({ status, data: '' });
    await useFieldFeatureStore.getState().probe('7');
    expect(useFieldFeatureStore.getState().status).toBe('off');
  });

  it('通信失敗も off', async () => {
    get.mockRejectedValue(new Error('network'));
    await useFieldFeatureStore.getState().probe('7');
    expect(useFieldFeatureStore.getState().status).toBe('off');
  });

  it('開関の実測であって業務の読み取りではない: 401 でログアウトさせず、4xx を例外にしない', async () => {
    get.mockResolvedValue({ status: 200, data: '' });
    await useFieldFeatureStore.getState().probe('7');
    const [url, config] = get.mock.calls[0];
    expect(url).toBe('/field-shifts');
    expect(config.skipAuthRedirect).toBe(true);
    expect(config.validateStatus(404)).toBe(true);
    expect(config.params).toEqual({ state: 'OPEN', limit: 1 });
  });

  it('同じ利用者では測り直さない／別の利用者に替われば測り直す', async () => {
    get.mockResolvedValue({ status: 200, data: '' });
    const { probe } = useFieldFeatureStore.getState();
    await probe('7');
    await probe('7');
    expect(get).toHaveBeenCalledTimes(1);
    await probe('8');
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('同じ利用者の測定中に重ねて呼んでも 1 回しか送らない', async () => {
    let release!: (v: { status: number; data: string }) => void;
    get.mockReturnValue(new Promise(r => { release = r; }));
    const { probe } = useFieldFeatureStore.getState();
    const first = probe('7');
    const second = probe('7');
    release({ status: 200, data: '' });
    await Promise.all([first, second]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(useFieldFeatureStore.getState().status).toBe('on');
  });

  it('測っている間に利用者が替わったら、古い結果を新しい利用者に当てない', async () => {
    let releaseOld!: (v: { status: number; data: string }) => void;
    get.mockReturnValueOnce(new Promise(r => { releaseOld = r; }));
    get.mockResolvedValueOnce({ status: 404, data: '' });
    const { probe } = useFieldFeatureStore.getState();
    const old = probe('7');
    await probe('8');
    expect(useFieldFeatureStore.getState().status).toBe('off');
    releaseOld({ status: 200, data: '' }); // 遅れて 7 の「開いている」が届く
    await old;
    expect(useFieldFeatureStore.getState()).toMatchObject({ key: '8', status: 'off' });
  });

  it('ログアウト（reset）後に届いた結果は捨てる', async () => {
    let release!: (v: { status: number; data: string }) => void;
    get.mockReturnValue(new Promise(r => { release = r; }));
    const pending = useFieldFeatureStore.getState().probe('7');
    useFieldFeatureStore.getState().reset();
    release({ status: 200, data: '' });
    await pending;
    expect(useFieldFeatureStore.getState()).toMatchObject({ key: null, status: 'unknown' });
  });
});
