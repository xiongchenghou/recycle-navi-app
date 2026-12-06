/** 外場の車番候補の判断（純関数）。画面は FieldPlateCandsSheet.tsx、行き先は FieldPage が受ける */
import type { FieldLang } from './fieldCopy';
import { kanaReading, regionLabel } from './fieldDataI18n';
import { normalizeVehicleNo, type FieldPlateValue } from './fieldModel';
import type { FieldPlateCandidate, FieldPlateCandidatesResult } from './fieldPort';

// ── 車番候補（D 草稿 TgFsvkK2GsAzGiNu3hQWVG・大王 10-26 問答卡：日付なし／1 件でも出す／底は 2 釦） ──

/** 候補を枡にする: 地名・分類番号・かなが全部空の記録は出さない・同じ 3 つは 1 枡（来た順＝新しい順のまま） */
export function plateCandidateTiles(items: readonly FieldPlateCandidate[]): FieldPlateValue[] {
  const seen = new Set<string>();
  const out: FieldPlateValue[] = [];
  for (const it of items) {
    const v = { region: it.region?.trim() ?? '', plateClass: it.class?.trim() ?? '', kana: it.kana?.trim() ?? '' };
    if (!v.region && !v.plateClass && !v.kana) continue;
    const key = `${v.region}|${v.plateClass}|${v.kana}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** 候補の行き先: new＝新しい車／amend＝「車番はあとで」の来場へ後から入れた車番 */
export type PlateCandTarget = 'new' | 'amend';

/** 聞くのはつながっている時の本物の車番だけ: 切れている・空（車番はあとで）・0（ナンバーなし）は聞かない */
export function shouldAskPlateCandidates(no: string, online: boolean): boolean {
  const n = normalizeVehicleNo(no);
  return online && n !== '' && Number(n) > 0;
}

export type PlateCandidateOutcome =
  | { kind: 'ignore' }
  | { kind: 'show'; tiles: FieldPlateValue[] }
  | { kind: 'plate' }
  | { kind: 'plateFail' };

/**
 * 「決定」の後どこへ行くか。superseded＝後から別の決定が走った（この答えは捨てる）。
 * 失敗・時間切れは候補なしで今の車両詳細へ（画面は一言だけ言う）。違う車番の答えは使わない。0 件は黙って車両詳細へ。
 */
export function plateCandidateOutcome(requested: string, res: FieldPlateCandidatesResult, superseded: boolean): PlateCandidateOutcome {
  if (superseded) return { kind: 'ignore' };
  if ('aborted' in res || !res.ok) return { kind: 'plateFail' };
  if (normalizeVehicleNo(res.number) !== normalizeVehicleNo(requested)) return { kind: 'plate' };
  const tiles = plateCandidateTiles(res.items);
  return tiles.length ? { kind: 'show', tiles } : { kind: 'plate' };
}

/** 枡の下の読み（日本語は出さない）: 「Shonan · nu」 */
export function plateCandidateReading(lang: FieldLang, v: FieldPlateValue): string {
  if (lang === 'ja') return '';
  return [v.region && regionLabel(lang, v.region), v.kana && kanaReading(lang, v.kana)].filter(Boolean).join(' · ');
}
