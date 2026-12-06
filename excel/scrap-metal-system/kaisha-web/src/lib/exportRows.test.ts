import { describe, expect, it } from 'vitest';
import type { CorporationHit, RegistrationStatus } from '../api/lookup';
import { EXPORT_HEADER, toTsv, type ExportRow } from './exportRows';

const t = (k: string) =>
  (({
    'verdict.short.registered': '登録あり',
    'verdict.short.notRegistered': '登録されていません',
    'verdict.short.expired': '失効',
    'verdict.short.unknown': '確認できず',
  }) as Record<string, string>)[k] ?? k;

function hit(over: Partial<CorporationHit> = {}): CorporationHit {
  return {
    corporateNumber: '3021001024127', registrationNumber: 'T3021001024127', name: '株式会社鈴木工業',
    furigana: null, kind: '301', kindLabel: '株式会社',
    prefectureName: '神奈川県', cityName: '平塚市', streetNumber: '田村５丁目１２番８号',
    postCode: '2540013', closed: false, closeDate: null, updateDate: '2026-08-01', ...over,
  };
}
function status(over: Partial<RegistrationStatus> = {}): RegistrationStatus {
  return {
    registrationNumber: 'T3021001024127', registered: true, name: '株式会社鈴木工業',
    address: '神奈川県平塚市田村５丁目１２番８号', kind: '2', kindLabel: '法人',
    registrationDate: '2023-10-01', disposalDate: null, expireDate: null,
    process: '01', processLabel: '新規', latest: true, ...over,
  } as RegistrationStatus;
}

describe('exportRows: 画面の候補を Excel の表の形へ', () => {
  it('見出しは 5 列・TSV・行は CRLF', () => {
    const tsv = toTsv([{ hit: hit(), status: status() }], t);
    const lines = tsv.split('\r\n');
    expect(lines[0]).toBe(EXPORT_HEADER.join('\t'));
    expect(lines).toHaveLength(2);
    expect(lines[1].split('\t')).toEqual([
      '株式会社鈴木工業', '3021001024127', 'T3021001024127', '登録あり', '神奈川県平塚市田村５丁目１２番８号',
    ]);
  });

  it('🔴 確認できていない番号は 1 文字も書かない（未登録・失効・未照会）', () => {
    const rows: ExportRow[] = [
      { hit: hit({ name: '未登録の会社' }), status: status({ registered: false }) },
      { hit: hit({ name: '失効した会社' }), status: status({ process: '03', expireDate: '2025-03-31' }) },
      { hit: hit({ name: 'まだ聞いていない会社' }), status: undefined },
    ];
    const tsv = toTsv(rows, t);
    expect(tsv).not.toContain('T3021001024127');
    expect(tsv.split('\r\n').slice(1).map((l) => l.split('\t')[2])).toEqual(['', '', '']);
    expect(tsv).toContain('登録されていません');
    expect(tsv).toContain('失効');
    expect(tsv).toContain('確認できず');
  });

  it('タブ・改行が混ざった名前は 1 セルを壊さない（空白へ寄せる）', () => {
    const tsv = toTsv([{ hit: hit({ name: '株式会社\tあ\nい' }), status: status() }], t);
    const line = tsv.split('\r\n')[1];
    expect(line.split('\t')).toHaveLength(5);
    expect(line.split('\t')[0]).toBe('株式会社 あ い');
  });
});
