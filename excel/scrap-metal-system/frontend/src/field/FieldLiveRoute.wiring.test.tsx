// @vitest-environment jsdom
/**
 * 🔴 FieldLiveRoute の接続を守る（#1635 A の指摘）：入れ替えの門が数える品名待ちの行は、
 * 画面（FieldDevice → FieldPage）へ渡した drafts と<b>同じ物</b>が save() で受けた行でなければならない。
 * localStorage を読み直して数える作り（容量切れで 0 になる・Codex P2）へ戻ったら赤。
 */
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDraftRows } from './fieldDraftRows';
import type { FieldRow } from './fieldModel';

const seen: { drafts?: FieldDraftRows; draftRows?: () => number | null } = {};
const captured = (): typeof seen => seen;

vi.mock('./FieldDevice', () => ({
  default: (p: { page?: { drafts?: FieldDraftRows } }) => { seen.drafts = p.page?.drafts; return null; },
}));
vi.mock('./realFieldRuntime', () => ({ realFieldRuntime: () => ({ pairing: {}, port: {} }), probeFieldLockdown: () => Promise.resolve() }));
vi.mock('./fieldBuildSwap', async (orig) => ({
  ...(await orig<typeof import('./fieldBuildSwap')>()),
  useFieldBuildSwap: (d: { draftRows: () => number | null }) => { seen.draftRows = d.draftRows; },
}));

const row = (o: Partial<FieldRow> = {}): FieldRow => ({
  key: 'r1', readingId: null, lineId: null, productId: null, productName: '', gross: '1230', tare: '', dustRate: '0', deduction: '0', ...o,
});
const T = Date.parse('2026-11-13T03:00:00Z');

async function mount() {
  vi.resetModules();
  seen.drafts = undefined; seen.draftRows = undefined;
  const { default: FieldLiveRoute } = await import('./FieldLiveRoute');
  render(<FieldLiveRoute />);
  const got = captured();   // mock の中で書き換わる（直に読むと TS が代入直後の undefined のまま絞り込む）
  return { drafts: got.drafts, count: got.draftRows! };
}

describe('🔴 FieldLiveRoute：入れ替えの門は画面が渡した品名待ちの行で数える', () => {
  beforeEach(() => { window.localStorage.clear(); });
  afterEach(() => { vi.restoreAllMocks(); window.localStorage.clear(); });

  it('画面が save() した行の数がそのまま門に届く（画面に渡す drafts と数える drafts は同じ物）', async () => {
    const { drafts, count } = await mount();
    expect(drafts).toBeDefined();
    expect(count()).toBe(0);
    drafts!.save({ tabA: [row()], tabB: [row({ key: 'r2' }), row({ key: 'r3', readingId: 'rd-1' })] }, T);
    expect(count()).toBe(2);   // 後端に在る行（readingId あり）は数えない
    drafts!.save({}, T);
    expect(count()).toBe(0);
  });

  it('🔴 端末に書けなくても（容量切れ）、画面が save() した行を数える（localStorage を読み直さない）', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const { drafts, count } = await mount();
    drafts!.save({ tabA: [row()] }, T);
    expect(window.localStorage.getItem('field-draft-rows/1')).toBeNull();  // 本当に書けていない
    expect(count()).toBe(1);
  });

  it('🔴 localStorage が使えない端末では数えられない＝null（入れ替えない）・画面は覚えずに動く', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    const { drafts, count } = await mount();
    expect(drafts).toBeUndefined();
    expect(count()).toBeNull();
  });
});
