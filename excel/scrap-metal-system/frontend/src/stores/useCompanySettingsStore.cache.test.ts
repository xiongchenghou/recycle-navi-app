// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * ナビの社名は<b>最初の描画から</b>出ていなければならない（裁定 111）。
 *
 * 取得を待ってから社名を入れると、横バー配置では社名の幅ぶん隣の釦と項目が右へ押される
 * （PR #1810 の査読指摘）。ログイン画面が控えている社名（auth_branding_cache）を
 * store の初期値に使い、届いた値・会社設定で保存した値は同じ控えへ書き戻す。
 */
const get = vi.hoisted(() => vi.fn());
vi.mock('../api/client', () => ({ default: { get } }));

const KEY = 'auth_branding_cache';
const load = async () => {
  vi.resetModules();
  return (await import('./useCompanySettingsStore')).useCompanySettingsStore;
};

beforeEach(() => { localStorage.clear(); get.mockReset(); });
afterEach(() => { localStorage.clear(); });

describe('会社設定 store と社名の控え', () => {
  it('控えが在れば、通信の前から社名を持っている（まだ loaded ではない＝取り直す）', async () => {
    localStorage.setItem(KEY, JSON.stringify({ companyName: '仁和商事(株)', sloganText: '街の金属を、次の資源へ。', logoImage: '/logo.png' }));
    const store = await load();
    expect(store.getState().settings).toMatchObject({ companyName: '仁和商事(株)', sloganText: '街の金属を、次の資源へ。', logoImage: '/logo.png' });
    expect(store.getState().loaded).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  it('控えが無い・壊れているときは null（仮の社名を出す材料を作らない）', async () => {
    expect((await load()).getState().settings).toBeNull();
    localStorage.setItem(KEY, '{broken');
    expect((await load()).getState().settings).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({}));
    expect((await load()).getState().settings).toBeNull();
  });

  it('取得できたら控えへ書き戻す（次の再読込の最初の描画に使う）', async () => {
    get.mockResolvedValue({ data: { companyName: '新しい社名', sloganText: '標語', logoImage: '/new.png' } });
    const store = await load();
    await store.getState().fetch();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ companyName: '新しい社名', sloganText: '標語', logoImage: '/new.png' });
  });

  it('会社設定画面の保存（setState 直書き）でも、控えには 3 項目だけを書く', async () => {
    const store = await load();
    store.setState({ settings: { companyName: '保存した社名', sloganText: '', logoImage: '', address: '東京都…', invoiceNumber: 'T1234567890123' } as never });
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ companyName: '保存した社名', sloganText: '', logoImage: '' });
  });

  it('取得に失敗しても控えの社名は消さない', async () => {
    localStorage.setItem(KEY, JSON.stringify({ companyName: '仁和商事(株)' }));
    get.mockRejectedValue(new Error('network'));
    const store = await load();
    await store.getState().fetch();
    expect(store.getState().settings?.companyName).toBe('仁和商事(株)');
    expect(JSON.parse(localStorage.getItem(KEY)!).companyName).toBe('仁和商事(株)');
  });
});
