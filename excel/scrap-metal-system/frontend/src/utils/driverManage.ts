import type { CustomerContact } from '../types';
import { byRecent, driverKey } from './corporateDriverPick';

/**
 * 法人のドライバーの窓（大王 2026-10-31 定稿 A＝V12・D 草稿 Hoomyg7c9FbgttLtQKvYfF）の判断。
 * 画面（`DriverManager`）は並べるだけ。ここに置いた物だけが vitest で守られる。
 *
 * <ul>
 *   <li>「全部」は収起していない人。収起した人は「収起」でだけ見える（伝票・写しは消えていない）</li>
 *   <li>重複は後端が付けた {@code manage.duplicateOf}（証件番号が同じ／氏名が同じで生年月日が食い違わない）。
 *       車号や名字だけでは付けない（裁定 96）</li>
 *   <li>削除できるのは伝票も写しも無い人だけ（後端が 409 で守る。ここは釦を灰にして理由を出すだけ）</li>
 *   <li>合併の欄の「同じ」は後端 {@code CustomerContactService.same} と同じ口径（NFKC・空白を無視）</li>
 * </ul>
 */

export type DriverFilter = 'all' | 'duplicate' | 'missing' | 'hidden';
export type MissingField = 'idDocument' | 'furigana' | 'birthDate' | 'phone';
export type MergeField = 'name' | 'furigana' | 'birthDate' | 'phone';
export const MERGE_FIELDS: readonly MergeField[] = ['name', 'furigana', 'birthDate', 'phone'];

const blank = (v: string | null | undefined) => v == null || v.trim() === '';

export function isHidden(c: CustomerContact): boolean {
  return !!c.manage?.hiddenAt;
}

export function slipCount(c: CustomerContact): number {
  return c.manage?.slipCount ?? 0;
}

/** 写しの枚数。旧い後端（manage なし）は「写しあり」の印から 0/1 を推す */
export function idDocumentCount(c: CustomerContact): number {
  return c.manage?.idDocumentCount ?? (c.hasIdDocument || c.counterEvidence?.hasFrontImage ? 1 : 0);
}

export function isDuplicate(c: CustomerContact): boolean {
  return (c.manage?.duplicateOf?.length ?? 0) > 0;
}

/** 足りない資料（並びの順に出す） */
export function missingFields(c: CustomerContact): MissingField[] {
  const out: MissingField[] = [];
  if (idDocumentCount(c) === 0) out.push('idDocument');
  if (blank(c.furigana)) out.push('furigana');
  if (blank(c.birthDate)) out.push('birthDate');
  if (blank(c.phone)) out.push('phone');
  return out;
}

/** 重複の組（2 人以上）。組の中は最近来た順 */
export function duplicateGroups(rows: CustomerContact[]): CustomerContact[][] {
  const byId = new Map(rows.map(r => [r.id, r]));
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let root = id;
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root)!;
    return root;
  };
  for (const r of rows) parent.set(r.id, parent.get(r.id) ?? r.id);
  for (const r of rows) {
    for (const other of r.manage?.duplicateOf ?? []) {
      if (!byId.has(other)) continue;
      const a = find(r.id); const b = find(other);
      if (a !== b) parent.set(Math.max(a, b), Math.min(a, b));
    }
  }
  const groups = new Map<number, CustomerContact[]>();
  for (const r of rows) {
    if (!isDuplicate(r)) continue;
    const root = find(r.id);
    groups.set(root, [...(groups.get(root) ?? []), r]);
  }
  return [...groups.values()].filter(g => g.length >= 2).map(g => byVisit(g));
}

const visitStamp = (c: CustomerContact) => {
  const d = c.manage?.lastVisitDate;
  const t = d ? Date.parse(d) : NaN;
  return Number.isFinite(t) ? t : -1;
};

/** 最近来場した順（来場が無い人は登録・確認の新しい順で後ろ） */
export function byVisit(rows: CustomerContact[]): CustomerContact[] {
  const recent = byRecent(rows);
  const rank = new Map(recent.map((r, i) => [r.id, i]));
  return [...rows].sort((a, b) => visitStamp(b) - visitStamp(a) || rank.get(a.id)! - rank.get(b.id)!);
}

export interface FilterCounts { all: number; duplicateGroups: number; missing: number; hidden: number }

export function filterCounts(rows: CustomerContact[]): FilterCounts {
  const shown = rows.filter(r => !isHidden(r));
  return {
    all: shown.length,
    duplicateGroups: duplicateGroups(rows).length,
    missing: shown.filter(r => missingFields(r).length > 0).length,
    hidden: rows.length - shown.length,
  };
}

/** 氏名・フリガナ（ひらがな・カタカナを問わず）・電話の数字で探す */
export function matchesDriver(c: CustomerContact, query: string): boolean {
  const q = driverKey(query);
  if (!q) return true;
  const digits = query.replace(/\D/g, '');
  return driverKey(c.name).includes(q) || driverKey(c.furigana).includes(q)
    || (digits.length >= 2 && (c.phone ?? '').replace(/\D/g, '').includes(digits));
}

export interface DriverSection { kind: 'duplicate' | 'other' | 'plain'; items: CustomerContact[] }

/**
 * 左の並び。「全部」は重複の組を上に固めて（組ごとに並べる）、残りを「その他」に。
 * 他の絞り込みは見出しなしの 1 列。
 */
export function driverSections(rows: CustomerContact[], filter: DriverFilter, query: string): DriverSection[] {
  const hit = rows.filter(r => matchesDriver(r, query));
  if (filter === 'hidden') return [{ kind: 'plain', items: byVisit(hit.filter(isHidden)) }];
  if (filter === 'missing') return [{ kind: 'plain', items: byVisit(hit.filter(r => !isHidden(r) && missingFields(r).length > 0)) }];
  const groups = duplicateGroups(rows);
  const grouped = groups.flat().filter(r => hit.includes(r));
  if (filter === 'duplicate') return [{ kind: 'plain', items: grouped }];
  const visibleDup = grouped.filter(r => !isHidden(r));
  const dupIds = new Set(visibleDup.map(r => r.id));
  const others = byVisit(hit.filter(r => !isHidden(r) && !dupIds.has(r.id)));
  const out: DriverSection[] = [];
  if (visibleDup.length) out.push({ kind: 'duplicate', items: visibleDup });
  if (others.length || !out.length) out.push({ kind: visibleDup.length ? 'other' : 'plain', items: others });
  return out;
}

export type DeleteReason = 'slipsAndDocs' | 'slips' | 'docs' | 'history' | null;

/** 削除の釦を押せるか。押せないときの理由（伝票・写しがある人は収起か合併） */
export function deleteState(c: CustomerContact): { enabled: boolean; reason: DeleteReason } {
  if (c.manage?.deletable) return { enabled: true, reason: null };
  if (!c.manage) return { enabled: false, reason: 'history' };
  const slips = slipCount(c) > 0; const docs = idDocumentCount(c) > 0;
  return { enabled: false, reason: slips && docs ? 'slipsAndDocs' : slips ? 'slips' : docs ? 'docs' : 'history' };
}

/** 空白・全角半角の違いだけなら同じ（後端 same() と同じ口径） */
export function sameValue(a: string | null | undefined, b: string | null | undefined): boolean {
  const squash = (v: string | null | undefined) => (v ?? '').normalize('NFKC').replace(/\s+/g, '');
  return squash(a) === squash(b);
}

/** 合併で残す方の既定: 伝票の多い方 → 最近来た方 → 先に登録した方（id の小さい方） */
export function defaultKeeper(a: CustomerContact, b: CustomerContact): CustomerContact {
  return slipCount(a) !== slipCount(b) ? (slipCount(a) > slipCount(b) ? a : b)
    : visitStamp(a) !== visitStamp(b) ? (visitStamp(a) > visitStamp(b) ? a : b)
      : (a.id < b.id ? a : b);
}

export type FieldPlanKind = 'empty' | 'same' | 'keep' | 'fromSource' | 'choose';
export interface FieldPlan { field: MergeField; kind: FieldPlanKind; target: string | null; source: string | null }

/**
 * 欄ごとにどうなるか。後端 {@code choose()} と同じ順で決める:
 * 合併される方が空・同じ → 残す方のまま／残す方が空 → 合併される方から補う／両方あって違う → 選ばせる。
 */
export function mergePlan(target: CustomerContact, source: CustomerContact): FieldPlan[] {
  return MERGE_FIELDS.map(field => {
    const tv = target[field] ?? null; const sv = source[field] ?? null;
    const kind: FieldPlanKind = blank(tv) && blank(sv) ? 'empty'
      : blank(sv) ? 'keep'
        : sameValue(tv, sv) ? 'same'
          : blank(tv) ? 'fromSource' : 'choose';
    return { field, kind, target: tv, source: sv };
  });
}

/** 後端へ渡す picks。選ばせる欄だけ（選んでいない欄は残す方） */
export function mergePicks(plan: FieldPlan[], choices: Partial<Record<MergeField, 'TARGET' | 'SOURCE'>>): Record<string, 'TARGET' | 'SOURCE'> {
  const out: Record<string, 'TARGET' | 'SOURCE'> = {};
  for (const p of plan) if (p.kind === 'choose') out[p.field] = choices[p.field] ?? 'TARGET';
  return out;
}

export interface DriverDraft { name: string; furigana: string; birthDate: string; phone: string; primary: boolean }

export function draftOf(c: CustomerContact | null): DriverDraft {
  return { name: c?.name ?? '', furigana: c?.furigana ?? '', birthDate: c?.birthDate ?? '', phone: c?.phone ?? '', primary: c?.primary ?? false };
}

/** 保存していない欄（前後の空白だけの違いは変更にしない） */
export function dirtyFields(original: DriverDraft, draft: DriverDraft): (keyof DriverDraft)[] {
  return (Object.keys(draft) as (keyof DriverDraft)[]).filter(k => {
    const a = original[k]; const b = draft[k];
    return typeof a === 'string' && typeof b === 'string' ? a.trim() !== b.trim() : a !== b;
  });
}

/**
 * 空にして保存したフリガナ・生年月日（後端へ `clear` で名指しする）。
 * 後端は「送られない項目は今の値を保つ」ので、名指ししないと空にしても元の値が残る（Codex 指摘）。
 * 元から空だった欄は名指ししない。
 */
export function clearedFields(original: DriverDraft, draft: DriverDraft): ('furigana' | 'birthDate')[] {
  return (['furigana', 'birthDate'] as const).filter(k => original[k].trim() !== '' && draft[k].trim() === '');
}

/** 一覧と見出しの日付。今年は MM/DD、それ以外は YYYY/MM/DD */
export function visitLabel(date: string | null | undefined, today = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '');
  if (!m) return '';
  return Number(m[1]) === today.getFullYear() ? `${m[2]}/${m[3]}` : `${m[1]}/${m[2]}/${m[3]}`;
}
