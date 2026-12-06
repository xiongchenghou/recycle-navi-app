import { beforeEach, describe, expect, it } from 'vitest';
import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { withDeviceLockdownObserving } from './counterAgent';
import { isDeviceLockedDown, resetDeviceLockdownForTest } from '../utils/deviceLockdown';
import counterAgentSrc from './counterAgent.ts?raw';

const LOCKED = { error: 'システムは管理者により一時停止されています。', lockdown: true };
const config = { headers: {} } as InternalAxiosRequestConfig;

function resolved(status: number): AxiosAdapter {
  return async (c) => ({ status, data: {}, headers: {}, config: c, statusText: '' }) as AxiosResponse;
}
function rejected(status: number | null, data: unknown = null): AxiosAdapter {
  return async (c) => {
    const response = status === null ? undefined
      : ({ status, data, headers: {}, config: c, statusText: '' } as AxiosResponse);
    throw new AxiosError('x', status === null ? 'ERR_NETWORK' : 'ERR_BAD_RESPONSE', c, null, response);
  };
}

describe('受付 iPad の通路の緊急ロックの見張り（adapter で包む）', () => {
  beforeEach(() => resetDeviceLockdownForTest());

  it('本文が文字列のまま（adapter の段・実物の通信と同じ）でも 423 lockdown を見分ける', async () => {
    await withDeviceLockdownObserving(rejected(423, JSON.stringify(LOCKED)))(config).catch(() => {});
    expect(isDeviceLockedDown()).toBe(true);
    await withDeviceLockdownObserving(rejected(423, 'not json'))(config).catch(() => {});
    expect(isDeviceLockedDown()).toBe(false);
  });

  it('423 lockdown で止まり、応答も失敗もそのまま投げ直す', async () => {
    await expect(withDeviceLockdownObserving(rejected(423, LOCKED))(config)).rejects.toBeInstanceOf(AxiosError);
    expect(isDeviceLockedDown()).toBe(true);
  });

  it('通信失敗・5xx では止めたまま・解けた証拠（200 / 403）で戻る', async () => {
    await withDeviceLockdownObserving(rejected(423, LOCKED))(config).catch(() => {});
    await withDeviceLockdownObserving(rejected(null))(config).catch(() => {});
    await withDeviceLockdownObserving(rejected(503, { error: 'x' }))(config).catch(() => {});
    expect(isDeviceLockedDown()).toBe(true);
    const res = await withDeviceLockdownObserving(resolved(200))(config);
    expect(res.status).toBe(200);
    expect(isDeviceLockedDown()).toBe(false);
    await withDeviceLockdownObserving(rejected(423, LOCKED))(config).catch(() => {});
    await withDeviceLockdownObserving(rejected(403))(config).catch(() => {});
    expect(isDeviceLockedDown()).toBe(false);
  });

  it('🔴 平板の通路の adapter に見張りを実際に被せている', () => {
    expect(counterAgentSrc.length).toBeGreaterThan(5000);
    expect(counterAgentSrc).toMatch(/agent\.defaults\.adapter = withDeviceLockdownObserving\(axios\.getAdapter\(agent\.defaults\.adapter\)\)/);
  });
});
