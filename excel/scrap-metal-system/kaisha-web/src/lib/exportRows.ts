import type { CorporationHit, RegistrationStatus } from '../api/lookup';
import { registrationStatusFace } from './invoiceRegistration';
import { showsRegistrationNumber, verdictOf, type Verdict } from './verdict';

/**
 * 画面に出ている候補を、そのまま Excel の表へ貼れる形（タブ区切り）にする。
 *
 * <p>🔴 <b>登録が確認できていない番号は 1 文字も書かない</b>（画面と同じ規則）。
 * 貼った先で「T 番号がある」と読まれたら、確かめていない推定が請求書に載る。</p>
 *
 * <p>TSV に BOM は付けない（剪貼板から貼るため）。CSV の書き出しは便2 で別に用意する。</p>
 */
export const EXPORT_HEADER = ['会社名', '法人番号', '登録番号', '登録状況', '所在地'] as const;

export interface ExportRow {
  hit: CorporationHit;
  status: RegistrationStatus | undefined;
}

/** 画面の札と同じ語を出す（1 か所で決める） */
export function verdictWord(v: Verdict, t: (k: string) => string): string {
  return t(`verdict.short.${v}`);
}

export function toTsv(rows: readonly ExportRow[], t: (k: string) => string): string {
  const lines = [EXPORT_HEADER.join('\t')];
  for (const { hit, status } of rows) {
    const verdict = verdictOf(registrationStatusFace(status, hit.name));
    const regNo = showsRegistrationNumber(verdict) ? hit.registrationNumber : '';
    const address = [hit.prefectureName, hit.cityName, hit.streetNumber].filter(Boolean).join('');
    lines.push([hit.name, hit.corporateNumber, regNo, verdictWord(verdict, t), address].map(cell).join('\t'));
  }
  return lines.join('\r\n');
}

/** タブ・改行は Excel の 1 セルを壊すので空白へ寄せる（引用符で囲む方式は貼り付けで化ける） */
function cell(v: string): string {
  return (v ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}
