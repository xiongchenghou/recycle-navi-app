import client from './client';

export interface PublicPriceStatus {
  mappingState: 'MAPPING_REVIEW' | 'CONFIRMED';
  mappingVersion: string | null;
  mappedItemCount: number;
  mappingBlocksRealDraft: boolean;
  controlledPriceVersion: number;
  websiteReady: boolean;
  websiteBlockedReason?: string;
  publisherEpoch?: number;
  baseRevision?: number | null;
  baseChecksum?: string | null;
  currentShadowEpoch?: string | null;
  lastAcceptedSourceVersion?: number | null;
  headEventId: string | null;
  headStatus: string | null;
  headRevision: number | null;
  busy: boolean;
  publisherReadiness: string;
  dispatcherPaused: boolean;
  outboxBacklog: number;
  canPublish: boolean;
}

export interface PublicPriceItem {
  publicItemId: string;
  slug: string;
  displayMode: 'highest' | 'reference' | 'range' | 'quote';
  priceLow: number | null;
  priceHigh: number | null;
  unit: string;
  effectiveDate: string;
  validUntil: string;
}

export interface PublicPriceCandidate {
  candidateId: string;
  kind: 'DRAFT' | 'SHADOW' | 'ROLLBACK';
  sourceVersion: number;
  mappingVersion: string;
  candidateVersion: number;
  checksum: string;
  origin: string;
  rollbackOfRevision: number | null;
  generatedAt: string;
  items: PublicPriceItem[];
}

export interface PublicPriceDiffRow {
  publicItemId: string;
  slug: string;
  field: string;
  activeValue: string | null;
  candidateValue: string | null;
}

export interface PublicationPreview {
  previewId: string;
  candidateId: string;
  candidateChecksum: string;
  mappingVersion: string;
  publisherEpoch: number;
  baseRevision: number | null;
  baseChecksum: string | null;
  diffHash: string;
  actorLoginCode: string;
  issuedAt: string;
  expiresAt: string;
  status: string;
}

export interface PublicationResult {
  publicationId: string;
  eventId: string;
  revision: number;
  checksum: string;
  rawBodySha256: string;
  rawBodyBytes: number;
  status: string;
  effectiveAt: string;
}

export interface RollbackTarget {
  revision: number;
  checksum: string;
  effectiveAt: string;
  reason: string;
  actorLoginCode: string;
}

export interface RevisionGap {
  revision: number;
  status: string;
  commandId: string;
  abandonReason: string | null;
  reservedAt: string;
  actorLoginCode: string;
}

export const publicPriceApi = {
  getStatus: () => client.get<PublicPriceStatus>('/public-prices/status'),
  createDraft: () => client.post<PublicPriceCandidate>('/public-prices/drafts'),
  getDiff: (candidateId: string) =>
    client.get<PublicPriceDiffRow[]>(`/public-prices/candidates/${candidateId}/diff`),
  issuePreview: (candidateId: string) =>
    client.post<PublicationPreview>(`/public-prices/candidates/${candidateId}/previews`),
  /**
   * 確認。**送るのは 3 つだけ** — 価格本文も candidate も base も送らない。
   * `commandId` は再送で 2 本目の発布を作らないためのキーなので、
   * **画面が一度作ったら再試行でも同じ値を使い回す**こと。
   */
  confirm: (previewId: string, reason: string, commandId: string) =>
    client.post<PublicationResult>('/public-prices/publications', { previewId, reason, commandId }),
  getRollbackTargets: () => client.get<RollbackTarget[]>('/public-prices/rollback-targets'),
  createRollbackCandidate: (targetRevision: number) =>
    client.post<PublicPriceCandidate>('/public-prices/rollback-candidates', { targetRevision }),
  getRevisionGaps: () => client.get<RevisionGap[]>('/public-prices/revision-gaps'),
};
