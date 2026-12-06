import { describe, it, expect } from 'vitest';
import { RECENT_PRICE_CHANGE_DAYS, recentPriceDirection } from './recentPriceDirection';

const NOW = new Date('2026-09-26T18:00:00');

describe('recentPriceDirection（▲▼ は 7 日以内の改定だけ）', () => {
  it('窓は 7 日（大王の選択）', () => expect(RECENT_PRICE_CHANGE_DAYS).toBe(7));

  it('7 日以内の上げ・下げはそのまま出す', () => {
    expect(recentPriceDirection('up', '2026-09-25T10:00:00', NOW)).toBe('up');
    expect(recentPriceDirection('down', '2026-09-19T18:00:00', NOW)).toBe('down');
  });

  it('7 日を過ぎた改定は出さない', () => {
    expect(recentPriceDirection('up', '2026-09-19T17:59:00', NOW)).toBeNull();
    expect(recentPriceDirection('down', '2026-08-24T09:00:00', NOW)).toBeNull();
  });

  it('時刻が分からない・壊れている矢印は出さない（古いまま残さない）', () => {
    expect(recentPriceDirection('up', null, NOW)).toBeNull();
    expect(recentPriceDirection('up', undefined, NOW)).toBeNull();
    expect(recentPriceDirection('up', 'not-a-date', NOW)).toBeNull();
  });

  it('向きの無い品目は出さない', () => {
    expect(recentPriceDirection('-', '2026-09-25T10:00:00', NOW)).toBeNull();
    expect(recentPriceDirection(null, '2026-09-25T10:00:00', NOW)).toBeNull();
  });
});

import selectorSrc from '../components/ProductSelector.tsx?raw';
import { codeOnly } from './testing/sourceGuards';

describe('商品選択の結線（▲▼ はこの関数を通す・見出し帯はグラデに戻さない）', () => {
  const code = codeOnly(selectorSrc);
  it('札の矢印は recentPriceDirection を通る（priceDirection を直に読まない）', () => {
    expect(code).toContain('recentPriceDirection(product.priceDirection, product.priceChangedAt');
    expect(code).not.toContain('dirBadge(product.priceDirection)');
  });
  it('分類の見出しは淡色地＋左の色標 4px（大王 2026-10-06「B」・#569）。グラデ・絵文字・実心帯を戻さない', () => {
    expect(code).toContain('inset 4px 0 0 ${color}');
    expect(code).not.toContain('--ps-head-bg');
    expect(code).not.toContain('linear-gradient(135deg');
    expect(code).not.toContain('{cat.icon}');
    expect(code).not.toContain('{activeDragCat.icon}');
  });
});
