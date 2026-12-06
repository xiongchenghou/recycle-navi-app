// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * 会社設定「顔で探す」の iPad のカメラ位置（大王 2026-11-24・D 稿 Bxwm1jAH）。
 * 既定は「自動」・一押しで保存・他の設定（開関・告示・秒数）は今のまま送る。
 */
const api = vi.hoisted(() => ({ searchSettings: vi.fn(), updateSearchSettings: vi.fn() }));
vi.mock('../../api/counterFace', () => ({ counterFaceApi: api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import CounterFaceLookupPanel from './CounterFaceLookupPanel';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const settings = { searchEnabled: true, searchNoticePostedAt: '2026-11-23T10:00:00', lookupAlignSeconds: 30 };
const pressed = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-testid="counter-face-search-camera"] [role="radio"]')]
    .filter(b => b.getAttribute('aria-checked') === 'true').map(b => b.getAttribute('data-camera-side'));

describe('CounterFaceLookupPanel・iPad のカメラ位置', () => {
  it('値が無い（旧い後端）・知らない値なら「自動」が選ばれている。4 つの選択肢が並ぶ', async () => {
    for (const lookupCameraSide of [undefined, null, 'SIDEWAYS']) {
      api.searchSettings.mockResolvedValueOnce({ data: { ...settings, lookupCameraSide } });
      const { container, unmount } = render(<CounterFaceLookupPanel />);
      await waitFor(() => expect(container.querySelector('[data-testid="counter-face-search-camera"]')).not.toBeNull());
      expect([...container.querySelectorAll('[data-camera-side]')].map(b => b.getAttribute('data-camera-side'))).toEqual(['AUTO', 'LEFT', 'RIGHT', 'TOP']);
      expect(pressed(container), String(lookupCameraSide)).toEqual(['AUTO']);
      unmount();
    }
  });

  it('「左」を押すと LEFT だけ送り、開関・告示はそのまま・秒数は送らない（＝今のまま）。選んだ物は押しても送らない', async () => {
    api.searchSettings.mockResolvedValueOnce({ data: { ...settings, lookupCameraSide: 'AUTO' } });
    api.updateSearchSettings.mockResolvedValueOnce({ data: { ...settings, lookupCameraSide: 'LEFT' } });
    const { container } = render(<CounterFaceLookupPanel />);
    await waitFor(() => expect(pressed(container)).toEqual(['AUTO']));
    fireEvent.click(container.querySelector('[data-camera-side="LEFT"]')!);
    await waitFor(() => expect(pressed(container)).toEqual(['LEFT']));
    expect(api.updateSearchSettings).toHaveBeenCalledTimes(1);
    expect(api.updateSearchSettings).toHaveBeenCalledWith(true, true, undefined, 'LEFT');
    fireEvent.click(container.querySelector('[data-camera-side="LEFT"]')!);
    expect(api.updateSearchSettings).toHaveBeenCalledTimes(1);
  });
});
