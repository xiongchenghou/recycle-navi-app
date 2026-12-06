import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import client from './client';
import { counterAgentClient, isCounterCredentialRejected } from './counterAgent';
import { useAuthStore } from '../stores/useAuthStore';

const operatorAdapter = client.defaults.adapter;
const deviceAdapter = counterAgentClient.defaults.adapter;
let handled401 = 0;
let requestConfigs: InternalAxiosRequestConfig[] = [];
let observer: number;

/** 合成の期限切れ JWT。署名は無効・実在の操作員も秘密情報も含まない。 */
const expiredToken = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMtdGVzdCIsImV4cCI6MX0.c3ludGhldGlj';

function rejectedAdapter(status: number): AxiosAdapter {
  return async (config) => {
    requestConfigs.push(config);
    throw new AxiosError('synthetic unauthorized', 'ERR_BAD_REQUEST', config, undefined, {
      status, statusText: 'Unauthorized', data: {}, headers: new AxiosHeaders(), config,
    });
  };
}

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  });
  vi.stubGlobal('window', { location: { pathname: '/counter', href: '/counter' } });
  useAuthStore.getState().logout();
  requestConfigs = [];
  handled401 = 0;
  client.defaults.adapter = rejectedAdapter(401);
  observer = client.interceptors.response.use(undefined, (error) => {
    handled401 += 1;
    return Promise.reject(error);
  });
});

afterEach(() => {
  client.interceptors.response.eject(observer);
  client.defaults.adapter = operatorAdapter;
  counterAgentClient.defaults.adapter = deviceAdapter;
  useAuthStore.getState().logout();
  vi.unstubAllGlobals();
});

describe('公開受付のログイン復元 — 実際の store / axios 応答処理', () => {
  it('token が無いと復元 API を呼ばず、/counter に留まる', () => {
    expect(useAuthStore.getState().restore()).toBe(false);
    expect(requestConfigs).toHaveLength(0);
    expect(window.location.href).toBe('/counter');
  });

  it('合成の期限切れ token の /auth/me が401でも /counter に留まる', async () => {
    localStorage.setItem('auth_token', expiredToken);
    localStorage.setItem('auth_operator', JSON.stringify({
      operatorId: 0, name: 'TEST ONLY', role: 'OPERATOR', mustChangePassword: false,
    }));
    expect(useAuthStore.getState().restore()).toBe(true);
    await vi.waitFor(() => expect(handled401).toBe(1));
    expect(requestConfigs[0].url).toBe('/auth/me');
    expect(requestConfigs[0].headers.Authorization).toBe(`Bearer ${expiredToken}`);
    expect(window.location.href).toBe('/counter');
  });

  it('操作員画面の401（小窓の宿主が居ない所）は token を消し、元の頁を覚えた /login へ移す（大王 2026-11-16「全按推荐」⑧）', async () => {
    vi.stubGlobal('window', { location: { pathname: '/slips/new', href: '/slips/new' } });
    localStorage.setItem('auth_token', expiredToken);
    localStorage.setItem('auth_operator', '{}');
    await expect(client.get('/auth/me')).rejects.toMatchObject({ response: { status: 401 } });
    expect(window.location.href).toBe(`/login?next=${encodeURIComponent('/slips/new')}`);
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('auth_operator')).toBeNull();
  });
});

describe('iPad 設備資格の認証経路は変えない', () => {
  it.each([401, 403])('設備資格の%sは呼び出し元に届き、JWTや/loginへ切り替えない', async (status) => {
    localStorage.setItem('auth_token', expiredToken);
    localStorage.setItem('counter_device_key', 'SYNTHETIC-DEVICE-KEY');
    counterAgentClient.defaults.adapter = rejectedAdapter(status);
    const error = await counterAgentClient.get('/counter-agent/poll').catch((err: unknown) => err);
    expect(isCounterCredentialRejected(error)).toBe(true);
    expect(requestConfigs[0].headers['X-Counter-Key']).toBe('SYNTHETIC-DEVICE-KEY');
    expect(requestConfigs[0].headers.Authorization).toBeUndefined();
    expect(window.location.href).toBe('/counter');
    expect(localStorage.getItem('counter_device_key')).toBe('SYNTHETIC-DEVICE-KEY');
  });
});
