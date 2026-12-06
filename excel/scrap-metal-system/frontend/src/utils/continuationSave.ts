import { counterPrintPageOf } from './counterDetailsSnapshot';
import type {
  ContinuationSlipRef, CreateSlipItemRequest, CreateSlipRequest, Slip, SlipFormItem, SlipItem,
} from '../types';
import type { ContinuationSegment } from './slipContinuation';

/**
 * 続き伝票（BOARD #34）の 2 枚目以降を保存する。<b>1 枚目は呼び出し側（既存の保存経路）が先に済ませている</b>。
 *
 * <ul>
 *   <li>既に在る n 枚目は更新、無ければ {@code continuationOfSlipId}＝1 枚目 で作る</li>
 *   <li>行が減って要らなくなった枚は作廃する（番号は戻さない・大王 09-26「7 行以内なら合回」）。
 *       🔴 <b>印刷済み（SAVED 以外）は動かさない</b> —— 何か 1 枚でも保存する前に止める</li>
 *   <li>明細 id は<b>その 1 枚の物だけ</b>送る。前の 1 枚から移ってきた行の id を送ると、後端は別の伝票の
 *       明細を指されたことになる</li>
 * </ul>
 */

export interface ContinuationSaveDeps {
  create: (req: CreateSlipRequest) => Promise<Slip>;
  update: (id: number, req: CreateSlipRequest) => Promise<Slip>;
  voidSlips: (ids: number[]) => Promise<void>;
  /** 1 枚保存できるたびに呼ぶ（途中で失敗しても、済んだ枚は画面に残る） */
  onSaved: (ref: ContinuationSlipRef, saved: { items: SlipItem[]; submittedItems: SlipFormItem[]; rowIndexes: number[] }) => void;
  /** 旧単の応答を新規・別客へ戻さず、未送信の後続要求も止める。 */
  isCurrent?: () => boolean;
}

export interface ContinuationSaveInput {
  items: SlipFormItem[];
  segments: ContinuationSegment[];
  existing: ContinuationSlipRef[];
  /** 見出し（顧客・車号・区分…）。items は枚ごとに差し替える */
  base: Omit<CreateSlipRequest, 'items'>;
  firstSlipId: number;
  /** 表の 1 行を送信形へ。{@code ownItemIds} に在る id だけ付ける */
  toRequestItem: (it: SlipFormItem, ownItemIds: ReadonlySet<number>) => CreateSlipItemRequest;
  /** n 枚目の新規作成の冪等キー（同じ n への再送で 2 枚目を作らない） */
  requestKey: (seq: number) => string;
}

export class ContinuationPrintedError extends Error {
  constructor(readonly slipNos: number[]) {
    super('印刷済みの続き伝票があるため、行の切り直しはできません');
  }
}

export class ContinuationContextChangedError extends Error {
  constructor() { super('続き伝票の保存中に接客が切り替わりました'); }
}

export async function saveContinuationSlips(input: ContinuationSaveInput, deps: ContinuationSaveDeps)
  : Promise<{ saved: ContinuationSlipRef[]; voided: number[] }> {
  const requireCurrent = () => {
    if (deps.isCurrent && !deps.isCurrent()) throw new ContinuationContextChangedError();
  };
  requireCurrent();
  const count = input.segments.length;
  const extras = input.existing.filter(r => r.seq > count);
  const printedExtras = extras.filter(r => r.status !== 'SAVED');
  if (printedExtras.length > 0) throw new ContinuationPrintedError(printedExtras.map(r => r.slipNo));

  const saved: ContinuationSlipRef[] = [];
  for (const seg of input.segments.slice(1)) {
    requireCurrent();
    const rows = seg.rowIndexes.map(i => input.items[i]);
    const ref = input.existing.find(r => r.seq === seg.seq);
    const own = new Set(ref?.itemIds ?? []);
    const req: CreateSlipRequest = { ...input.base, items: rows.map(it => input.toRequestItem(it, own)) };
    const res = ref
      ? await deps.update(ref.slipId, { ...req, version: ref.version })
      : await deps.create({ ...req, continuationOfSlipId: input.firstSlipId, clientRequestKey: input.requestKey(seg.seq) });
    // 既に保存された実伝票は履歴へ残す。画面・後続要求は元の接客だけに許す。
    requireCurrent();
    const next: ContinuationSlipRef = {
      seq: seg.seq,
      slipId: res.id,
      slipNo: res.slipNo,
      version: res.version,
      status: res.status ?? 'SAVED',
      itemIds: (res.items ?? []).map(it => it.id),
      counterPrintPage: counterPrintPageOf(res),
      totalAmount: res.totalAmount ?? 0,
      taxAmount: res.taxAmount ?? 0,
      deductionAmount: res.deductionAmount ?? 0,
    };
    deps.onSaved(next, { items: res.items ?? [], submittedItems: rows, rowIndexes: seg.rowIndexes });
    requireCurrent();
    saved.push(next);
  }

  const voided = extras.map(r => r.slipId);
  requireCurrent();
  if (voided.length > 0) await deps.voidSlips(voided);
  requireCurrent();
  return { saved, voided };
}
