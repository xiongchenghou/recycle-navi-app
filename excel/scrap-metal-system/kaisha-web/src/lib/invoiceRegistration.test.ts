import { describe, expect, it } from 'vitest';
import {
  corporationSearchQuery,
  isSearchableName,
  normalizeInvoiceRegistration,
  registrationStatusFace,
  validateInvoiceRegistration,
} from './invoiceRegistration';

/**
 * frontend/src/utils/invoiceRegistration.ts の純関数の写し。
 * 実装は共有しない（2 つのアプリは別々の速度で動く）が、<b>テストベクトルは共有する</b> ——
 * docs/fixtures の 1 ファイルを Java 実測の正本として両方が読む。
 */
/**
 * 対照表 docs/fixtures/invoice-registration-normalization.json は<b>このパッケージの外</b>にある。
 * 静的 import にすると `tsc -b` がコンパイル時に実体を要求し、このディレクトリだけを上げる
 * Vercel の本番ビルドで TS2307 になって落ちる（2026-09-16 に実際に落ちた。8/22 の node:fs と同じ
 * 「tsc -b の射程」の穴）。import.meta.glob なら型は実体を要求せず、vitest の実行時にだけ読む。
 * ⚠️ 読めなかったときに空の表で緑にならないよう、件数を先に断言している。
 */
type ParityCase = { input: string; expected: string };
type ParityFixture = { cases: ParityCase[] };
const PARITY_FILES = import.meta.glob('../../../docs/fixtures/invoice-registration-normalization.json', {
  eager: true,
  import: 'default',
}) as Record<string, ParityFixture>;
const parity: ParityFixture = Object.values(PARITY_FILES)[0] ?? { cases: [] };

describe('normalizeInvoiceRegistration: 後端 InvoiceRegistrationNormalizer と同じ結果', () => {
  it('対照表が空でない', () => {
    expect(parity.cases.length).toBeGreaterThanOrEqual(14);
  });

  it.each(parity.cases.map((c: ParityCase) => [c.input, c.expected] as const))('%s → %s', (input, expected) => {
    expect(normalizeInvoiceRegistration(input)).toBe(expected);
  });
});

describe('validateInvoiceRegistration', () => {
  it('T+13桁は null（合格）、空も null（未入力はエラーではない）、それ以外は文言', () => {
    expect(validateInvoiceRegistration('T1234567890123')).toBeNull();
    expect(validateInvoiceRegistration('')).toBeNull();
    expect(validateInvoiceRegistration('1234567890123')).not.toBeNull();
    expect(validateInvoiceRegistration('T12345678901234')).not.toBeNull();
  });
});

describe('corporationSearchQuery / isSearchableName（Excel から貼った 1 行を検索語にする）', () => {
  it('法人格の語・記号形を前後から外す', () => {
    expect(corporationSearchQuery('株式会社鈴木工業')).toBe('鈴木工業');
    expect(corporationSearchQuery('鈴木工業株式会社')).toBe('鈴木工業');
    expect(corporationSearchQuery('（株）鈴木工業')).toBe('鈴木工業');
    expect(corporationSearchQuery('㈱鈴木工業')).toBe('鈴木工業');
    expect(corporationSearchQuery('合同会社塩谷鈴木工業')).toBe('塩谷鈴木工業');
  });

  it('名前に混ざった旧登録番号を外す', () => {
    expect(corporationSearchQuery('鈴木工業（T1234567890123）')).toBe('鈴木工業');
  });

  it('法人格だけの行は検索できない（国税庁へ投げると 400）。原文を返し、isSearchableName は false', () => {
    expect(corporationSearchQuery('株式会社')).toBe('株式会社');
    expect(isSearchableName('株式会社')).toBe(false);
    expect(isSearchableName('（株）')).toBe(false);
    expect(isSearchableName('')).toBe(false);
    expect(isSearchableName('   ')).toBe(false);
    expect(isSearchableName('鈴木工業')).toBe(true);
    expect(isSearchableName('（株）鈴木工業')).toBe(true);
  });
});

describe('registrationStatusFace', () => {
  const base = {
    registrationNumber: 'T1234567890123', registered: true, name: '株式会社鈴木工業', address: null,
    kind: '2', kindLabel: '法人', registrationDate: '2023-10-01', disposalDate: null, expireDate: null,
    process: '01', processLabel: '新規', latest: true,
  };

  it('登録あり / 未登録 / 失効 / 取消 / 不明', () => {
    expect(registrationStatusFace(base).registered).toBe('yes');
    expect(registrationStatusFace({ ...base, registered: false }).registered).toBe('no');
    expect(registrationStatusFace({ ...base, process: '03', expireDate: '2025-03-31' })).toMatchObject({ registered: 'expired', date: '2025-03-31' });
    expect(registrationStatusFace({ ...base, process: '04', disposalDate: '2024-12-01' })).toMatchObject({ registered: 'disposed', date: '2024-12-01' });
    expect(registrationStatusFace(undefined).registered).toBe('unknown');
  });

  it('名前が緩く比べて違うときだけ nameMismatch（別会社の番号を写した疑い）', () => {
    expect(registrationStatusFace(base, '鈴木工業').nameMismatch).toBe(false);
    expect(registrationStatusFace(base, '（株）鈴木工業').nameMismatch).toBe(false);
    expect(registrationStatusFace(base, '田中商店').nameMismatch).toBe(true);
    expect(registrationStatusFace(base, undefined).nameMismatch).toBe(false);
  });
});

describe('registrationStatusFace: 失効・取消を「登録されていません」に潰さない', () => {
  /**
   * 🔴 2026-09-16 に本番同型の応答で実測して見つけた既存の穴。
   * 後端は <b>失効(03)・取消(04) にも registered=false</b> を入れる（`UNREGISTERED_PROCESSES`）。
   * 判定の 1 行目が `registered === false` だったので、失効・取消の枝へは<b>永久に到達しなかった</b> ——
   * 「以前は登録されていた（期間中の取引は適格）」が「一度も登録がない」と同じ札になっていた。税務上は別物。
   */
  const base = {
    registrationNumber: 'T1021003009645', name: '合同会社塩谷鈴木工業', address: null,
    kind: '2', kindLabel: '法人', registrationDate: '2023-10-01', disposalDate: null,
    expireDate: null, process: '01', processLabel: '新規', latest: true,
  };

  it('失効（process=03・registered=false）は expired', () => {
    const face = registrationStatusFace({ ...base, registered: false, process: '03', expireDate: '2025-03-31' } as never);
    expect(face.registered).toBe('expired');
    expect(face.date).toBe('2025-03-31');
  });

  it('取消（process=04・registered=false）は disposed', () => {
    const face = registrationStatusFace({ ...base, registered: false, process: '04', disposalDate: '2024-12-31' } as never);
    expect(face.registered).toBe('disposed');
    expect(face.date).toBe('2024-12-31');
  });

  it('そもそも載っていない番号（process なし）は no のまま', () => {
    const face = registrationStatusFace({ ...base, registered: false, process: null, processLabel: null, registrationDate: null } as never);
    expect(face.registered).toBe('no');
  });

  it('生きている登録は yes のまま', () => {
    expect(registrationStatusFace({ ...base, registered: true } as never).registered).toBe('yes');
  });
});
