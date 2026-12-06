// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import client from './client';
import { isReauthOpen, registerReauthHost, resetReauthForTest } from '../utils/reauth';

/** 緊急ロック中の後端: 鍵があれば 423 lockdown、鍵を捨てた後は 401 */
const lockedBackend: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const auth = config.headers?.Authorization;
  const response: AxiosResponse = typeof auth === 'string'
    ? { status: 423, statusText: '', data: { error: '一時停止', lockdown: true }, headers: {}, config }
    : { status: 401, statusText: '', data: {}, headers: {}, config };
  throw new AxiosError(String(response.status), 'ERR_BAD_REQUEST', config, null, response);
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('auth_token', 'old');
  localStorage.setItem('auth_operator', JSON.stringify({ operatorId: 3, loginCode: 'makoto' }));
});
afterEach(() => resetReauthForTest());

describe('緊急ロック（裁定 300）で操作員の画面を送り出す', () => {
  it('🔴 423 で鍵を捨てた後の 401 で入り直しの小窓を開かない（開くと /login?as=other が行き先を上書きし、止められた知らせが消える）', async () => {
    registerReauthHost();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {}); // jsdom は頁移動を実装しない
    await expect(client.get('/slips', { adapter: lockedBackend })).rejects.toMatchObject({ response: { status: 423 } });
    expect(localStorage.getItem('auth_token')).toBeNull();
    await expect(client.get('/auth/me', { adapter: lockedBackend })).rejects.toMatchObject({ response: { status: 401 } });
    for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0));
    errors.mockRestore();
    expect(isReauthOpen()).toBe(false);
  });
});
