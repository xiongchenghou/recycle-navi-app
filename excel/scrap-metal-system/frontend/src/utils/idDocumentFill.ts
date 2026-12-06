// ========== 証件補全老档（E）純関数 ==========
// 画面（IdDocumentFillPanel）の判断はここに集める。サーバーが同意・マイナンバー・楽観ロックを最終判定する。

import type { FillField, FillFieldView, FillRequest } from '../api/idDocumentFill';

export interface FillUiState {
  /** 「空欄をまとめて補う」を押した（空欄の全項目を採る） */
  blankAll: boolean;
  /** 内容が違う項目のうち、「証件の内容にする」を入れたもの */
  ticks: Partial<Record<FillField, boolean>>;
  /** 採ると決めた項目の「保存する値」を直したもの（直していなければ無し） */
  edits: Partial<Record<FillField, string>>;
  /** 客の同意をいただいた */
  consent: boolean;
}

export const initialFillState = (): FillUiState => ({ blankAll: false, ticks: {}, edits: {}, consent: false });

export function partitionFill(views: FillFieldView[]) {
  return {
    blanks: views.filter((v) => v.state === 'BLANK_FILL'),
    diffs: views.filter((v) => v.state === 'DIFF'),
    sameCount: views.filter((v) => v.state === 'SAME').length,
    blocked: views.filter((v) => v.state === 'BLOCKED_MY_NUMBER'),
  };
}

/** このパネルに出す中身が 1 つも無い（全部同じ／証件に読取りが無い）→ パネルを出さない */
export function hasNothingToFill(views: FillFieldView[]): boolean {
  const p = partitionFill(views);
  return p.blanks.length === 0 && p.diffs.length === 0;
}

export function toggleBlankAll(s: FillUiState): FillUiState {
  return { ...s, blankAll: !s.blankAll };
}

/** 内容が違う項目の「証件の内容にする」。外すと直した値も捨てる */
export function toggleTick(s: FillUiState, field: FillField): FillUiState {
  const on = !s.ticks[field];
  const edits = { ...s.edits };
  if (!on) delete edits[field];
  return { ...s, ticks: { ...s.ticks, [field]: on }, edits };
}

export function setEdit(s: FillUiState, field: FillField, value: string): FillUiState {
  return { ...s, edits: { ...s.edits, [field]: value } };
}

export function toggleConsent(s: FillUiState): FillUiState {
  return { ...s, consent: !s.consent };
}

/** 保存で書く項目（空欄は blankAll のとき、違う項目は勾選したものだけ） */
export function takenFields(views: FillFieldView[], s: FillUiState): FillField[] {
  return views
    .filter((v) => (v.state === 'BLANK_FILL' && s.blankAll) || (v.state === 'DIFF' && !!s.ticks[v.field]))
    .map((v) => v.field);
}

/** 保存の値の検証。空・長すぎ・生年月日の形が違うものはここで止める（サーバーも同じ検証をする） */
export function editError(field: FillField, value: string): 'empty' | 'tooLong' | 'badDate' | 'badDocNo' | null {
  const v = value.trim();
  if (v === '') return 'empty';
  if (field === 'name' && v.length > 100) return 'tooLong';
  if (field === 'address' && v.length > 200) return 'tooLong';
  if (field === 'idDocumentNo' && (v.length > 40 || !/^[0-9A-Za-z-]+$/.test(v))) return v.length > 40 ? 'tooLong' : 'badDocNo';
  if (field === 'birthDate' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'badDate';
  return null;
}

export function hasEditErrors(views: FillFieldView[], s: FillUiState): boolean {
  return takenFields(views, s).some((f) => f in s.edits && editError(f, s.edits[f] ?? '') !== null);
}

/** 同意があり、書く項目が 1 つ以上あり、直した値に誤りが無いときだけ保存できる */
export function canSaveFill(views: FillFieldView[], s: FillUiState): boolean {
  return s.consent && takenFields(views, s).length > 0 && !hasEditErrors(views, s);
}

export function isFillDirty(s: FillUiState): boolean {
  return s.blankAll || Object.values(s.ticks).some(Boolean) || Object.keys(s.edits).length > 0;
}

/** 送る値。直していない項目は null（値は後端が証件セットから読む＝証件に無い値を書く口にしない） */
export function buildFillRequest(views: FillFieldView[], s: FillUiState): FillRequest {
  const taken = new Set(takenFields(views, s));
  const cur = (f: FillField) => views.find((v) => v.field === f)?.current ?? null;
  const take = (f: FillField) => ({ take: taken.has(f), value: taken.has(f) && f in s.edits ? (s.edits[f] ?? '').trim() : null });
  return {
    expectedName: cur('name'),
    expectedAddress: cur('address'),
    expectedBirthDate: cur('birthDate'),
    expectedDocNo: cur('idDocumentNo'),
    name: take('name'),
    address: take('address'),
    birthDate: take('birthDate'),
    docNo: take('idDocumentNo'),
    customerConsent: s.consent,
  };
}
