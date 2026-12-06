import { afterEach, describe, expect, it, vi } from 'vitest';
import { pcTraceUuid } from './pcTraceUuid';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
afterEach(() => vi.unstubAllGlobals());

describe('pcTraceUuid', () => {
  it('randomUUID があればそれを返す', () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'fixed' });
    expect(pcTraceUuid()).toBe('fixed');
  });
  it('randomUUID が無くても getRandomValues で v4 形の UUID を作る', () => {
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = (i * 37 + 11) & 255; return a; } });
    expect(pcTraceUuid()).toMatch(V4);
  });
  it('crypto が全く無くても Math.random で v4 形の UUID を作り、毎回違う', () => {
    vi.stubGlobal('crypto', undefined);
    const a = pcTraceUuid(); const b = pcTraceUuid();
    expect(a).toMatch(V4); expect(b).toMatch(V4); expect(a).not.toBe(b);
  });
});
