import type { Customer } from '../types';
import { COUNTER_NAME_OLD_TO_NEW } from './counterFlow';

/**
 * 開単の候補一覧で「同じ方？」と目印を付ける組（大王 2026-10-12 問答卡「照这个做」・候補から直接まとめる）。
 *
 * <p>機械は合併しない。人が見て「まとめる」を押すための<b>目印だけ</b>。だから当てる形は狭く、後端の認人と同じ考え方に揃える:</p>
 * <ul>
 *   <li>同じ車号（0 号＝徒歩は除く）で、一方が<b>姓だけ</b>・もう一方が<b>その姓で始まる全名</b>（空白で姓と名が分かれている）。
 *       「林」と「林田 太郎」は当てない（後端 `legacyNameCompatible` の語の境界・#796 と同じ）。</li>
 *   <li>または証件番号が同じ（空は数えない）。</li>
 * </ul>
 * <p>法人は対象外（個人と法人はまとめない —— 「この人はこの会社の運転手」として別に扱う裁定）。
 * 名前が完全に違う組（家族・代理の方）は当てない。</p>
 */
export function likelySamePersonPartners(list: readonly Customer[]): Map<number, Customer> {
  const out = new Map<number, Customer>();
  const people = list.filter((c) => !isCorporate(c));
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const a = people[i];
      const b = people[j];
      if (a.id === b.id || !matches(a, b)) continue;
      // 1 人に複数の相手が居るときは最初の 1 人だけ示す（目印は 1 つで足りる。全部は合併向導で見る）
      if (!out.has(a.id)) out.set(a.id, b);
      if (!out.has(b.id)) out.set(b.id, a);
    }
  }
  return out;
}

function matches(a: Customer, b: Customer): boolean {
  const docA = key(a.idDocumentNo);
  if (docA && docA === key(b.idDocumentNo)) return true;
  const plate = plateKey(a.plateNo);
  if (!plate || plate !== plateKey(b.plateNo)) return false;
  return surnameExpands(a.name, b.name) || surnameExpands(b.name, a.name);
}

/** stored が姓だけ（区切り無し）で、full が「その姓 + 空白 + 名」。まとめた後に残す档案の名前を全名へ広げるかにも使う */
export function surnameExpands(stored: string | null | undefined, full: string | null | undefined): boolean {
  const s = (stored ?? '').normalize('NFKC').trim();
  const words = (full ?? '').normalize('NFKC').trim().split(/[\s\u3000]+/).filter(Boolean);
  if (!s || /[\s\u3000]/.test(s) || words.length < 2) return false;
  return key(s) === key(words[0]);
}

/** NFKC の後に旧字体→新字体（渡邉→渡辺・髙→高）。表は後端 `CounterDocumentMatch.OLD_TO_NEW` と同じ 32 組（大王 2026-10-11「异体字＝同一人」） */
function key(v: string | null | undefined): string {
  return Array.from((v ?? '').normalize('NFKC').replace(/[\s\u3000]+/g, '').toUpperCase())
    .map((ch) => COUNTER_NAME_OLD_TO_NEW[ch] ?? ch)
    .join('');
}

function plateKey(v: string | null | undefined): string {
  const k = key(v);
  return k === '0' ? '' : k;
}

const CORPORATE_NAME = /株式会社|有限会社|合同会社|合資会社|合名会社|\(株\)|\(有\)|（株）|（有）|㈱|㈲/;

function isCorporate(c: Customer): boolean {
  return (c.customerKind ?? '').toUpperCase() === 'CORPORATE' || CORPORATE_NAME.test(c.name ?? '');
}
