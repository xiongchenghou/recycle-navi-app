import { describe, expect, it } from 'vitest';
import { UX_API_ENDPOINTS, UX_API_SKIPPED, isUxApiControl, uxApiControl } from './counterUxVocabulary';

/**
 * 平板が叩く `/counter-agent/…` を足したのに語彙へ足し忘れると、その接口の待ちは黙って数えられない。
 * 前端の源（テスト以外）を全部読み、接口の字面が「数える（UX_API_ENDPOINTS）」か「わざと数えない（UX_API_SKIPPED）」の
 * どちらかに必ず在ることを見る。コメントの中の字面は数えない。
 */
const SOURCES = import.meta.glob(['/src/**/*.ts', '/src/**/*.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const prod = Object.entries(SOURCES).filter(([f]) => !/\.test\.tsx?$/.test(f) && !f.endsWith('/counterUxVocabulary.ts'));

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\w])\/\/.*$/gm, '$1');
}

function literals(): Map<string, string> {
  const out = new Map<string, string>();
  for (const [f, src] of prod) {
    for (const m of stripComments(src).matchAll(/['"`]\/counter-agent\/([a-z0-9/_-]+)['"`]/g)) out.set(m[1], f);
  }
  return out;
}

describe('平板の接口の計時の語彙（足し忘れ）', () => {
  it('前端の源を本当に読めている（母数）', () => {
    expect(prod.length).toBeGreaterThanOrEqual(500);
    expect(literals().size).toBeGreaterThanOrEqual(38);
  });

  it('接口の字面は全部「数える」か「わざと数えない」のどちらかに在る', () => {
    const known = new Set<string>([...UX_API_ENDPOINTS, ...Object.keys(UX_API_SKIPPED)]);
    expect([...literals()].filter(([p]) => !known.has(p)).map(([p, f]) => `${f}: ${p}`)).toEqual([]);
  });

  it('語彙の接口は全部どこかで本当に叩いている（綴り違いで黙って数えない便を作らない）', () => {
    const used = literals();
    expect(UX_API_ENDPOINTS.filter(p => !used.has(p))).toEqual([]);
  });

  it('「数える」と「数えない」は重ならない・長ポーリングと統計の便そのものは数えない', () => {
    expect(UX_API_ENDPOINTS.filter(p => p in UX_API_SKIPPED)).toEqual([]);
    for (const p of ['poll', 'session', 'ux-events', 'screen']) expect(p in UX_API_SKIPPED).toBe(true);
  });

  it('🔴 平板の通路に応答拦截器を付けていない（計時は adapter で測る）', () => {
    const src = SOURCES['/src/api/counterAgent.ts'];
    expect(src.length).toBeGreaterThan(5000);
    expect(stripComments(src)).not.toMatch(/interceptors\.response/);
    expect(src).toMatch(/withCounterAgentTiming\(axios\.getAdapter\(agent\.defaults\.adapter\)\)/);
  });
});

describe('uxApiControl（URL → 控件名）', () => {
  it('基点つき・基点なし・問い合わせつきでも名前は同じ。URL の問い合わせは名前に残さない', () => {
    expect(uxApiControl('/counter-agent/confirm', '/api')).toBe('api:confirm');
    expect(uxApiControl('/counter-agent/postal/code?zip=1234567', 'https://api.example.test/api/')).toBe('api:postal.code');
    expect(uxApiControl('https://api.example.test/api/counter-agent/registration/select', 'https://api.example.test/api'))
      .toBe('api:registration.select');
    expect(uxApiControl('/counter-agent/perk-lottery/draw#x')).toBe('api:perk-lottery.draw');
  });

  it('数えない便・知らない便・他の通路は null', () => {
    for (const u of ['/counter-agent/poll', '/counter-agent/session', '/counter-agent/ux-events', '/counter-agent/screen',
      '/counter-agent/unknown', '/slips/1', '', null, undefined]) {
      expect(uxApiControl(u as string | null | undefined, '/api')).toBeNull();
    }
  });

  it('isUxApiControl は uxApiControl が作る名前だけを通す', () => {
    for (const p of UX_API_ENDPOINTS) expect(isUxApiControl(uxApiControl(`/counter-agent/${p}`))).toBe(true);
    for (const s of ['api:poll', 'api:', 'confirm', 'api:confirm.x', 'api:postal/code', null]) expect(isUxApiControl(s)).toBe(false);
  });
});
