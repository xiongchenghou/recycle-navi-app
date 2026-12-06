// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import DrinkPerkFace, { DRINK_PERK_VIDEO_SRC } from './DrinkPerkFace';
import { translate } from '../../i18n';

/** public/ に実在する動画（`node:fs` は使わない —— CI の tsconfig に @types/node が無い） */
const publicVideos = Object.keys(
  import.meta.glob('/public/**/*.mp4', { query: '?url', import: 'default', eager: true }),
);

afterEach(cleanup);

describe('DrinkPerkFace（p18 お飲み物版・大王 2026-10-23）', () => {
  it('感謝の見出しと「係員が伝票をお渡しします」を残したまま、配音と同じ一言だけを出す（人数・本数は書かない）', () => {
    render(<DrinkPerkFace durationMs={15_000} />);
    const face = screen.getByTestId('counter-drink-perk');
    // 既定の言語（zh-CN）で描いた字が、その言語の訳と一致する
    for (const key of ['counter.done.title', 'counter.done.body', 'counter.drinkPerk.title', 'counter.drinkPerk.body'] as const) {
      expect(face.textContent).toContain(translate('zh-CN', key));
    }
    // 大王 2026-10-25「不要出现来几人拿几瓶」
    expect(face.textContent).not.toMatch(/[0-9３]\s*(瓶|个人|人)|几/);
  });

  it('日本語の文案は配音と同じ（大王 2026-10-25）（3 言語とも訳が在る）', () => {
    expect(translate('ja-JP', 'counter.drinkPerk.title')).toBe('お飲み物をどうぞ');
    expect(translate('ja-JP', 'counter.drinkPerk.body')).toBe('うしろのお飲み物を、どうぞお持ちください。');
    for (const locale of ['ja-JP', 'zh-CN', 'en-US'] as const) {
      expect(translate(locale, 'counter.drinkPerk.title')).not.toBe('counter.drinkPerk.title');
      expect(translate(locale, 'counter.drinkPerk.body').length).toBeGreaterThan(0);
    }
  });

  it('🔴 短片は消音・インライン・ループしない（iOS で自動再生でき、最後の画で止まる）', () => {
    render(<DrinkPerkFace durationMs={15_000} />);
    const video = screen.getByTestId('counter-drink-perk-video') as HTMLVideoElement;
    expect(video.muted).toBe(true);
    expect(video.hasAttribute('playsinline')).toBe(true);
    expect(video.hasAttribute('autoplay')).toBe(true);
    expect(video.loop).toBe(false);
    expect(video.getAttribute('src')).toBe(DRINK_PERK_VIDEO_SRC);
  });

  it('動画のファイルが public/ に実在する（綴り違いは例外を出さず黒い枠になるだけ）', () => {
    expect(publicVideos.length).toBeGreaterThan(0);
    expect(publicVideos).toContain(`/public${DRINK_PERK_VIDEO_SRC}`);
  });

  it('進度条は 0 から始まり、渡された時間で満ちる', async () => {
    render(<DrinkPerkFace durationMs={15_000} />);
    const bar = screen.getByTestId('counter-drink-perk-progress');
    expect(bar.style.transform).toBe('scaleX(0)');
    await act(async () => { await new Promise(r => setTimeout(r, 60)); });
    expect(bar.style.transform).toBe('scaleX(1)');
    expect(bar.style.transitionDuration).toBe('15000ms');
  });
});
