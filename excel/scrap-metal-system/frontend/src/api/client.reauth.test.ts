// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import client from './client';
import { authApi } from './auth';
import { isReauthOpen, registerReauthHost, resetReauthForTest, settleReauth } from '../utils/reauth';

/** 1 回目は 401、2 回目からは 200 を返す偽の通信路。送った Authorization を控える */
function adapterWith401First() {
  const sent: (string | undefined)[] = [];
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const auth = config.headers?.Authorization;
    sent.push(typeof auth === 'string' ? auth : undefined);
    if (sent.length === 1) {
      const response = { status: 401, statusText: '', data: {}, headers: {}, config };
      throw new AxiosError('401', 'ERR_BAD_REQUEST', config, null, response);
    }
    return { status: 200, statusText: 'OK', data: { ok: sent.length }, headers: {}, config };
  };
  return { adapter, sent };
}

async function untilOpen() {
  for (let i = 0; i < 50 && !isReauthOpen(); i++) await new Promise(r => setTimeout(r, 0));
  expect(isReauthOpen()).toBe(true);
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('auth_token', 'old');
  localStorage.setItem('auth_operator', JSON.stringify({ operatorId: 1, loginCode: 'tanaka' }));
});

/** 別の人（operatorId 2）が入った状態にする */
function becomeOther(token: string) {
  localStorage.setItem('auth_token', token);
  localStorage.setItem('auth_operator', JSON.stringify({ operatorId: 2, loginCode: 'suzuki' }));
}
afterEach(() => resetReauthForTest());

describe('営業中に期限が来た 401（大王 2026-11-16「全按推荐」①）', () => {
  it('小窓で入り直したら、断られた要求を新しい鍵で出し直して呼び出し元へ結果を返す', async () => {
    registerReauthHost();
    const { adapter, sent } = adapterWith401First();
    const p = client.get('/slips', { adapter });
    await untilOpen();
    localStorage.setItem('auth_token', 'new');
    settleReauth('renewed');
    await expect(p).resolves.toMatchObject({ data: { ok: 2 } });
    expect(sent).toEqual(['Bearer old', 'Bearer new']);
    // 頁は捨てていない（鍵も消していない）
    expect(localStorage.getItem('auth_token')).toBe('new');
  });

  it('「別の人でログイン」を選んだら出し直さない', async () => {
    registerReauthHost();
    const { adapter, sent } = adapterWith401First();
    const p = client.get('/slips', { adapter });
    await untilOpen();
    settleReauth('abandoned');
    await expect(p).rejects.toMatchObject({ response: { status: 401 } });
    expect(sent).toHaveLength(1);
  });

  it('小窓が居ない所（宿主未登録）は従来どおり鍵を消してログイン頁へ', async () => {
    const { adapter } = adapterWith401First();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {}); // jsdom は頁移動を実装しない
    await expect(client.get('/slips', { adapter })).rejects.toBeTruthy();
    errors.mockRestore();
    expect(isReauthOpen()).toBe(false);
    expect(localStorage.getItem('auth_token')).toBeNull();
  });

  it('送った後に別の標签で入り直していれば、聞かずに今の鍵で出し直す', async () => {
    registerReauthHost();
    const sent: (string | undefined)[] = [];
    const adapter: AxiosAdapter = async (config) => {
      const auth = config.headers?.Authorization;
      sent.push(typeof auth === 'string' ? auth : undefined);
      if (sent.length === 1) {
        localStorage.setItem('auth_token', 'other-tab');
        const response = { status: 401, statusText: '', data: {}, headers: {}, config };
        throw new AxiosError('401', 'ERR_BAD_REQUEST', config, null, response);
      }
      return { status: 200, statusText: 'OK', data: {}, headers: {}, config };
    };
    await expect(client.get('/slips', { adapter })).resolves.toBeTruthy();
    expect(isReauthOpen()).toBe(false);
    expect(sent).toEqual(['Bearer old', 'Bearer other-tab']);
  });

  it('送った後に別の標签で「別の人」が入っていたら、その人の鍵で出し直さない・鍵も頁もそのまま（Codex 査読 P1）', async () => {
    registerReauthHost();
    const sent: (string | undefined)[] = [];
    const adapter: AxiosAdapter = async (config) => {
      const auth = config.headers?.Authorization;
      sent.push(typeof auth === 'string' ? auth : undefined);
      if (sent.length === 1) {
        becomeOther('other-person');
        const response = { status: 401, statusText: '', data: {}, headers: {}, config };
        throw new AxiosError('401', 'ERR_BAD_REQUEST', config, null, response);
      }
      return { status: 200, statusText: 'OK', data: {}, headers: {}, config };
    };
    await expect(client.post('/slips', {}, { adapter })).rejects.toMatchObject({ response: { status: 401 } });
    expect(sent).toEqual(['Bearer old']);
    expect(isReauthOpen()).toBe(false);
    expect(localStorage.getItem('auth_token')).toBe('other-person');
  });

  it('小窓が「入り直せた」と答えても、そのとき鍵を持つのが別の人なら出し直さない', async () => {
    registerReauthHost();
    const { adapter, sent } = adapterWith401First();
    const p = client.post('/slips', {}, { adapter });
    await untilOpen();
    becomeOther('other-person');
    settleReauth('renewed');
    await expect(p).rejects.toMatchObject({ response: { status: 401 } });
    expect(sent).toHaveLength(1);
  });

  it('一晩たまった同じ GET の待ちは、入り直した後 1 本だけ出し直して全員へ同じ結果を返す（UX-029）', async () => {
    registerReauthHost();
    const sent: (string | undefined)[] = [];
    const adapter: AxiosAdapter = async (config) => {
      const auth = config.headers?.Authorization;
      sent.push(typeof auth === 'string' ? auth : undefined);
      if (auth === 'Bearer old') {
        const response = { status: 401, statusText: '', data: {}, headers: {}, config };
        throw new AxiosError('401', 'ERR_BAD_REQUEST', config, null, response);
      }
      return { status: 200, statusText: 'OK', data: { n: sent.length, rows: [1] }, headers: {}, config };
    };
    // 隠れた標签で 1 分ごとに来た同じ問い合わせが、期限切れのまま 30 本たまった
    const waits = Array.from({ length: 30 }, () => client.get('/counter/shifts', { adapter, params: { a: 1 } }));
    // 別の URL・POST は別扱い
    const other = client.get('/counter/screen/status', { adapter });
    const post = client.post('/slips', {}, { adapter });
    await untilOpen();
    localStorage.setItem('auth_token', 'new');
    settleReauth('renewed');
    const results = await Promise.all(waits);
    await other;
    await post;
    const renewed = sent.filter(s => s === 'Bearer new');
    expect(renewed).toHaveLength(3);
    expect(results.every(r => r.status === 200 && Array.isArray(r.data.rows))).toBe(true);
    // 受け取った側が中身をいじっても他の待ちへ漏れない
    results[0].data.rows.push(2);
    expect(results[1].data.rows).toEqual([1]);
    // 待っていた全員（先頭も後続も）が別々の複製を持つ —— 後続どうしで 1 つを共有しない
    expect(new Set(results.map(r => r.data)).size).toBe(30);
    results[1].data.rows.push(3);
    expect(results[2].data.rows).toEqual([1]);
  });

  it('同じ GET でも出し直しが返った後に来た要求は、まとめずにふつうに送る（UX-029）', async () => {
    registerReauthHost();
    const { adapter, sent } = adapterWith401First();
    const p = client.get('/slips', { adapter });
    await untilOpen();
    localStorage.setItem('auth_token', 'new');
    settleReauth('renewed');
    await p;
    await client.get('/slips', { adapter });
    expect(sent).toEqual(['Bearer old', 'Bearer new', 'Bearer new']);
  });

  it('POST は同じ URL・同じ中身でも 1 本ずつ出し直す（書き込みを 1 回に丸めない・UX-029）', async () => {
    registerReauthHost();
    const sent: { method?: string; auth?: string }[] = [];
    const adapter: AxiosAdapter = async (config) => {
      const auth = config.headers?.Authorization;
      sent.push({ method: config.method, auth: typeof auth === 'string' ? auth : undefined });
      if (auth === 'Bearer old') {
        const response = { status: 401, statusText: '', data: {}, headers: {}, config };
        throw new AxiosError('401', 'ERR_BAD_REQUEST', config, null, response);
      }
      return { status: 200, statusText: 'OK', data: {}, headers: {}, config };
    };
    const posts = [client.post('/cash/deposits', { a: 1 }, { adapter }), client.post('/cash/deposits', { a: 1 }, { adapter })];
    await untilOpen();
    localStorage.setItem('auth_token', 'new');
    settleReauth('renewed');
    await Promise.all(posts);
    expect(sent.filter(s => s.auth === 'Bearer new' && s.method === 'post')).toHaveLength(2);
  });

  it('同じ URL でも受け取りの形（json と blob）が違えば別々に出し直す（UX-029）', async () => {
    registerReauthHost();
    const sent: { type?: string; auth?: string }[] = [];
    const adapter: AxiosAdapter = async (config) => {
      const auth = config.headers?.Authorization;
      sent.push({ type: config.responseType, auth: typeof auth === 'string' ? auth : undefined });
      if (auth === 'Bearer old') {
        const response = { status: 401, statusText: '', data: {}, headers: {}, config };
        throw new AxiosError('401', 'ERR_BAD_REQUEST', config, null, response);
      }
      return { status: 200, statusText: 'OK', data: config.responseType ?? 'json', headers: {}, config };
    };
    const json = client.get('/slips/1/pdf', { adapter });
    const blob = client.get('/slips/1/pdf', { adapter, responseType: 'blob' });
    await untilOpen();
    localStorage.setItem('auth_token', 'new');
    settleReauth('renewed');
    expect((await json).data).toBe('json');
    expect((await blob).data).toBe('blob');
    expect(sent.filter(s => s.auth === 'Bearer new')).toHaveLength(2);
  });

  it('先に出し直した要求が取り消されたら、待っていた側は自分で出し直す（取り消しを他人へ移さない・UX-029）', async () => {
    registerReauthHost();
    const sent: (string | undefined)[] = [];
    const adapter: AxiosAdapter = async (config) => {
      const auth = config.headers?.Authorization;
      sent.push(typeof auth === 'string' ? auth : undefined);
      if (auth === 'Bearer old') {
        const response = { status: 401, statusText: '', data: {}, headers: {}, config };
        throw new AxiosError('401', 'ERR_BAD_REQUEST', config, null, response);
      }
      return { status: 200, statusText: 'OK', data: { ok: true }, headers: {}, config };
    };
    const ctrl = new AbortController();
    const leader = client.get('/counter/shifts', { adapter, signal: ctrl.signal });
    const follower = client.get('/counter/shifts', { adapter });
    await untilOpen();
    ctrl.abort();
    localStorage.setItem('auth_token', 'new');
    settleReauth('renewed');
    await expect(leader).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    await expect(follower).resolves.toMatchObject({ data: { ok: true } });
  });

  it('小窓の中でパスワードを間違えても（ログイン端点の 401）、鍵を消さず頁も離れない', async () => {
    // 2026-11-17 真浏览器で発見: 間違えた瞬間に /login へ飛ばされ、打ちかけの伝票ごと失っていた
    registerReauthHost();
    const original = client.defaults.adapter;
    client.defaults.adapter = (async (config: InternalAxiosRequestConfig) => {
      const response = { status: 401, statusText: '', data: { remainingAttempts: 4 }, headers: {}, config };
      throw new AxiosError('401', 'ERR_BAD_REQUEST', config, null, response);
    }) as AxiosAdapter;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = window.location.href;
    try {
      await expect(authApi.login({ loginCode: 'tanaka', password: 'x' })).rejects.toMatchObject({ response: { status: 401 } });
    } finally {
      client.defaults.adapter = original;
    }
    errors.mockRestore();
    expect(localStorage.getItem('auth_token')).toBe('old');
    expect(JSON.parse(localStorage.getItem('auth_operator') || 'null')).toMatchObject({ operatorId: 1, loginCode: 'tanaka' });
    expect(isReauthOpen()).toBe(false);
    expect(window.location.href).toBe(before);
  });
});
