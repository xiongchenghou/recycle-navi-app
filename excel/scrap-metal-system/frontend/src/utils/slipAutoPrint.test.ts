// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// 代理打印は 2026-10-10 に止めた（./agentPrintSwitch）。眠らせた仕組みを守る試験は「使える」で走らせ、止めた形は下の試験が見る
const agentSwitch = vi.hoisted(() => ({ available: true }));
vi.mock('./agentPrintSwitch', () => ({ get AGENT_PRINT_AVAILABLE() { return agentSwitch.available; } }));
import type { CounterSession } from '../api/counter';
import { AUTO_PRINT_ATTEMPT_PREFIX, AUTO_PRINT_ENABLED_KEY, autoPrintAlreadyAttempted, LEGACY_AUTO_PRINT_ENABLED_KEY, autoPrintIdentity, autoPrintRequestKey, claimAutoPrint, readAutoPrintEnabled,
  resetAutoPrintAttemptsForTest, saveAutoPrintEnabled, type AutoPrintCandidate } from './slipAutoPrint';
const candidate = (): AutoPrintCandidate => ({ tabId: 'tab-A', activeTabId: 'tab-A', isActive: true,
  enabled: true, savedSlipId: 77, revision: 'current', busy: false, alreadyPrinted: false,
  session: { id: 'session-A', pcTabKey: 'tab-A', slipId: 77, status: 'COMPLETED', detailsConfirmedAt: 'now',
    details: { rev: 'current', confirmedRev: 'current', total: 100, confirmedTotal: 100 } } });
const values = new Map<string, string>();
const storage = { getItem: vi.fn((key: string) => values.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
  removeItem: vi.fn((key: string) => { values.delete(key); }) };
beforeEach(async () => {
  values.clear(); vi.clearAllMocks();
  storage.getItem.mockImplementation((key: string) => values.get(key) ?? null);
  storage.setItem.mockImplementation((key: string, value: string) => { values.set(key, value); });
  storage.removeItem.mockImplementation((key: string) => { values.delete(key); });
  vi.stubGlobal('localStorage', storage); resetAutoPrintAttemptsForTest();
  const moduleName = 'node:crypto'; const { webcrypto } = await import(/* @vite-ignore */ moduleName);
  vi.stubGlobal('crypto', webcrypto);
  const lockTails = new Map<string, Promise<unknown>>();
  vi.stubGlobal('navigator', { locks: { request: vi.fn((name: string, _options: object, callback: () => unknown) => {
    const next = (lockTails.get(name) ?? Promise.resolve()).then(callback);
    lockTails.set(name, next.then(() => {}, () => {}));
    return next;
  }) } });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe('per-PC automatic print safety', () => {
  it('🔴 代理打印を止めている間（10-10）は、この PC に ON が残っていても OFF', () => {
    agentSwitch.available = false;
    try {
      values.set(AUTO_PRINT_ENABLED_KEY, 'on');
      expect(readAutoPrintEnabled()).toBe(false);
    } finally { agentSwitch.available = true; }
    expect(readAutoPrintEnabled()).toBe(true);   // 陽性対照: 同じ控えでも「使える」なら ON と読む
  });
  it('🔴 10-10 以前の旧名の ON は読まない（開け直した瞬間に昔 ON にした PC から代理へ飛ばない・10-13）', () => {
    values.set(LEGACY_AUTO_PRINT_ENABLED_KEY, 'on');
    expect(readAutoPrintEnabled()).toBe(false);
    values.set(AUTO_PRINT_ENABLED_KEY, 'on');
    expect(readAutoPrintEnabled()).toBe(true);   // 陽性対照: 新しい名前で ON にした PC だけ
    expect(AUTO_PRINT_ENABLED_KEY).not.toBe(LEGACY_AUTO_PRINT_ENABLED_KEY);
  });
  it('defaults off; only explicit on is enabled and off removes it', () => {
    expect(readAutoPrintEnabled()).toBe(false);
    expect(saveAutoPrintEnabled(true)).toBe(true); expect(readAutoPrintEnabled()).toBe(true);
    expect(window.localStorage.getItem(AUTO_PRINT_ENABLED_KEY)).toBe('on');
    saveAutoPrintEnabled(false); expect(readAutoPrintEnabled()).toBe(false);
  });
  it('storage failures remain off and are reported', () => {
    vi.spyOn(storage, 'getItem').mockImplementation(() => { throw new Error('unavailable'); });
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('unavailable'); });
    expect(readAutoPrintEnabled()).toBe(false); expect(saveAutoPrintEnabled(true)).toBe(false);
  });
  it.each([
    { enabled: false }, { savedSlipId: null }, { busy: true },
    { alreadyPrinted: true }, { revision: 'edited' }, { session: null },
  ])('does not print ineligible state %o', patch => expect(autoPrintIdentity({ ...candidate(), ...patch })).toBeNull());
  // 大王 11-08 卡答「走代理的电脑后台也打」: ON（代理）の PC は別の標签を操作中でも同じ版を一度だけ刷る
  it.each([{ isActive: false }, { activeTabId: 'tab-B' }, { isActive: false, activeTabId: 'tab-B' }])('prints from a background tab when enabled %o', patch => {
    expect(autoPrintIdentity({ ...candidate(), ...patch })).toBe(autoPrintIdentity(candidate()));
    expect(autoPrintIdentity({ ...candidate(), ...patch, enabled: false })).toBeNull();
  });
  describe('🔴 販売: 客が iPad で確認・署名したら自動で刷る（大王 2026-11-25・それまで 92 枚中 自動 0 枚）', () => {
    const details = { rev: 'current', confirmedRev: 'current', total: 100, confirmedTotal: 100 };
    const sale = (patch: Partial<CounterSession> = {}): AutoPrintCandidate => ({ ...candidate(),
      // 販売は確認と署名が 1 手（confirmSaleDetails）。受付は刷り終わるまで IN_PROGRESS・signedAt も確認時刻も持たない
      session: { id: 'session-S', pcTabKey: 'tab-A', slipId: 77, mode: 'SALE', status: 'IN_PROGRESS', details, ...patch } });
    it('確認・署名した版なら刷る（刷る時機の設定には左右されない）', () => {
      expect(autoPrintIdentity(sale())).not.toBeNull();
      for (const printTrigger of ['SIGNED', 'CONFIRMED'] as const) expect(autoPrintIdentity(sale({ printTrigger }))).not.toBeNull();
    });
    it('裏の標签でも刷る（買取と同じ・裁定 244）', () => {
      expect(autoPrintIdentity({ ...sale(), isActive: false, activeTabId: 'tab-B' })).not.toBeNull();
    });
    it.each<[string, Partial<CounterSession>]>([
      ['まだ確認していない', { details: { rev: 'current', total: 100 } }],
      ['確認した後に送り直した', { details: { ...details, confirmedRev: 'old' } }],
      ['確認した合計と違う', { details: { ...details, confirmedTotal: 99 } }],
      ['取り消した受付', { status: 'CANCELLED' }],
      ['別の伝票に付いている', { slipId: 78 }],
      ['まだ伝票に付いていない', { slipId: undefined }],
    ])('%s → 刷らない', (_name, patch) => {
      expect(autoPrintIdentity(sale(patch))).toBeNull();
    });
    it('印刷済み・画面の明細を直した・自動印刷 OFF → 刷らない', () => {
      for (const patch of [{ alreadyPrinted: true }, { revision: 'edited' }, { enabled: false }]) {
        expect(autoPrintIdentity({ ...sale(), ...patch })).toBeNull();
      }
    });
  });
  it('rejects old slip/tab/session confirmation and mismatching amounts', () => {
    const c = candidate();
    for (const session of [{ ...c.session!, slipId: 78 }, { ...c.session!, pcTabKey: 'tab-B' },
      { ...c.session!, details: { ...c.session!.details, confirmedTotal: 101 } }]) {
      expect(autoPrintIdentity({ ...c, session })).toBeNull();
    }
  });
  it('claims each group/revision once, including failure; new confirmed revision gets a new claim', async () => {
    const c = candidate(); const key = autoPrintIdentity(c)!;
    expect((await claimAutoPrint(key)).kind).toBe('claimed'); expect((await claimAutoPrint(key)).kind).toBe('alreadyAttempted');
    c.revision = 'new'; c.session!.details = { rev: 'new', confirmedRev: 'new', total: 200, confirmedTotal: 200 };
    expect((await claimAutoPrint(autoPrintIdentity(c)!)).kind).toBe('claimed');
  });
  it('secure request keys are stable and bounded for long detail revisions', async () => {
    const identity = autoPrintIdentity(candidate())! + 'x'.repeat(4000);
    // Node WebCrypto is the same SHA-256 API used by HTTPS browsers.
    const moduleName = 'node:crypto';
    const { webcrypto } = await import(/* @vite-ignore */ moduleName);
    vi.stubGlobal('crypto', webcrypto);
    expect(await autoPrintRequestKey(identity)).toBe(await autoPrintRequestKey(identity));
    expect((await autoPrintRequestKey(identity)).length).toBe(69);
    vi.unstubAllGlobals();
  });
  it('survives a fresh module/reload with unchanged browser storage', async () => {
    const identity = autoPrintIdentity(candidate())!;
    expect((await claimAutoPrint(identity)).kind).toBe('claimed');
    vi.resetModules();
    const fresh = await import('./slipAutoPrint');
    expect((await fresh.claimAutoPrint(identity)).kind).toBe('alreadyAttempted');
  });
  it('the same group and revision opened in another tab/session uses the same durable reservation', async () => {
    const first = candidate(); first.groupSlipIds = [78, 77];
    const second = { ...candidate(), tabId: 'tab-B', activeTabId: 'tab-B', groupSlipIds: [77, 78],
      session: { ...candidate().session!, id: 'session-B', pcTabKey: 'tab-B' } };
    expect(autoPrintIdentity(first)).toBe(autoPrintIdentity(second));
    await claimAutoPrint(autoPrintIdentity(first)!); resetAutoPrintAttemptsForTest();
    expect((await claimAutoPrint(autoPrintIdentity(second)!)).kind).toBe('alreadyAttempted');
  });
  it('only a SHA-256 storage key and the write time are persisted, never the original details or identity', async () => {
    const c = candidate(); c.revision = '{"name":"テスト氏名","phone":"00000000000","address":"テスト住所"}';
    c.session!.details = { rev: c.revision, confirmedRev: c.revision, total: 100, confirmedTotal: 100 };
    const result = await claimAutoPrint(autoPrintIdentity(c)!);
    expect(result.kind).toBe('claimed'); expect(values.size).toBe(1);
    const [[key, value]] = [...values];
    expect(key).toMatch(new RegExp(`^${AUTO_PRINT_ATTEMPT_PREFIX}auto-[a-f0-9]{64}$`)); expect(value).toMatch(/^[0-9]{13}$/); // 書いた時刻（古い控えを消すため）
    expect(key + value).not.toContain('テスト'); expect(key + value).not.toContain(c.revision);
  });
  it.each(['getItem', 'setItem'] as const)('storage %s failure never grants automatic printing', async method => {
    vi.spyOn(storage, method).mockImplementation(() => { throw new Error('storage unavailable'); });
    expect((await claimAutoPrint(autoPrintIdentity(candidate())!)).kind).toBe('storageFailed');
    expect((await claimAutoPrint(autoPrintIdentity(candidate())!)).kind).toBe('alreadyAttempted');
  });
  it('silent storage failure also prevents automatic dispatch', async () => {
    vi.spyOn(storage, 'setItem').mockImplementation(() => {});
    expect((await claimAutoPrint(autoPrintIdentity(candidate())!)).kind).toBe('storageFailed');
  });
  it('missing secure SHA-256 fails safely instead of using an unstable random persistent key', async () => {
    vi.stubGlobal('crypto', {});
    expect((await claimAutoPrint(autoPrintIdentity(candidate())!)).kind).toBe('storageFailed');
    expect(values.size).toBe(0);
  });
  it('duplicate effects during an async digest produce only one claimed attempt', async () => {
    let finish!: (bytes: ArrayBuffer) => void;
    vi.stubGlobal('crypto', { subtle: { digest: () => new Promise<ArrayBuffer>(resolve => { finish = resolve; }) } });
    const identity = autoPrintIdentity(candidate())!; const first = claimAutoPrint(identity);
    expect((await claimAutoPrint(identity)).kind).toBe('alreadyAttempted');
    finish(new Uint8Array(32).buffer);
    expect((await first).kind).toBe('claimed'); expect(values.size).toBe(1);
  });

  it('missing cross-window exclusion explicitly disables automatic printing', async () => {
    vi.stubGlobal('navigator', {});
    expect((await claimAutoPrint(autoPrintIdentity(candidate())!)).kind).toBe('protectionUnavailable');
    expect(values.size).toBe(0);
  });
  it('uses an exclusive origin lock for the same hash across separate module instances', async () => {
    const identity = autoPrintIdentity(candidate())!;
    vi.resetModules(); const otherWindow = await import('./slipAutoPrint');
    const result = await Promise.all([claimAutoPrint(identity), otherWindow.claimAutoPrint(identity)]);
    expect(result.map(r => r.kind).sort()).toEqual(['alreadyAttempted', 'claimed']);
    expect(navigator.locks.request).toHaveBeenCalledTimes(2);
    expect(navigator.locks.request).toHaveBeenCalledWith(expect.stringMatching(/^counter_auto_print_attempt_v1:auto-[a-f0-9]{64}$/),
      { mode: 'exclusive' }, expect.any(Function));
    expect(values.size).toBe(1);
  });

  it('a gate changed during digest/lock wait cannot consume the durable attempt', async () => {
    const identity = autoPrintIdentity(candidate())!;
    expect((await claimAutoPrint(identity, () => false)).kind).toBe('ineligible');
    expect(values.size).toBe(0);
    expect((await claimAutoPrint(identity, () => true)).kind).toBe('claimed');
  });

});

describe('autoPrintAlreadyAttempted（102886: 一度自動で試した版に「自動で印刷中（押さなくてよい）」と言い続けない）', () => {
  it('未試行は false・claim 後は true・別の版は false', async () => {
    const identity = autoPrintIdentity(candidate())!;
    expect(await autoPrintAlreadyAttempted(identity)).toBe(false);
    expect((await claimAutoPrint(identity)).kind).toBe('claimed');
    expect(await autoPrintAlreadyAttempted(identity)).toBe(true);
    expect(await autoPrintAlreadyAttempted(autoPrintIdentity({ ...candidate(), revision: 'next',
      session: { ...candidate().session!, details: { rev: 'next', confirmedRev: 'next', total: 100, confirmedTotal: 100 } } })!)).toBe(false);
  });
  it('再読み込み後（記憶は localStorage だけ）も true', async () => {
    const identity = autoPrintIdentity(candidate())!;
    await claimAutoPrint(identity); resetAutoPrintAttemptsForTest();
    expect(await autoPrintAlreadyAttempted(identity)).toBe(true);
  });
  it('localStorage が読めなくても例外を出さず false', async () => {
    storage.getItem.mockImplementation(() => { throw new Error('blocked'); });
    expect(await autoPrintAlreadyAttempted(autoPrintIdentity(candidate())!)).toBe(false);
  });
});
