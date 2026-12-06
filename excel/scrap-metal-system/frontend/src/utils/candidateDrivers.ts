import type { CustomerContact } from '../types';
import { byRecent, driverKey, driverScanned, onRoster } from './corporateDriverPick';
import { missingFields } from './driverManage';

/**
 * 開単の車号候補・法人行の「司機の帯」の判断（裁定 175〔仮番〕・D 草稿 8e2Ck84CM73aEasSFS2f4L）。
 * `CandidateDriverStrip` は並べるだけにし、並び順・何人出すか・状態の札はここで決める。
 */

/** この人数以下なら全員を帯に並べる */
export const STRIP_ALL_MAX = 4;
/** それより多いとき帯に出す人数（残りは「全部 N 位」の中） */
export const STRIP_SHOWN = 3;

/**
 * 帯の並び順。<b>前回この車号で来た司機が先頭</b>（印だけ・自動では選ばない）、残りは最近来店の順、
 * 来店の記録が無い人は後ろ（その中は最近更新の順）。しまった人と他社の人は出さない（裁定 168⑧）。
 */
export function candidateDriverOrder(contacts: CustomerContact[], customerId: number, lastContactId?: number | null): CustomerContact[] {
  const own = byRecent(contacts.filter(c => c.customerId === customerId && onRoster(c)));
  const rank = new Map(own.map((c, i) => [c.id, i]));
  const visit = (c: CustomerContact) => c.manage?.lastVisitDate ?? '';
  return [...own].sort((a, b) => {
    if (lastContactId != null && (a.id === lastContactId) !== (b.id === lastContactId)) return a.id === lastContactId ? -1 : 1;
    const va = visit(a), vb = visit(b);
    if (va !== vb) return !va ? 1 : !vb ? -1 : vb.localeCompare(va);
    return (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0);
  });
}

/** 帯に出す人と、「全部 N 位」を出すか */
export function candidateDriverStrip(ordered: CustomerContact[]): { shown: CustomerContact[]; total: number; more: boolean } {
  const more = ordered.length > STRIP_ALL_MAX;
  return { shown: more ? ordered.slice(0, STRIP_SHOWN) : ordered, total: ordered.length, more };
}

export type CandidateDriverStatus = 'ready' | 'scan' | 'nameDiffers' | 'birthDiffers' | 'noCopy';

/**
 * カードの状態の札。写しが 1 枚も無い → 「没有证件写し」／証件の名前が違う → 「证件名不同」／生年月日が違う → 「证件生日不同」／
 * 材料が揃っている（テストの回はテストの写し）→ 「已扫描・可直接签」／それ以外 → 「需读证件」。
 */
export function candidateDriverStatus(c: CustomerContact, testMode: boolean | null | undefined): CandidateDriverStatus {
  const copies = c.manage?.idDocumentCount ?? (c.hasIdDocument || c.counterEvidence?.hasFrontImage ? 1 : 0);
  if (copies === 0) return 'noCopy';
  if (c.idNameRelation === 'DIFFERENT') return 'nameDiffers';
  if (c.idNameRelation === 'BIRTH_MISMATCH') return 'birthDiffers';
  return driverScanned(c, testMode) ? 'ready' : 'scan';
}

/**
 * 「按证件改名」に出す名前。登録名が証件の氏名を略した・表記が違うだけ（NOTATION / EXPANDS）のときだけ。
 * 別人の疑い（DIFFERENT・BIRTH_MISMATCH）は直させない（大王 2026-10-13・候補行の従来の判断と同じ）。
 */
export function candidateRenameTarget(c: CustomerContact): string | null {
  const next = (c.idDocumentName ?? '').trim();
  if (!next || next === c.name) return null;
  return c.idNameRelation === 'NOTATION' || c.idNameRelation === 'EXPANDS' ? next : null;
}

export type CandidateDriverFilter = 'all' | 'visited' | 'missing';

/** 「全部 N 位」の中: 名前・フリガナで探す＋絞り込み。件数は探す前の母数で数える（押す前に何人居るか分かるように） */
export function candidateDriverPanel(ordered: CustomerContact[], filter: CandidateDriverFilter, query: string): {
  items: CustomerContact[]; counts: Record<CandidateDriverFilter, number>;
} {
  const visited = (c: CustomerContact) => !!c.manage?.lastVisitDate;
  const missing = (c: CustomerContact) => missingFields(c).length > 0;
  const counts = { all: ordered.length, visited: ordered.filter(visited).length, missing: ordered.filter(missing).length };
  const q = driverKey(query);
  const items = ordered
    .filter(c => filter === 'all' || (filter === 'visited' ? visited(c) : missing(c)))
    .filter(c => !q || driverKey(c.name).includes(q) || driverKey(c.furigana).includes(q));
  return { items, counts };
}

/** 「⋯」の札の高さの見積り（4 項目） */
export const MENU_HEIGHT = 156;
export type CandidateDriverMenuPlacement = { right: number; top?: number; bottom?: number };

/**
 * 「⋯」の札の置き場（画面座標・position: fixed）。「全部」の格子は縦に滾るので絶対配置だと枠で切れた（11-01 実測）。
 * 釦の右端に揃え、下に入らなければ釦の上へ開く。
 */
export function candidateDriverMenuPlacement(button: Pick<DOMRect, 'top' | 'bottom' | 'right'>, viewportWidth: number, viewportHeight: number): CandidateDriverMenuPlacement {
  const right = Math.max(8, viewportWidth - button.right);
  return button.bottom + 4 + MENU_HEIGHT > viewportHeight
    ? { right, bottom: viewportHeight - button.top + 4 }
    : { right, top: button.bottom + 4 };
}
