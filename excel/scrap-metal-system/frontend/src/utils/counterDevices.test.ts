import { describe, it, expect, beforeEach } from 'vitest';
import counterTabletRaw from '../pages/CounterTabletPage.tsx?raw';
import counterDevicesPageRaw from '../pages/CounterDevicesPage.tsx?raw';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';

/**
 * このリポジトリの Vitest は node 環境で走る。jsdom を足すためだけに依存を増やさない
 * 流儀なので、`draftStorage.test.ts` と同じ最小実装を置く
 * （jsdom を指定すると opaque origin で localStorage が投げ、
 *   こちらの try/catch が握り潰して「未選択」に化ける —— 実際に一度そうなった）。
 */
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
} as Storage;

const {
  DEFAULT_DEVICE_KEY,
  counterSoundNotArmed,
  canDeleteCounterDevice,
  isCounterDeviceUsable,
  readDefaultCounterDevice,
  saveDefaultCounterDevice,
  readDefaultCounterTerminal,
  readConfirmedCounterDevices,
  markCounterDeviceConfirmed,
  CONFIRMED_DEVICES_KEY,
} = await import('./counterDevices');

const NOW = new Date('2026-09-15T21:00:00');

describe('使える端末かどうか（V93）', () => {
  it('無効化された端末は使えない', () => {
    expect(isCounterDeviceUsable({ status: 'REVOKED' }, NOW)).toBe(false);
  });

  it('長期資格（期限なし）は使える', () => {
    expect(isCounterDeviceUsable({ status: 'ACTIVE' }, NOW)).toBe(true);
    expect(isCounterDeviceUsable({ status: 'ACTIVE', expiresAt: undefined }, NOW)).toBe(true);
  });

  it('🔴 当日限りは status が ACTIVE のまま期限だけ切れる（裁定 67-1②）', () => {
    // status だけ見ると「有効」に見える端末が、iPad 側では 401 で弾かれる。
    // 画面が「使えます」と言うのに繋がらない、が一番調べにくい形
    expect(
      isCounterDeviceUsable({ status: 'ACTIVE', expiresAt: '2026-09-15T20:59:00' }, NOW)
    ).toBe(false);
  });

  it('期限が先ならまだ使える', () => {
    expect(
      isCounterDeviceUsable({ status: 'ACTIVE', expiresAt: '2026-09-15T23:59:59' }, NOW)
    ).toBe(true);
  });

  it('期限が読めない値なら締め出さない（最終判断は後端が持つ）', () => {
    expect(isCounterDeviceUsable({ status: 'ACTIVE', expiresAt: 'ではない' }, NOW)).toBe(true);
  });
});

describe('この PC の既定端末', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('選んでいなければ null', () => {
    expect(readDefaultCounterDevice()).toBeNull();
  });

  it('選んだものを読み返せる', () => {
    saveDefaultCounterDevice('dev-1');
    expect(readDefaultCounterDevice()).toBe('dev-1');
    expect(localStorage.getItem(DEFAULT_DEVICE_KEY)).toBe('dev-1');
  });

  it('null を渡すと消える（無効化した端末を既定に残さない）', () => {
    saveDefaultCounterDevice('dev-1');
    saveDefaultCounterDevice(null);
    expect(readDefaultCounterDevice()).toBeNull();
  });

  it('空白だけの値は選んでいないものとして扱う', () => {
    localStorage.setItem(DEFAULT_DEVICE_KEY, '   ');
    expect(readDefaultCounterDevice()).toBeNull();
  });

  it('🔴 登録端末の id も一緒に覚える（翌日は行が変わるので、端末の id で同じ平板を見つける・大王 2026-10-19）', () => {
    saveDefaultCounterDevice('dev-1', 'term-a');
    expect(readDefaultCounterTerminal()).toBe('term-a');
    // 今日だけの端末（登録端末が無い）を選んだら、前の端末の id を残さない
    saveDefaultCounterDevice('dev-2');
    expect(readDefaultCounterTerminal()).toBeNull();
    saveDefaultCounterDevice('dev-3', 'term-b');
    saveDefaultCounterDevice(null);
    expect(readDefaultCounterTerminal()).toBeNull();
  });
});

describe('この PC が一度でも送った平板（「新」の印を外す・大王 2026-10-19）', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('送ったことが無ければ空', () => {
    expect(readConfirmedCounterDevices()).toEqual([]);
  });

  it('確かめた平板を覚える（重ねて覚えない）', () => {
    markCounterDeviceConfirmed('dev-1');
    markCounterDeviceConfirmed('dev-2');
    markCounterDeviceConfirmed('dev-1');
    expect(readConfirmedCounterDevices()).toEqual(['dev-2', 'dev-1']);
  });

  it('古い順に捨てて 50 件までにする（行は毎日変わる）', () => {
    for (let i = 0; i < 60; i++) markCounterDeviceConfirmed(`dev-${i}`);
    const kept = readConfirmedCounterDevices();
    expect(kept).toHaveLength(50);
    expect(kept[0]).toBe('dev-10');
    expect(kept.at(-1)).toBe('dev-59');
  });

  it('壊れた値は空として扱う', () => {
    localStorage.setItem(CONFIRMED_DEVICES_KEY, '{not json');
    expect(readConfirmedCounterDevices()).toEqual([]);
    localStorage.setItem(CONFIRMED_DEVICES_KEY, '[1,"dev-1",null]');
    expect(readConfirmedCounterDevices()).toEqual(['dev-1']);
  });
});

/* ══════════════════ ⑩ 音の準備（2026-09-17） ══════════════════ */

describe('音の準備が済んでいない端末（⑩）', () => {
  it('iPad が名乗る「まだ鳴らせない」を拾う', () => {
    expect(counterSoundNotArmed('sound:NOT-ARMED（iPad の画面に一度触れてください）')).toBe(true);
  });

  it('済んでいる端末には警告を出さない', () => {
    expect(counterSoundNotArmed('sound:armed')).toBe(false);
  });

  it('🔴 名乗らない端末（古い版・空・null）には警告を出さない', () => {
    // 毎日警告が出ると、本当に鳴らない日の警告が埋もれる
    for (const note of [null, undefined, '', '向き:横 電池:80%']) {
      expect(counterSoundNotArmed(note), String(note)).toBe(false);
    }
  });
});

describe('待機画面に係員向けの物を置かない（⑩・大王の指摘 2026-09-17）', () => {
  it('🔴 「音の準備（係員）」の鍵が三言語とも消えている（孤児を残さない）', () => {
    for (const [name, table] of [['ja-JP', jaJP], ['zh-CN', zhCN], ['en-US', enUS]] as const) {
      // 陽性対照: 待機画面の鍵そのものは在る（検出器が空振りしていない）
      expect(Object.keys(table), name).toContain('counter.idle.wait');
      expect(Object.keys(table), name).not.toContain('counter.idle.start');
    }
  });

  it('🔴 待機画面に押せる物が 1 つも無い（実装を釘で見る）', () => {
    // この画面には描画テストが無く、釦が戻っても振る舞いの断言では捕まらない
    const idle = counterTabletRaw.slice(
      counterTabletRaw.indexOf('function IdleFace('),
      counterTabletRaw.indexOf('function ServingFace(')
    );
    expect(idle.length, '陽性対照: IdleFace の本体を切り出せている').toBeGreaterThan(100);
    expect(idle).not.toContain('<button');
    expect(idle).not.toContain('counter-arm-sound');
  });
});

describe('canDeleteCounterDevice（使えなくなった端末だけ消せる・V115）', () => {
  const now = new Date('2026-09-26T12:00:00+09:00');

  it('無効化した端末は消せる', () => {
    expect(canDeleteCounterDevice({ status: 'REVOKED' }, now)).toBe(true);
  });

  it('期限の切れた当日限りの端末（ACTIVE のまま）は消せる', () => {
    expect(canDeleteCounterDevice({ status: 'ACTIVE', expiresAt: '2026-09-26T00:00:00' }, now)).toBe(true);
  });

  it('🔴 まだ使える端末は消せない（先に無効化させる）', () => {
    expect(canDeleteCounterDevice({ status: 'ACTIVE' }, now)).toBe(false);
    expect(canDeleteCounterDevice({ status: 'ACTIVE', expiresAt: '2026-09-27T00:00:00' }, now)).toBe(false);
  });
});

describe('受付端末ページの削除釦の接線', () => {
  const page = counterDevicesPageRaw;

  it('母数: ページを読めている', () => {
    expect(page.length).toBeGreaterThan(2000);
  });

  it('削除釦の出し分けは canDeleteCounterDevice を通す（JSX に条件を書かない）', () => {
    expect(page).toMatch(/canDeleteCounterDevice\(d\)\s*&&/);
    expect(page).toContain('deleteCounterDevice(device.id)');
  });
});
