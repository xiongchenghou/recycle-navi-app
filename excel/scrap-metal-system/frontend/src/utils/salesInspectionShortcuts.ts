/**
 * 売鉄記録の検収の操作を、本人が快捷键で押せるようにする（裁定 234・258〔仮番〕）。
 *
 * <p>開単の仕組み（{@link ../utils/orderShortcuts}）とは別の帳面（`/ui-prefs/salesInspection.shortcuts`）。
 * キーの形・録れないキーの判断は開単と同じ関数を使い回す（2 つ目の判断を作らない）。
 * <b>既定のキーは持たない</b>（裁定 234: 勝手に決めない）。</p>
 */
import { comboFromEvent, rejectionOf } from './orderShortcuts';
import type { TranslationKey } from '../i18n/types';

export const INSPECTION_ACTIONS = [
  'undo', 'check', 'uncheck', 'addLine', 'split', 'applySuggestion', 'toggleColumns', 'confirmSale', 'details', 'nextOpen', 'stats', 'csv',
  'recordPayment', 'shortFee', 'shortKeep', 'toggleBuyers', 'addOriginal', 'openOriginal', 'statementDocument', 'taxAck',
  'search', 'reallocPayment', 'reallocSubmit', 'reallocWrongBuyer',
  // 「買主の引き方」を読めなかった時の「もう一度読む」（裁定 282〔仮番〕・既定のキーは無い＝234）
  'retryTendency',
  // 支払条件を一表で揃える窓（線主 11-20・第 4 便③・既定のキーは無い＝234）
  'buyerTerms',
  // 入金待ちの照合リストを刷る（第 4 便④・既定のキーは無い＝234）
  'reconPrint',
  // Excel 売鉄記録との照合（裁定 307〔仮番〕・既定のキーは無い＝234）: 要確認の窓／開いている仕切で Excel の値にする・手入力を残す
  'excelReview', 'excelUseExcel', 'excelKeepManual',
] as const;
export type InspectionActionId = typeof INSPECTION_ACTIONS[number];
export type InspectionBindings = Record<InspectionActionId, string | null>;

export const INSPECTION_PREF_KEY = 'salesInspection.shortcuts';

export const INSPECTION_LABEL_KEY: Record<InspectionActionId, TranslationKey> = {
  undo: 'salesInspection.action.undo',
  check: 'salesInspection.action.check',
  uncheck: 'salesInspection.action.uncheck',
  addLine: 'salesInspection.action.addLine',
  split: 'salesInspection.action.split',
  applySuggestion: 'salesInspection.action.applySuggestion',
  toggleColumns: 'salesInspection.action.toggleColumns',
  confirmSale: 'salesInspection.action.confirmSale',
  details: 'salesInspection.action.details',
  nextOpen: 'salesInspection.action.nextOpen',
  stats: 'saleLedger.action.stats',
  csv: 'saleLedger.action.csv',
  recordPayment: 'saleLedger.action.recordPayment',
  // 少なく入った差額の 2 釦（裁定 261③）。既定のキーは無い（234）
  shortFee: 'saleLedger.action.shortFee',
  shortKeep: 'saleLedger.action.shortKeep',
  toggleBuyers: 'saleLedger.action.toggleBuyers',
  addOriginal: 'saleLedger.action.addOriginal',
  openOriginal: 'saleLedger.action.openOriginal',
  statementDocument: 'saleLedger.action.statementDocument',
  taxAck: 'saleLedger.action.taxAck',
  search: 'saleLedger.action.search',
  // 配分を直す（線主 11-16）。既定のキーは無い（234）
  reallocPayment: 'saleLedger.action.reallocPayment',
  reallocSubmit: 'saleLedger.action.reallocSubmit',
  reallocWrongBuyer: 'saleLedger.action.reallocWrongBuyer',
  retryTendency: 'salesInspection.action.retryTendency',
  buyerTerms: 'saleLedger.action.buyerTerms',
  reconPrint: 'saleLedger.action.reconPrint',
  excelReview: 'saleExcel.action.review',
  excelUseExcel: 'saleExcel.action.useExcel',
  excelKeepManual: 'saleExcel.action.keepManual',
};

export const emptyInspectionBindings = (): InspectionBindings =>
  Object.fromEntries(INSPECTION_ACTIONS.map(id => [id, null])) as InspectionBindings;

/** 保存値を読む。録れないキー・重複・形の崩れは未設定 */
export function parseInspectionBindings(value: unknown): InspectionBindings {
  const out = emptyInspectionBindings();
  const raw = value && typeof value === 'object' ? (value as { bindings?: unknown }).bindings : null;
  if (!raw || typeof raw !== 'object') return out;
  const seen = new Set<string>();
  for (const id of INSPECTION_ACTIONS) {
    const combo = (raw as Record<string, unknown>)[id];
    if (typeof combo === 'string' && rejectionOf(combo) == null && !seen.has(combo)) {
      out[id] = combo;
      seen.add(combo);
    }
  }
  return out;
}

/** 保存する形。未設定は false（後端 Jackson の non_null が null の鍵を落とすため・開単と同じ） */
export function serializeInspectionBindings(b: InspectionBindings): { version: 1; bindings: Record<InspectionActionId, string | false> } {
  const out = {} as Record<InspectionActionId, string | false>;
  for (const id of INSPECTION_ACTIONS) out[id] = b[id] ?? false;
  return { version: 1, bindings: out };
}

/** 録る。同じキーを持つ別の操作は未設定になる（キーはこちらへ移る） */
export function assignInspectionCombo(b: InspectionBindings, id: InspectionActionId, combo: string | null): InspectionBindings {
  const next = { ...b };
  if (combo) for (const other of INSPECTION_ACTIONS) if (other !== id && next[other] === combo) next[other] = null;
  next[id] = combo;
  return next;
}

export function inspectionActionFor(b: InspectionBindings, e: Parameters<typeof comboFromEvent>[0]): InspectionActionId | null {
  const combo = comboFromEvent(e);
  if (!combo) return null;
  return INSPECTION_ACTIONS.find(id => b[id] === combo) ?? null;
}
