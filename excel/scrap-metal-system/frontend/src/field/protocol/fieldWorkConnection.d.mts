// 手書きの型宣言（主前端の TS 用）。同じ名前の .mjs は field-frontend/src からの写しで一字も変えない
// （FieldProtocolVendorParityTest が守る）。ここに書くのは realFieldPort が実際に使う面だけ。
import type { FieldSnapshot, WorkSummary } from '../../utils/fieldSharedWorkSnapshot';

export type FieldProtocolError = Error & { code?: string; status?: number };

export type FieldWireCatalogItem = {
  readonly productId: string;
  readonly name: string;
  readonly categoryId: string | null;
  readonly category: string | null;
  readonly unitCode: string | null;
  readonly unitState: string;
  readonly defaultWeightDeductionRaw: string | null;
  readonly masterRevision: string;
  readonly defaultDustRateRaw?: string | null;
  readonly nameEn?: string | null;
  readonly nameVi?: string | null;
  readonly nameZh?: string | null;
  readonly namesRevision?: string | null;
};

export type FieldWirePlate = { number: string; region: string | null; class: string | null; kana: string | null };

export type FieldWorkControllerSnapshot = {
  readonly status: 'idle' | 'creating' | 'loading' | 'ready' | 'error' | 'create-unknown';
  readonly plate: string;
  readonly error: string;
  readonly view: FieldSnapshot | null;
  readonly workId: string | null;
  readonly unknownQueries: number;
  readonly readFailed: boolean;
};

export interface FieldWorkController {
  create(): Promise<unknown>;
  queryCreate(): Promise<unknown>;
  refresh(options?: { background?: boolean }): Promise<unknown>;
  openWork(summary: WorkSummary): Promise<unknown>;
  getSnapshot(): FieldWorkControllerSnapshot;
  subscribe(listener: () => void): () => void;
  setPlate(plate: string): void;
  setPlateParts(parts: { region: string; kind: string; kana: string }): void;
  newWork(): void;
}

export type FieldReadingDraft = {
  readonly itemId: string;
  readonly unitCode: string;
  readonly weight: string;
  readonly deductionWeight: string;
  readonly tareWeight?: string;
  readonly dustRate?: string;
};

export type FieldReadingInput = 'weight' | 'deductionWeight' | 'tareWeight' | 'dustRate';

export type FieldReadingSnapshot = {
  readonly status: string;
  readonly draft: FieldReadingDraft;
  readonly error: string;
  readonly lineId: string | null;
  readonly readingId: string | null;
  readonly canRecord: boolean;
  readonly canEdit: boolean;
  readonly correcting: boolean;
  readonly unknownQueries: number;
};

export interface FieldReadingController {
  getSnapshot(): FieldReadingSnapshot;
  subscribe(listener: () => void): () => void;
  setInput(field: FieldReadingInput, value: string): Promise<void>;
  selectProduct(product: FieldWireCatalogItem): Promise<void>;
  completeReading(): Promise<unknown>;
  submitCorrection(): Promise<unknown>;
  cancelCorrection(): Promise<void>;
  queryPending(): Promise<unknown>;
  /** 読み直しで止まった読取（blocked・FIELD_READING_SNAPSHOT_FAILED）を読み直して続きから進める */
  refresh(): Promise<unknown>;
  hasPending(): boolean;
}

export type FieldReadingDraftRow = {
  readonly controller: FieldReadingController;
  readonly state: FieldReadingSnapshot;
  readonly number: number;
  readonly needsReview: boolean;
};

export interface FieldSubmitController {
  getSnapshot(): { readonly status: string; readonly error: string; readonly action: string };
  queryPending(): Promise<unknown>;
  hasPending(): boolean;
}

export interface FieldRemovalController {
  getSnapshot(): { readonly status: string; readonly error: string };
  queryPending(): Promise<unknown>;
  hasPending(): boolean;
}

export interface FieldDiscardController {
  getSnapshot(): { readonly status: string; readonly eligible: boolean; readonly error: string };
  refreshEligibility(summary?: WorkSummary): Promise<unknown>;
  /** 削除できた＝true・結果がまだ分からない＝false */
  discard(): Promise<unknown>;
  /** 結果が分からない削除を、同じ要求の結果を問い合わせて確かめる（送り直さない） */
  queryPending(): Promise<unknown>;
  /** 送った削除の結果をまだ片付けていない（返事が届かない・届いた後の読み直しに失敗した） */
  hasPending(): boolean;
}

export interface FieldListReceiver<T> {
  loadFirst(): Promise<unknown>;
  loadMore(): Promise<unknown>;
  getSnapshot(): { readonly status: string; readonly items: readonly T[]; readonly complete: boolean };
  subscribe(listener: () => void): () => void;
}

export interface FieldWorkListController extends FieldListReceiver<WorkSummary> {
  refresh(): Promise<boolean>;
}

export type FieldCatalogController = FieldListReceiver<FieldWireCatalogItem>;

/** ペアリング済みの作業クライアント（session.getWorkClient() の公開面のうち読むだけのもの） */
export interface FieldWorkClient {
  readSnapshotV2(command: { workId: string; minCursor: { epoch: number; seq: number } | null }): Promise<FieldSnapshot>;
}

export interface FieldPairingSession {
  pair(code: string): Promise<{ status: 'paired' }>;
  restore(): Promise<unknown>;
  leave(): Promise<unknown>;
  invalidate(): void;
  getWorkClient(): FieldWorkClient;
  getSnapshot(): { readonly status: string; readonly error: string; readonly revision: number };
  getShiftMode(): 'TEST' | 'LIVE' | null;
  subscribe(listener: () => void): () => void;
}

export interface FieldWorkConnection {
  getController(): FieldWorkController | null;
  getReadingController(): FieldReadingController | null;
  getRemovalController(): FieldRemovalController | null;
  getSubmitController(): FieldSubmitController | null;
  getDiscardController(summary: WorkSummary): FieldDiscardController | null;
  getWorkListController(): FieldWorkListController | null;
  getCatalogController(): FieldCatalogController | null;
  getReadingDrafts(): readonly FieldReadingDraftRow[];
  canSendToOffice(): boolean;
  sendToOffice(): Promise<unknown>;
  canAmendPlate(): boolean;
  amendPlate(plate: FieldWirePlate): Promise<unknown>;
  isWorkSent(workId: string): boolean;
  isDurable(): boolean;
  restoreReadings(): Promise<unknown>;
  canReplayCreate(): boolean;
  replayCreate(): Promise<unknown>;
  canReplayReading(target: FieldReadingController): boolean;
  replayReading(target: FieldReadingController): Promise<unknown>;
  /** 結果の無い読取を手放す（メモリの端末だけ）。書いている途中・網の返事がまだなら false。only を渡すとその読取だけ */
  releaseUnsettledReadings(only?: FieldReadingController): boolean;
  canCorrect(target: FieldReadingController): boolean;
  adoptReading(lineId: string, readingId: string): Promise<FieldReadingController>;
  beginCorrection(target: FieldReadingController, expectedReading: FieldReadingController | null): Promise<unknown>;
  startReading(product: FieldWireCatalogItem, expectedReading?: FieldReadingController | null): Promise<unknown>;
  startAdditionalReading(product: FieldWireCatalogItem, expectedReading: FieldReadingController | null): Promise<unknown>;
  removeReading(lineId: string, readingId: string): Promise<unknown>;
  setReadActivity(active: boolean): void;
  subscribeReadings(listener: () => void): () => void;
}

export function createFieldWorkConnection(options: {
  session: FieldPairingSession;
  leaseRenewMs?: number;
  /** false: 後端が格の書き込みを借りなしで版だけで判定する（同時編集 #1478）。読取は借りを取らない */
  leaseWrites?: boolean;
  getRecoveryContext?: (client: unknown) => unknown;
  abandonPolicy?: { minUnknownQueries?: number; minAgeMs?: number };
  clock?: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'>;
  now?: () => number;
}): FieldWorkConnection;
