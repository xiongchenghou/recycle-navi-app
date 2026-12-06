import type { CompanyCandidate, CorporationHit } from '../api/nta';
import { PREFECTURES } from './prefecture';

/**
 * 登録番号の検索（InvoiceRegistrationPicker）の「場所でしぼる」の純粋な部分。画面に判断を書かない。
 * 大王 2026-10-08 の草稿: 結果の上に県別の件数ボタン、お客様の県は先頭に★・同じ県の行は優先して ✓。
 */

/** 国税庁の生の 1 件（法人番号システム）を、候補の形へ。登録状況は未照会（null＝不明。未登録と決めつけない） */
export function hitToCandidate(h: CorporationHit): CompanyCandidate {
  return {
    corporateNumber: h.corporateNumber || null,
    registrationNumber: h.registrationNumber || null,
    name: h.name, furigana: h.furigana,
    prefectureName: h.prefectureName, cityName: h.cityName, streetNumber: h.streetNumber, postCode: h.postCode,
    closed: h.closed, invoiceRegistered: null, score: 0, reasons: [],
  };
}

const keyOf = (c: CompanyCandidate) => c.corporateNumber || c.registrationNumber || c.name;

/**
 * 候補（似ている順・上限あり）と、国税庁の全件（上限 50）を 1 つの一覧にまとめる。
 * 候補の並びと登録状況を先に・候補に無い分は国税庁の並びのまま後ろへ。同じ法人は 1 件（候補側を採る）。
 */
export function mergeFullList(ranked: readonly CompanyCandidate[], hits: readonly CorporationHit[]): CompanyCandidate[] {
  const seen = new Set(ranked.map(keyOf));
  const rest = hits.map(hitToCandidate).filter(c => !seen.has(keyOf(c)));
  return [...ranked, ...rest];
}

export interface PlaceCount {
  name: string;
  count: number;
  /** お客様の県（先頭に★） */
  home: boolean;
}

/** 県別の件数。お客様の県が先頭、あとは件数の多い順（同数は JIS の並び）。県名の無い行は「その他」に数えず落とす */
export function placeCounts(rows: readonly CompanyCandidate[], home: string | null): PlaceCount[] {
  const counts = new Map<string, number>();
  for (const r of rows) if (r.prefectureName) counts.set(r.prefectureName, (counts.get(r.prefectureName) ?? 0) + 1);
  const order = (n: string) => PREFECTURES.findIndex(p => p.name === n);
  return [...counts].map(([name, count]) => ({ name, count, home: name === home }))
    .sort((a, b) => (Number(b.home) - Number(a.home)) || (b.count - a.count) || (order(a.name) - order(b.name)));
}

/** 県で絞り（空＝すべて）、お客様の県の行を先頭へ（安定: それ以外は元の並びのまま） */
export function filterAndRank(rows: readonly CompanyCandidate[], place: string, home: string | null): CompanyCandidate[] {
  const filtered = place ? rows.filter(r => r.prefectureName === place) : [...rows];
  if (!home) return filtered;
  return [...filtered.filter(r => r.prefectureName === home), ...filtered.filter(r => r.prefectureName !== home)];
}
