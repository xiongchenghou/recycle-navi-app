import { describe, it, expect } from 'vitest';
import { resolvePlateSearchMode, PLATE_FULL_LENGTH } from './plateSearchMode';

describe('resolvePlateSearchMode — 伝票入力（完全一致のみ）', () => {
  // 大王の裁定 2026-08-14:「入力した車号が何番なら、その番号の客だけを出す」
  it.each(['8', '86', '860', '8604'])('%s — 桁数によらず完全一致', (input) => {
    expect(resolvePlateSearchMode(input, true)).toBe('exact');
  });

  it('1桁でも前方一致に落ちない — 本番に1桁車号の顧客が442件いる', () => {
    expect(resolvePlateSearchMode('8', true)).not.toBe('prefix');
  });
});

describe('resolvePlateSearchMode — 名寄せウィザード（既定・前方一致を残す）', () => {
  it.each(['8', '86', '860'])('%s — 4桁未満は前方一致で候補を出す', (input) => {
    expect(resolvePlateSearchMode(input, false)).toBe('prefix');
  });

  it('4桁は完全一致', () => {
    expect(resolvePlateSearchMode('8604', false)).toBe('exact');
  });

  it('既定値は前方一致側 — 引数なしの呼び出し元を壊さない', () => {
    expect(resolvePlateSearchMode('8', false)).toBe('prefix');
  });
});

describe('PLATE_FULL_LENGTH', () => {
  it('一連番号は最大4桁', () => {
    expect(PLATE_FULL_LENGTH).toBe(4);
  });
});

// ---- 呼び出し側の口径を固定する。切替時の再取得は useCustomerSearch.race.test.tsx でも実行する ----
// node:fs を使わず Vite の glob で読む — @types/node が無い構成でも `tsc --noEmit` が通る。
// `fullWidthConvention.test.ts` と同じ作法（node:fs 版は typecheck 門禁を落とす）
const SOURCES = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** `components/SlipForm.tsx` のような src 相対パスで原文を引く */
const src = (rel: string): string => {
  const hit = Object.entries(SOURCES).find(([path]) => path.endsWith(`/${rel}`));
  if (!hit) throw new Error(`原文が見つからない: ${rel}（移動・改名したらこのテストも直す）`);
  return hit[1];
};

describe('L7: 車号検索の口径と、ブラウザ入力履歴の抑止', () => {
  it('伝票入力は完全一致で呼ぶ', () => {
    expect(src('components/SlipForm.tsx')).toContain('useCustomerSearch(true)');
  });

  it('名寄せウィザードは前方一致のまま（大王裁定：重複客を探す画面なので残す）', () => {
    expect(src('components/customer/CustomerMergeWizard.tsx')).toContain('useCustomerSearch()');
  });

  it('車号・顧客名の入力欄は autoComplete="off" — 黒い入力履歴が候補一覧を覆う', () => {
    const s = src('components/SlipForm.tsx');
    // 車号
    expect(s).toMatch(/data-tour="plate-no"[\s\S]{0,400}?autoComplete="off"/);
    // 顧客名
    expect(s).toMatch(/data-tour="customer-name"[\s\S]{0,400}?autoComplete="off"/);
  });

  it('hook は plateExactOnly を依存配列に入れる（stale closure 防止）', () => {
    const hook = src('hooks/useCustomerSearch.ts');
    const start = hook.indexOf('const search = useCallback(');
    const end = hook.indexOf('const searchByName = useCallback(', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const search = hook.slice(start, end);
    expect(search).toContain('resolvePlateSearchMode(sanitized, plateExactOnly)');
    const deps = search.match(/\},\s*\[([^\]]+)\]\);/);
    expect(deps, '車号検索 callback の依存配列が実在する').not.toBeNull();
    expect(deps![1].split(',').map(name => name.trim())).toContain('plateExactOnly');
  });
});
