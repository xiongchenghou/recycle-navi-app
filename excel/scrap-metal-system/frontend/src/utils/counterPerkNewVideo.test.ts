// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { perkNewVideo, releasePerkNewVideo, resetPerkNewVideoForTest, startPerkNewVideo, unlockPerkNewVideo } from './counterPerkNewVideo';

const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
const pending: { resolve: () => void; reject: () => void; muted: boolean }[] = [];
let pause: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetPerkNewVideoForTest();
  pending.length = 0;
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    const muted = this.muted;
    return new Promise<void>((resolve, reject) => { pending.push({ resolve, reject: () => reject(new Error('no')), muted }); });
  });
  pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('特典の新版の動画の許し', () => {
  it('無音で動かし、動いたら止めて頭へ。黙ったまま待つ', async () => {
    unlockPerkNewVideo();
    expect(pending.map((p) => p.muted)).toEqual([true]);
    pending[0].resolve();
    await flush();
    expect(pause).toHaveBeenCalledTimes(1);
    expect(perkNewVideo().muted).toBe(true);
  });

  it('拒まれたら、次に押した時にまた試す', async () => {
    unlockPerkNewVideo();
    pending[0].reject();
    await flush();
    unlockPerkNewVideo();
    expect(pending).toHaveLength(2);
  });

  it('🔴 空の再生が終わる前に本物が始まったら、後始末は本物を止めない', async () => {
    unlockPerkNewVideo();
    void startPerkNewVideo(perkNewVideo(), false);
    pending[0].resolve();
    await flush();
    expect(pause).not.toHaveBeenCalled();
    expect(perkNewVideo().muted).toBe(false);
  });

  it('🔴 流している間に押されても、黙らせ直さない', () => {
    void startPerkNewVideo(perkNewVideo(), false);
    unlockPerkNewVideo();
    expect(pending).toHaveLength(1);
    expect(perkNewVideo().muted).toBe(false);
  });

  it('外した後に届いた古い拒否で、隠れて流し直さない', async () => {
    const el = perkNewVideo();
    const done = startPerkNewVideo(el, false);
    releasePerkNewVideo(el);
    pending[0].reject();
    expect(await done).toBe(false);
    expect(pending).toHaveLength(1);
  });

  it('読めなかった要素は作り直し、許しも取り直す', async () => {
    unlockPerkNewVideo();
    pending[0].resolve();
    await flush();
    const old = perkNewVideo();
    Object.defineProperty(old, 'error', { value: { code: 4 } });
    expect(perkNewVideo()).not.toBe(old);
    unlockPerkNewVideo();
    expect(pending).toHaveLength(2);
  });
});
