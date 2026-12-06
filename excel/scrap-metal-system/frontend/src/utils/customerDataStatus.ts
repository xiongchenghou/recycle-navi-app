/**
 * 顧客管理「資料の状態」4 項（証件画像・氏名・住所・電話）の画面側（大王 2026-10-22 客户页大改）。
 *
 * <p>🔴 <b>有／欠の判定はここでしない。</b>判定は後端 {@code CustomerDataStatusSql} の 1 か所で、
 * 一覧の各行には後端がその式で詰めた {@code dataStatus} が載ってくる。画面は表示と、
 * 絞り込みの値を API の引数へ並べ替えるだけ（判断を JSX に埋めない）。</p>
 */

import type { CustomerDataStatus, DataStatusCounts } from '../types';

export type { CustomerDataStatus, DataStatusCounts };

export type DataStatusField = 'idImage' | 'name' | 'address' | 'phone';
/** 画像・住所・電話は HAS / MISSING、氏名は口径 A の FULL / SURNAME_ONLY / UNSURE（大王 2026-10-22） */
export type DataStatusChoice = 'HAS' | 'MISSING' | 'FULL' | 'SURNAME_ONLY' | 'UNSURE';
/** 未指定の項目は絞らない。叠加は AND（後端と同じ） */
export type DataStatusFilter = Partial<Record<DataStatusField, DataStatusChoice>>;

/** 画面の並び（草稿 方案 1: 画像・氏名・住所・電話） */
export const DATA_STATUS_FIELDS: readonly DataStatusField[] = ['idImage', 'name', 'address', 'phone'];

/** 1 つの選択肢。countKey は後端の人数マップのキー兼 i18n のキー（dataStatus.choice.{field}.{countKey}） */
export interface DataStatusOption {
  value: DataStatusChoice;
  countKey: string;
}

const HAS_OR_MISSING: readonly DataStatusOption[] = [
  { value: 'HAS', countKey: 'has' },
  { value: 'MISSING', countKey: 'missing' },
];

/** 各項の選択肢（後端 CustomerDataStatusSql.Field の choices と同じ並び・同じキー） */
export const DATA_STATUS_OPTIONS: Readonly<Record<DataStatusField, readonly DataStatusOption[]>> = {
  idImage: HAS_OR_MISSING,
  name: [
    { value: 'FULL', countKey: 'full' },
    { value: 'SURNAME_ONLY', countKey: 'surnameOnly' },
    { value: 'UNSURE', countKey: 'unsure' },
  ],
  address: HAS_OR_MISSING,
  phone: HAS_OR_MISSING,
};

export interface DataStatusParams {
  statusIdImage?: DataStatusChoice;
  statusName?: DataStatusChoice;
  statusAddress?: DataStatusChoice;
  statusPhone?: DataStatusChoice;
}

const PARAM: Record<DataStatusField, keyof DataStatusParams> = {
  idImage: 'statusIdImage',
  name: 'statusName',
  address: 'statusAddress',
  phone: 'statusPhone',
};

/** 絞り込みを API の引数へ。未指定の項目は送らない */
export function dataStatusParams(filter: DataStatusFilter): DataStatusParams {
  const params: DataStatusParams = {};
  for (const f of DATA_STATUS_FIELDS) {
    const v = filter[f];
    if (v) params[PARAM[f]] = v;
  }
  return params;
}

export function hasDataStatusFilter(filter: DataStatusFilter): boolean {
  return DATA_STATUS_FIELDS.some((f) => !!filter[f]);
}

/** 同じ選択肢をもう一度押したら外す（「全部」へ戻る） */
export function toggleDataStatus(filter: DataStatusFilter, field: DataStatusField,
  choice: DataStatusChoice | null): DataStatusFilter {
  const next = { ...filter };
  if (choice === null || next[field] === choice) delete next[field];
  else next[field] = choice;
  return next;
}

/** unsure＝氏名が全名か姓だけか機械で決められない（空白なし・3 文字以上） */
export type MarkTone = 'ok' | 'missing' | 'unsure' | 'corporate';

/** 行の印 1 つ。tone は点の色と形（欠＝赤・不確定＝中抜き）。色だけに頼らず、欠の字は赤の太字・説明は hover と読み上げ */
export interface DataStatusMark {
  field: DataStatusField;
  tone: MarkTone;
  /** 証件画像の枚数（idImage のときだけ） */
  count?: number;
}

const NAME_TONE: Record<NonNullable<CustomerDataStatus['name']>, MarkTone> = {
  FULL: 'ok',
  SURNAME_ONLY: 'missing',
  UNSURE: 'unsure',
  CORPORATE: 'corporate',
};

/** 後端の判定を行の印 4 つへ。後端が載せていない（古い経路）なら null＝何も出さない */
export function dataStatusMarks(status?: CustomerDataStatus | null): DataStatusMark[] | null {
  if (!status) return null;
  const images = status.idImageCount ?? 0;
  return [
    { field: 'idImage', tone: images > 0 ? 'ok' : 'missing', count: images },
    { field: 'name', tone: NAME_TONE[status.name ?? 'UNSURE'] },
    { field: 'address', tone: status.address ? 'ok' : 'missing' },
    { field: 'phone', tone: status.phone ? 'ok' : 'missing' },
  ];
}

/** 印の状態の文（hover の説明と読み上げに使う）。i18n のキーと差し込む値だけを返す —— JSX に判断を置かない */
export interface DataStatusStateText {
  key: 'dataStatus.tip.idImage.has' | 'dataStatus.tip.has' | 'dataStatus.tip.missing'
    | 'dataStatus.choice.name.full' | 'dataStatus.choice.name.surnameOnly' | 'dataStatus.choice.name.unsure'
    | 'dataStatus.mark.corporate';
  params?: { count: number };
}

export function dataStatusStateText(mark: DataStatusMark): DataStatusStateText {
  if (mark.tone === 'corporate') return { key: 'dataStatus.mark.corporate' };
  if (mark.field === 'name') {
    if (mark.tone === 'ok') return { key: 'dataStatus.choice.name.full' };
    if (mark.tone === 'unsure') return { key: 'dataStatus.choice.name.unsure' };
    return { key: 'dataStatus.choice.name.surnameOnly' };
  }
  if (mark.tone === 'missing') return { key: 'dataStatus.tip.missing' };
  if (mark.field === 'idImage') return { key: 'dataStatus.tip.idImage.has', params: { count: mark.count ?? 0 } };
  return { key: 'dataStatus.tip.has' };
}
