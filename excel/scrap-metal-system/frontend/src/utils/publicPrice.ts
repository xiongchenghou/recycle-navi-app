import type {
  PublicPriceDiffRow,
  PublicPriceStatus,
} from '../api/publicPrices';
import type { TranslateParams, TranslationKey } from '../i18n';

type PublicPriceTranslate = (key: TranslationKey, params?: TranslateParams) => string;

function translated(
  t: PublicPriceTranslate | undefined,
  key: TranslationKey,
  fallback: string,
  params?: TranslateParams,
): string {
  return t ? t(key, params) : fallback;
}

/**
 * 公開価格画面の判断を JSX から出しておくための純関数群。
 *
 * この画面はレンダリングテストが無い（プロジェクト全体でゼロ）。
 * 条件を JSX に埋めると誰も守れなくなるので、
 * 「発布できるか / できない理由は何か / 差異をどう並べるか」はここで決めてテストする。
 */

/** 発布を止めている理由。**複数同時に成り立つ**ので配列で返す */
export function publishBlockers(
  status: PublicPriceStatus | null,
  t?: PublicPriceTranslate,
): string[] {
  if (!status) {
    return [translated(t, 'publicPrice.blocker.noStatus', '状態を取得できていません')];
  }
  const blockers: string[] = [];

  if (status.mappingBlocksRealDraft) {
    blockers.push(
      translated(
        t,
        'publicPrice.blocker.mapping',
        `受控商品 → 公開 18 項の対応が未確認（MAPPING_REVIEW / 現在 ${status.mappedItemCount}/18 項）。` +
          '大王の確認が済むまで、真実の草稿も発布も行いません。',
        { count: status.mappedItemCount },
      ),
    );
  }
  if (!status.websiteReady) {
    blockers.push(
      status.websiteBlockedReason ??
        translated(t, 'publicPrice.blocker.website', '官网の状態が確認できません'),
    );
  }
  if (status.busy) {
    blockers.push(
      translated(
        t,
        'publicPrice.blocker.busy',
        `未終結の公開事象があります（${status.headStatus} / revision ${status.headRevision ?? '-'}）。` +
          '終結するまで新しい提出はできません。候補と差異は読めます。',
        { status: status.headStatus ?? '-', revision: status.headRevision ?? '-' },
      ),
    );
  }
  if (!status.canPublish) {
    blockers.push(
      translated(
        t,
        'publicPrice.blocker.permission',
        'あなたには PRICE_PUBLISH の付与がありません（ADMIN であることだけでは足りません）。',
      ),
    );
  }
  return blockers;
}

export function canIssuePreview(status: PublicPriceStatus | null, t?: PublicPriceTranslate): boolean {
  return publishBlockers(status, t).length === 0;
}

/** 外発の状態を人が読める 1 行にする。**「送っていない」ことを隠さない** */
export function publisherSummary(
  status: PublicPriceStatus | null,
  t?: PublicPriceTranslate,
): string {
  if (!status) return translated(t, 'publicPrice.publisher.unknown', '不明');
  const parts = [status.publisherReadiness];
  if (status.dispatcherPaused) {
    parts.push(translated(t, 'publicPrice.publisher.paused', 'dispatcher 停止中'));
  }
  if (status.outboxBacklog > 0) {
    parts.push(
      translated(
        t,
        'publicPrice.publisher.backlog',
        `未投遞 ${status.outboxBacklog} 件`,
        { count: status.outboxBacklog },
      ),
    );
  }
  return parts.join(' / ');
}

export interface DiffGroup {
  publicItemId: string;
  slug: string;
  rows: PublicPriceDiffRow[];
  changed: boolean;
}

/**
 * 差異を公開項目ごとにまとめる。**変化していない項目も落とさない** ——
 * 契約は「完全 18 項を見せる」ことを要求している（変化分だけの表示は禁止）。
 */
export function groupDiff(rows: PublicPriceDiffRow[]): DiffGroup[] {
  const order: string[] = [];
  const bySlug = new Map<string, DiffGroup>();
  for (const row of rows) {
    let group = bySlug.get(row.slug);
    if (!group) {
      group = { publicItemId: row.publicItemId, slug: row.slug, rows: [], changed: false };
      bySlug.set(row.slug, group);
      order.push(row.slug);
    }
    group.rows.push(row);
    if (row.activeValue !== row.candidateValue) group.changed = true;
  }
  return order.map((slug) => bySlug.get(slug)!);
}

export function changedItemCount(rows: PublicPriceDiffRow[]): number {
  return groupDiff(rows).filter((g) => g.changed).length;
}

/** 表示用。null は「まだ公開されていない」を意味するので空欄ではなく明示する */
export function formatDiffValue(value: string | null, t?: PublicPriceTranslate): string {
  return value === null
    ? translated(t, 'publicPrice.diff.unpublished', '（未公開）')
    : value;
}

/** preview の残り時間（秒）。0 以下なら失効 */
export function previewSecondsLeft(expiresAt: string, now: Date = new Date()): number {
  return Math.floor((new Date(expiresAt).getTime() - now.getTime()) / 1000);
}

export function previewIsExpired(expiresAt: string, now: Date = new Date()): boolean {
  return previewSecondsLeft(expiresAt, now) <= 0;
}
