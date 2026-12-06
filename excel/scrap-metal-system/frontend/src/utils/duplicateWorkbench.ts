// ========== 重複客户工作台 純関数 ==========
// 画面（DuplicateWorkbench）の判断はすべてここに集める（JSX に条件を埋めない）。
// 後端の契約は api/duplicateCustomers.ts。サーバーが数え直して groupKey を再照合するので、ここは「見せ方と勾選の整理」だけ。

import type { TranslationKey } from '../i18n/types';
import type {
  DuplicateApproval,
  DuplicateGroup,
  DuplicateGroupResult,
  DuplicateKind,
  DuplicateMember,
  DuplicateOutcome,
} from '../api/duplicateCustomers';

/** 後端 `MAX_GROUPS_PER_BATCH` と同じ（超えると後端が 400） */
export const MAX_GROUPS_PER_BATCH = 50;
/** 「確度の高い組から 10 組だけ選ぶ（試し）」の数 */
export const TRIAL_GROUPS = 10;

/** 組ごとの選択: 残す档案と、勾選した項目（項目名 → 値の出どころの客番号） */
export interface GroupSelection {
  targetId: number;
  picks: Record<string, number>;
}
export type SelectionMap = Record<string, GroupSelection>;

/** 一覧の勾選枠を押せるのは「確度：高」だけ。「要確認」は中身を開いて「この組を選ぶ」から（誤って一括に混ぜない） */
export function canSelectFromList(g: DuplicateGroup): boolean {
  return g.confidence === 'HIGH';
}

export function defaultSelection(g: DuplicateGroup): GroupSelection {
  return { targetId: g.defaultTargetId, picks: {} };
}

/** 組を選ぶ/外す。選ぶとき上限（50）を超えるなら選ばない（false を返す） */
export function toggleGroup(
  selection: SelectionMap,
  g: DuplicateGroup,
): { selection: SelectionMap; ok: boolean } {
  if (selection[g.groupKey]) {
    const next = { ...selection };
    delete next[g.groupKey];
    return { selection: next, ok: true };
  }
  if (Object.keys(selection).length >= MAX_GROUPS_PER_BATCH) return { selection, ok: false };
  return { selection: { ...selection, [g.groupKey]: defaultSelection(g) }, ok: true };
}

/** 確度の高い組を（上限まで）選ぶ。limit を渡すと先頭からその数だけ。capped＝上限で打ち切った */
export function selectHighConfidence(
  groups: DuplicateGroup[],
  current: SelectionMap,
  limit: number = MAX_GROUPS_PER_BATCH,
): { selection: SelectionMap; capped: boolean } {
  const cap = Math.min(limit, MAX_GROUPS_PER_BATCH);
  const next: SelectionMap = { ...current };
  let capped = false;
  for (const g of groups) {
    if (!canSelectFromList(g) || next[g.groupKey]) continue;
    if (Object.keys(next).length >= cap) { capped = true; break; }
    next[g.groupKey] = defaultSelection(g);
  }
  return { selection: next, capped };
}

/** 残す档案を換える。この組で勾選済みの「使う」は意味が変わるので全部消す */
export function changeTarget(selection: SelectionMap, g: DuplicateGroup, targetId: number): SelectionMap {
  if (!g.members.some((m) => m.id === targetId)) return selection;
  return { ...selection, [g.groupKey]: { targetId, picks: {} } };
}

/** 項目の「こちらを使う」。同じ項目は 1 つだけ選べる（同じ統合元をもう一度押すと外れる）。組が未選択なら選ばない */
export function togglePick(selection: SelectionMap, g: DuplicateGroup, field: string, sourceId: number): SelectionMap {
  const cur = selection[g.groupKey];
  if (!cur || sourceId === cur.targetId) return selection;
  const picks = { ...cur.picks };
  if (picks[field] === sourceId) delete picks[field];
  else picks[field] = sourceId;
  return { ...selection, [g.groupKey]: { ...cur, picks } };
}

/** 組の一覧が数え直されたとき、もう無い/成員が変わった組の選択を捨てる（古い groupKey を送らない） */
export function pruneSelection(selection: SelectionMap, groups: DuplicateGroup[]): SelectionMap {
  const keys = new Set(groups.map((g) => g.groupKey));
  const next: SelectionMap = {};
  for (const [k, v] of Object.entries(selection)) if (keys.has(k)) next[k] = v;
  return next;
}

export function buildApprovals(groups: DuplicateGroup[], selection: SelectionMap): DuplicateApproval[] {
  const out: DuplicateApproval[] = [];
  for (const g of groups) {
    const s = selection[g.groupKey];
    if (s) out.push({ groupKey: g.groupKey, targetId: s.targetId, picks: { ...s.picks } });
  }
  return out;
}

// ───────────────────────── 比較表 ─────────────────────────

/** 勾選できる項目（後端 PICKABLE_FIELDS のうち画面に出すもの）。G1 では name / nameKana / plateDetail は後端が決めるので勾選させない */
export type PickField = 'name' | 'nameKana' | 'phone' | 'address' | 'birthDate' | 'invoiceRegistration' | 'plateDetail';
const PICK_ORDER: PickField[] = ['name', 'nameKana', 'plateDetail', 'phone', 'address', 'birthDate', 'invoiceRegistration'];
const G1_FIXED: PickField[] = ['name', 'nameKana', 'plateDetail'];

function norm(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
}

export function plateDetailOf(m: DuplicateMember): string | null {
  return norm([m.plateRegion, m.plateClass, m.plateKana].map((x) => norm(x) ?? '').join(' ').replace(/\s+/g, ' '));
}

export function fieldValue(m: DuplicateMember, field: PickField): string | null {
  switch (field) {
    case 'name': return norm(m.name);
    case 'nameKana': return norm(m.nameKana);
    case 'phone': return norm(m.phone);
    case 'address': return norm(m.address);
    case 'birthDate': return norm(m.birthDate);
    case 'invoiceRegistration': return norm(m.invoiceRegistration);
    case 'plateDetail': return plateDetailOf(m);
  }
}

export type CompareRowKind =
  /** 全員同じ値（空を含む） */
  | 'same'
  /** 残す側が空で統合元に値がある → 自動で補う */
  | 'fill'
  /** 両方に値があって違う → 既定は残す側、統合元の値を勾選で使える */
  | 'conflict'
  /** G1 の固定（フルネーム・詳細のある車牌）。勾選させない */
  | 'fixed';

export interface CompareRow {
  field: PickField;
  kind: CompareRowKind;
  /** 成員 id → 値 */
  values: Record<number, string | null>;
  /** 「使う」を押せる統合元（conflict）／既定で補われる統合元（fill で値が複数あるとき先頭＝最小番号。後端と同じ） */
  pickable: number[];
  /** fill で複数の値があるとき、何も勾選しなければ使われる統合元 */
  defaultSourceId: number | null;
}

export function compareRows(g: DuplicateGroup, targetId: number): CompareRow[] {
  const target = g.members.find((m) => m.id === targetId);
  if (!target) return [];
  const sources = g.members.filter((m) => m.id !== targetId).sort((a, b) => a.id - b.id);
  const rows: CompareRow[] = [];
  for (const field of PICK_ORDER) {
    const values: Record<number, string | null> = {};
    for (const m of g.members) values[m.id] = fieldValue(m, field);
    const tv = values[target.id];
    const distinct = new Set(g.members.map((m) => values[m.id]).filter((v): v is string => v !== null));
    if (g.kind === 'PLATE_SURNAME' && G1_FIXED.includes(field)) {
      const uniform = distinct.size === 0 || (distinct.size === 1 && g.members.every((m) => values[m.id] !== null));
      rows.push({ field, kind: uniform ? 'same' : 'fixed', values, pickable: [], defaultSourceId: null });
      continue;
    }
    if (distinct.size === 0 || (distinct.size === 1 && sources.every((s) => values[s.id] === tv))) {
      rows.push({ field, kind: 'same', values, pickable: [], defaultSourceId: null });
      continue;
    }
    if (tv === null) {
      const filled = sources.filter((s) => values[s.id] !== null);
      const multi = new Set(filled.map((s) => values[s.id])).size > 1;
      rows.push({ field, kind: multi ? 'conflict' : 'fill', values, pickable: multi ? filled.map((s) => s.id) : [], defaultSourceId: filled[0]?.id ?? null });
      continue;
    }
    const differing = sources.filter((s) => values[s.id] !== null && values[s.id] !== tv);
    rows.push({ field, kind: differing.length > 0 ? 'conflict' : 'same', values, pickable: differing.map((s) => s.id), defaultSourceId: null });
  }
  return rows;
}

/** 統合しても統合元に残る証件の写しの数（後端の `documentsStayingBehind`。残す档案を換えても同じ） */
export function documentsStaying(g: DuplicateGroup): number {
  return g.documentsStayingBehind;
}

// ───────────────────────── 確認框の内訳 ─────────────────────────

export interface SelectionSummary {
  groups: number;
  byKind: Record<DuplicateKind, number>;
  manualGroups: number;
  slipsToMove: number;
  documentsStaying: number;
  documentGroupsStaying: number;
  fillCount: number;
  pickCount: number;
}

export function summarizeSelection(groups: DuplicateGroup[], selection: SelectionMap): SelectionSummary {
  const s: SelectionSummary = {
    groups: 0,
    byKind: { PLATE_SURNAME: 0, SAME_DOCUMENT: 0, SAME_INVOICE: 0, SAME_NAME_PLATE: 0 },
    manualGroups: 0,
    slipsToMove: 0,
    documentsStaying: 0,
    documentGroupsStaying: 0,
    fillCount: 0,
    pickCount: 0,
  };
  for (const g of groups) {
    const sel = selection[g.groupKey];
    if (!sel) continue;
    s.groups += 1;
    s.byKind[g.kind] += 1;
    if (g.confidence === 'MANUAL') s.manualGroups += 1;
    s.slipsToMove += g.members.filter((m) => m.id !== sel.targetId).reduce((a, m) => a + m.liveSlips, 0);
    if (g.documentsStayingBehind > 0) { s.documentsStaying += g.documentsStayingBehind; s.documentGroupsStaying += 1; }
    s.fillCount += compareRows(g, sel.targetId).filter((r) => r.kind === 'fill' && !(r.field in sel.picks)).length;
    s.pickCount += Object.keys(sel.picks).length;
  }
  return s;
}

// ───────────────────────── 結果 ─────────────────────────

export function countOutcomes(results: DuplicateGroupResult[]): Record<DuplicateOutcome, number> {
  const c: Record<DuplicateOutcome, number> = { MERGED: 0, NEEDS_REVIEW: 0, SKIPPED: 0, FAILED: 0 };
  for (const r of results) c[r.outcome] += 1;
  return c;
}

const OUTCOME_ORDER: Record<DuplicateOutcome, number> = { NEEDS_REVIEW: 0, FAILED: 1, SKIPPED: 2, MERGED: 3 };

/** 要確認・失敗・見送りを必ず上に（折りたたまれた「ほか成功」に埋もれさせない） */
export function sortResults(results: DuplicateGroupResult[]): DuplicateGroupResult[] {
  return [...results].sort((a, b) => OUTCOME_ORDER[a.outcome] - OUTCOME_ORDER[b.outcome]);
}

/** 「もう一度確認する」を出す結果（見送り・失敗。成功と要確認では出さない — 直接の再実行は無い） */
export function canRecheck(outcome: DuplicateOutcome): boolean {
  return outcome === 'SKIPPED' || outcome === 'FAILED';
}

/** 統合は 1 組も始まらなかった（控えの行数不符など）か。後端は例外（HTTP 500）で返す */
export function isBatchNotStarted(message: string | undefined): boolean {
  return !!message && message.includes('控え表の行数');
}

// ───────────────────────── 理由の表示（画面が訳す。後端の文は使わない） ─────────────────────────

export interface ReasonPart { key: TranslationKey; params?: Record<string, string | number> }

const compactName = (n: string) => n.replace(/[\s\u3000]+/g, '');

/** 組の「なぜ重複か」を画面の言語で組み立てる材料（後端の reason は日本語固定・語も揃っていないので表示に使わない） */
export function groupReasonParts(g: DuplicateGroup): ReasonPart[] {
  const parts: ReasonPart[] = [];
  const manual = g.confidence === 'MANUAL';
  if (g.kind === 'PLATE_SURNAME') {
    parts.push({ key: 'dupWb.reason.g1', params: { plate: g.members[0]?.plateNo ?? '' } });
  } else if (g.kind === 'SAME_DOCUMENT') {
    parts.push({ key: manual ? 'dupWb.reason.g2.manual' : 'dupWb.reason.g2.high' });
  } else if (g.kind === 'SAME_NAME_PLATE') {
    parts.push({ key: manual ? 'dupWb.reason.g4.prefix' : 'dupWb.reason.g4.high', params: { plate: g.members[0]?.plateNo ?? '' } });
  } else {
    parts.push({ key: 'dupWb.reason.g3' });
  }
  if (manual) {
    const flags: ReasonPart[] = [];
    const corp = g.members.filter((m) => m.customerKind === 'CORPORATE').length;
    if (corp > 0 && corp < g.members.length) flags.push({ key: 'dupWb.reason.mixedKind' });
    const births = new Set(g.members.map((m) => m.birthDate).filter((b): b is string => !!b));
    if (births.size > 1) flags.push({ key: 'dupWb.reason.birthDiffers' });
    if (g.members.length > 6) flags.push({ key: 'dupWb.reason.many', params: { n: g.members.length } });
    if (g.kind === 'SAME_INVOICE' && new Set(g.members.map((m) => compactName(m.name))).size > 1) flags.push({ key: 'dupWb.reason.namesDiffer' });
    if (flags.length > 0) parts.push(...flags);
    else if (g.kind !== 'SAME_NAME_PLATE') parts.push({ key: 'dupWb.reason.manualGeneric' as TranslationKey });
  }
  return parts;
}

/** 読み取り専用の組（自動では統合しない）の理由。後端 `SamePlateSurnameMergeService` の文を種類に分けて訳す */
export function readOnlyReasonKey(reason: string): TranslationKey {
  if (reason.includes('別々の全名')) return 'dupWb.ro.family';
  if (reason.includes('同じ全名')) return 'dupWb.ro.sameFull';
  if (reason.includes('日本語を含まない')) return 'dupWb.ro.nonJapanese';
  if (reason.includes('矛盾')) return 'dupWb.ro.birthDiffers';
  return 'dupWb.ro.other';
}

/** 回読との比較用: この組を統合したあとに残る客の名前（予定）。勾選した名前＞G1 のフルネーム＞残す側の名前 */
export function expectedName(g: DuplicateGroup, sel: GroupSelection | undefined): string {
  const targetId = sel?.targetId ?? g.defaultTargetId;
  const target = g.members.find((m) => m.id === targetId);
  const picked = sel?.picks.name !== undefined ? g.members.find((m) => m.id === sel.picks.name) : undefined;
  if (picked) return picked.name;
  if (g.kind === 'SAME_NAME_PLATE' && g.unifiedName) return g.unifiedName;
  if (g.kind === 'PLATE_SURNAME') {
    const full = g.members.filter((m) => /[\s\u3000]/.test(m.name.trim())).sort((a, b) => b.name.length - a.name.length)[0];
    if (full) return full.name;
  }
  return target?.name ?? '';
}
