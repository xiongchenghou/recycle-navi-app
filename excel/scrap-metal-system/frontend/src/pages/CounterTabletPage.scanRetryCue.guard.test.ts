import { describe, expect, it } from 'vitest';

/**
 * p05_third／p07_again（大王 11-11）は頁が数と印を声の判断へ渡して初めて鳴る。
 * 頁が渡し忘れると単体試験は緑のまま声だけ旧い句に戻るので、源で確かめる。
 */
const src = Object.values(import.meta.glob('./CounterTabletPage.tsx', { query: '?raw', import: 'default', eager: true }))[0] as string;
const block = (start: string, end: string) => { const i = src.indexOf(start); return i < 0 ? '' : src.slice(i, src.indexOf(end, i)); };

describe('読み取りの頁の声へ数と印を渡す', () => {
  it('🔴 pageCueInput が scanRetryCount と cameraRetried を持ち、ScanFace も同じ印を読む', () => {
    expect(src?.length ?? 0).toBeGreaterThan(50_000);
    const cue = block('const pageCueInput: CounterPageCueInput = {', '\n  };');
    expect(cue.length).toBeGreaterThan(200);
    expect(cue).toContain('scanRetryCount, cameraRetried');
    const face = block('<ScanFace', '/>\n');
    expect(face.length).toBeGreaterThan(100);
    expect(face).toContain('retryCount={scanRetryCount}');
    expect(face).toContain('cameraRetried={cameraRetried}');
    expect(face).toContain('onCameraRetried=');
  });
});
