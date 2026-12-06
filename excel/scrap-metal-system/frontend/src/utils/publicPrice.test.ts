import { describe, it, expect } from 'vitest';
import {
  canIssuePreview,
  changedItemCount,
  formatDiffValue,
  groupDiff,
  previewIsExpired,
  previewSecondsLeft,
  publishBlockers,
  publisherSummary,
} from './publicPrice';
import type { PublicPriceDiffRow, PublicPriceStatus } from '../api/publicPrices';

/**
 * この画面はレンダリングテストが無い（プロジェクト全体でゼロ）。
 * 「発布できるか・できない理由は何か・18 項をどう並べるか」を JSX に埋めると
 * 誰も守れなくなるので、判断は純関数に出してここで固定する。
 */

const ready: PublicPriceStatus = {
  mappingState: 'CONFIRMED',
  mappingVersion: 'map.1',
  mappedItemCount: 18,
  mappingBlocksRealDraft: false,
  controlledPriceVersion: 7,
  websiteReady: true,
  publisherEpoch: 2,
  baseRevision: 128,
  baseChecksum: 'sha256:' + 'a'.repeat(64),
  currentShadowEpoch: null,
  lastAcceptedSourceVersion: null,
  headEventId: null,
  headStatus: null,
  headRevision: null,
  busy: false,
  publisherReadiness: 'DISABLED: app.public-price.publisher.enabled が false（既定）',
  dispatcherPaused: false,
  outboxBacklog: 0,
  canPublish: true,
};

describe('発布を止めている理由', () => {
  it('全部揃っていれば理由は無く、提出できる', () => {
    expect(publishBlockers(ready)).toEqual([]);
    expect(canIssuePreview(ready)).toBe(true);
  });

  it('MAPPING_REVIEW は理由として明示する（何項揃っているかも出す）', () => {
    const s = { ...ready, mappingBlocksRealDraft: true, mappedItemCount: 16, mappingState: 'MAPPING_REVIEW' as const };
    const blockers = publishBlockers(s);
    expect(blockers[0]).toContain('MAPPING_REVIEW');
    expect(blockers[0]).toContain('16/18');
    expect(canIssuePreview(s)).toBe(false);
  });

  it('官网が bootstrap 未了なら、後端が返した理由をそのまま見せる', () => {
    const reason = '官网の publicationReady が false です（bootstrap 依存）。';
    const s = { ...ready, websiteReady: false, websiteBlockedReason: reason };
    expect(publishBlockers(s)).toContain(reason);
  });

  it('理由が無いまま「押せない」状態にしない（websiteReady=false で理由も無い場合）', () => {
    const s = { ...ready, websiteReady: false, websiteBlockedReason: undefined };
    expect(publishBlockers(s)[0]).toBe('官网の状態が確認できません');
  });

  it('未終結の事象があるときは現在の event/status を出し、「読めるが出せない」と言う', () => {
    const s = { ...ready, busy: true, headStatus: 'DELIVERY_PENDING', headRevision: 130 };
    const blockers = publishBlockers(s);
    expect(blockers[0]).toContain('DELIVERY_PENDING');
    expect(blockers[0]).toContain('130');
    expect(blockers[0]).toContain('候補と差異は読めます');
  });

  it('capability が無い場合は「ADMIN だけでは足りない」と言う', () => {
    const blockers = publishBlockers({ ...ready, canPublish: false });
    expect(blockers[0]).toContain('PRICE_PUBLISH');
    expect(blockers[0]).toContain('ADMIN であることだけでは足りません');
  });

  it('複数同時に成り立つときは全部並べる（1 つ直しても出せないことが分かる）', () => {
    const s = { ...ready, mappingBlocksRealDraft: true, busy: true, canPublish: false };
    expect(publishBlockers(s)).toHaveLength(3);
  });

  it('状態を取得できていないときも「発布できる」とは言わない', () => {
    expect(canIssuePreview(null)).toBe(false);
  });
});

describe('外発の状態', () => {
  it('既定は「送っていない」ことをそのまま出す', () => {
    expect(publisherSummary(ready)).toContain('DISABLED');
  });

  it('dispatcher 停止と未投遞件数を隠さない', () => {
    const s = { ...ready, dispatcherPaused: true, outboxBacklog: 3 };
    const summary = publisherSummary(s);
    expect(summary).toContain('dispatcher 停止中');
    expect(summary).toContain('未投遞 3 件');
  });
});

describe('18 項の差異', () => {
  const row = (slug: string, field: string, a: string | null, c: string | null): PublicPriceDiffRow => ({
    publicItemId: `id-${slug}`,
    slug,
    field,
    activeValue: a,
    candidateValue: c,
  });

  it('公開項目ごとにまとめ、**変化していない項目も落とさない**', () => {
    const rows = [
      row('iron-scrap', 'priceLow', '49', '50'),
      row('iron-scrap', 'priceHigh', '49', '50'),
      row('copper-scrap', 'priceLow', '2150', '2150'),
      row('copper-scrap', 'priceHigh', '2150', '2150'),
    ];
    const groups = groupDiff(rows);
    expect(groups).toHaveLength(2);
    expect(groups[0].slug).toBe('iron-scrap');
    expect(groups[0].changed).toBe(true);
    expect(groups[1].changed).toBe(false);
    expect(groups[1].rows).toHaveLength(2);
  });

  it('並び順は受け取った順（公開項目順）を保つ', () => {
    const rows = [
      row('water-heaters', 'priceLow', '400', '400'),
      row('iron-scrap', 'priceLow', '49', '49'),
    ];
    expect(groupDiff(rows).map((g) => g.slug)).toEqual(['water-heaters', 'iron-scrap']);
  });

  it('変化した項目数を数えられる', () => {
    const rows = [
      row('a', 'priceLow', '1', '2'),
      row('b', 'priceLow', '1', '1'),
      row('c', 'priceLow', null, '5'),
    ];
    expect(changedItemCount(rows)).toBe(2);
  });

  it('null は空欄ではなく「未公開」と出す（空欄だと 0 円と読み違える）', () => {
    expect(formatDiffValue(null)).toBe('（未公開）');
    expect(formatDiffValue('49')).toBe('49');
  });
});

describe('preview の残り時間', () => {
  const now = new Date('2026-08-14T10:00:00+09:00');

  it('残り秒を出せる', () => {
    expect(previewSecondsLeft('2026-08-14T10:10:00+09:00', now)).toBe(600);
  });

  it('期限を過ぎたら失効（ちょうど 0 も失効扱い）', () => {
    expect(previewIsExpired('2026-08-14T10:00:00+09:00', now)).toBe(true);
    expect(previewIsExpired('2026-08-14T09:59:59+09:00', now)).toBe(true);
    expect(previewIsExpired('2026-08-14T10:00:01+09:00', now)).toBe(false);
  });
});
