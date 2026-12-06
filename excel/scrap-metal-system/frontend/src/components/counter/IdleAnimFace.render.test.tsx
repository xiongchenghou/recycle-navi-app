// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { I18nContext } from '../../i18n/LanguageProvider';
import { loadLocale, translate } from '../../i18n/index';
import type { Locale } from '../../i18n/types';
import { IDLE_ANIM_SCENES, IDLE_ANIM_SCENE_MS, IDLE_ANIM_LOOP_MS, emitCounterLocalePick } from '../../utils/counterIdleAnim';

// 言語釦の購読は本物のまま通し、購読した数と解除した数だけ数える（A2 #1802 P3: 外れたら解除する）
const subs = vi.hoisted(() => ({ added: 0, removed: 0 }));
vi.mock('../../utils/counterIdleAnim', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../utils/counterIdleAnim')>();
  return {
    ...real,
    onCounterLocalePick: (fn: Parameters<typeof real.onCounterLocalePick>[0]) => {
      subs.added += 1;
      const off = real.onCounterLocalePick(fn);
      return () => { subs.removed += 1; off(); };
    },
  };
});

vi.mock('../../stores/useCompanySettingsStore', () => ({
  useCompanySettingsStore: (select: (x: unknown) => unknown) => select({ settings: { companyName: '合成店舗' } }),
}));
import { IdleAnimFace } from './IdleAnimFace';

/**
 * 待機の説明・第 3 版（大王 11-21 裁定）: 幕が時計で進む・字幕は日本語＋中英の小字の交代・
 * 待機の間に言語釦を押せば丸ごとその言語・部品が外れたら時計も消える。
 */
let setPageLocale: (l: Locale) => void = () => {};
function Host({ initial = 'ja-JP' as Locale }) {
  const [locale, setLocale] = useState<Locale>(initial);
  // 頁（CounterTabletPage）の setLocale と同じ: 値を変え、選んだことを知らせる（守りは counterIdleVideo.guard）
  const pick = (l: Locale) => { setLocale(l); emitCounterLocalePick(l); };
  setPageLocale = pick;
  return (
    <I18nContext.Provider value={{ locale, setLocale: pick, t: (k, p) => translate(locale, k, p) }}>
      <IdleAnimFace />
    </I18nContext.Provider>
  );
}

const cap = () => screen.getByTestId('counter-idle-anim-cap').textContent;
const sub = () => screen.getByTestId('counter-idle-anim-sub').textContent;
const root = () => screen.getByTestId('counter-idle-anim');
async function advance(ms: number) { await act(async () => { vi.advanceTimersByTime(ms); }); }
/** 幕ごとに時計を進める（次の幕の時計は描き直しの後に掛かるので、まとめて進めると 1 幕しか進まない） */
async function advanceScenes(n: number, from = 0) {
  for (let i = 0; i < n; i++) await advance(IDLE_ANIM_SCENE_MS[IDLE_ANIM_SCENES[(from + i) % IDLE_ANIM_SCENES.length]!]);
}

beforeAll(async () => { await loadLocale('zh-CN'); await loadLocale('en-US'); });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('待機の説明・第 3 版', () => {
  it('陽性対照: 1 周は 6 幕・約 20 秒', () => {
    expect(IDLE_ANIM_SCENES).toHaveLength(6);
    expect(IDLE_ANIM_LOOP_MS).toBeGreaterThanOrEqual(19_000);
    expect(IDLE_ANIM_LOOP_MS).toBeLessThanOrEqual(22_000);
  });

  it('🔴 既定は日本語の字幕＋小字は 1 周目 中文・2 周目 English', async () => {
    render(<Host />);
    expect(root().dataset.scene).toBe('handwrite');
    expect(cap()).toBe('これまでは、毎回手書き。');
    expect(sub()).toBe('以前，每次都要手写。');
    await advance(IDLE_ANIM_SCENE_MS.handwrite);
    expect(root().dataset.scene).toBe('idScan');
    expect(cap()).toBe('免許証を置けば、名前も住所も自動。');
    await advanceScenes(5, 1);
    expect(root().dataset.scene).toBe('handwrite');
    expect(cap()).toBe('これまでは、毎回手書き。');
    expect(sub()).toBe('Before: handwriting, every time.');
  });

  it('🔴 前の客が中文のまま残っていても、待機の説明は日本語から始まる', () => {
    render(<Host initial="zh-CN" />);
    expect(root().dataset.main).toBe('ja-JP');
    expect(cap()).toBe('これまでは、毎回手書き。');
  });

  it('🔴 待機の間に言語釦を押したら丸ごとその言語・小字は出さない', async () => {
    render(<Host />);
    await act(async () => { setPageLocale('en-US'); });
    expect(root().dataset.main).toBe('en-US');
    expect(cap()).toBe('Before: handwriting, every time.');
    expect(sub()).toBe('');
    expect(root().textContent).not.toMatch(/[ぁ-んァ-ヶ]/);
  });

  it('🔴 英語を選んだ後に日本語へ戻したら日本語になる（挂載時と同じ値でも取りこぼさない・Codex #1802 P2）', async () => {
    render(<Host />);
    await act(async () => { setPageLocale('en-US'); });
    expect(root().dataset.main).toBe('en-US');
    await act(async () => { setPageLocale('ja-JP'); });
    expect(root().dataset.main).toBe('ja-JP');
    expect(cap()).toBe('これまでは、毎回手書き。');
    expect(sub()).toBe('');
  });

  it('🔴 日→中→日 と押したら日本語へ戻る（A2 #1802 RETURN ②の再現）', async () => {
    render(<Host />);
    await act(async () => { setPageLocale('zh-CN'); });
    expect(root().dataset.main).toBe('zh-CN');
    await act(async () => { setPageLocale('ja-JP'); });
    expect(root().dataset.main).toBe('ja-JP');
    expect(cap()).toBe('これまでは、毎回手書き。');
  });

  it('🔴 前の客の中文が残った頁で「中文」を押したら中文になる（値が変わらなくても届く・Codex #1802 P2）', async () => {
    render(<Host initial="zh-CN" />);
    expect(root().dataset.main).toBe('ja-JP');
    await act(async () => { setPageLocale('zh-CN'); });
    expect(root().dataset.main).toBe('zh-CN');
    expect(cap()).toBe('以前，每次都要手写。');
  });

  it('🔴 結びは「免許証などをご用意ください」', async () => {
    render(<Host />);
    await advanceScenes(5);
    expect(root().dataset.scene).toBe('ready');
    expect(root().textContent).toContain('免許証などをご用意ください');
  });

  it('🔴 部品が外れたら言語釦の購読も解除する（外れた後の押下で消えた部品へ届けない・A2 #1802 P3）', async () => {
    subs.added = 0; subs.removed = 0;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = render(<Host />);
    expect(subs.added).toBe(1);          // 陽性対照: 挂載で 1 本購読している
    expect(subs.removed).toBe(0);
    view.unmount();
    expect(subs.removed).toBe(subs.added);
    await act(async () => { emitCounterLocalePick('en-US'); });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('🔴 部品が外れたら幕の時計も残らない（派単で face が外れる＝止まる）', async () => {
    const view = render(<Host />);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
