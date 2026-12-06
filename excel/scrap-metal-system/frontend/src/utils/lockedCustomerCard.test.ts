import { describe, expect, it } from 'vitest';
import { formatPlateNumber, formatSealDate, plateFace, sealLines, showFinalAddressLine, showStoredFrontStrip } from './lockedCustomerCard';

describe('車号の書き方', () => {
  it('下 4 桁・足りない左は「・」・上位に数字があればハイフン', () => {
    expect(formatPlateNumber('11')).toBe('・・11');
    expect(formatPlateNumber('727')).toBe('・7-27');
    expect(formatPlateNumber('1234')).toBe('12-34');
    expect(formatPlateNumber('5')).toBe('・・・5');
    expect(formatPlateNumber('')).toBe('・・・・');
    expect(formatPlateNumber(null)).toBe('・・・・');
    expect(formatPlateNumber('12345')).toBe('23-45');   // 5 桁以上は下 4 桁
    expect(formatPlateNumber(' 99 ')).toBe('・・99');
  });

  it('車牌の顔: 地名・分類は上の段、かなは下の段。無ければ null と registered=false', () => {
    expect(plateFace({ plateNo: '727', plateRegion: '湘南', plateClass: '130', plateKana: 'も' }))
      .toEqual({ top: '湘南　130', kana: 'も', number: '・7-27', registered: true });
    expect(plateFace({ plateNo: '11' })).toEqual({ top: null, kana: null, number: '・・11', registered: false });
    expect(plateFace({ plateNo: '11', plateKana: 'あ' }).registered).toBe(true);
    expect(plateFace({ plateNo: '11', plateRegion: '品川' }).top).toBe('品川');
  });

  // A 版（2026-10-11）で v2 の「3 字なら 2 行」を「3 字以内は大きく 1 行」に変えた（意図した見た目の変更）
  it('丸い印の字: 3 字以内は 1 行（全角空白は残す）・長いものは区切りの直後か半分で 2 行', () => {
    expect(sealLines('印刷済')).toEqual(['印刷済']);
    expect(sealLines('記入済')).toEqual(['記入済']);
    expect(sealLines('計上済')).toEqual(['計上済']);
    expect(sealLines('作　廃')).toEqual(['作　廃']);
    expect(sealLines('印刷済・未計上')).toEqual(['印刷済・', '未計上']);
    expect(sealLines('記入済/月結')).toEqual(['記入済/', '月結']);
    expect(sealLines('あいうえお')).toEqual(['あいう', 'えお']);   // 区切りが無ければ半分
  });

  it('丸い印の日付: 取引日を「YYYY.MM.DD」に。無い・読めないときは null（出さない）', () => {
    expect(formatSealDate('2026-10-11')).toBe('2026.10.11');
    expect(formatSealDate('2026-10-11T09:30:00')).toBe('2026.10.11');
    expect(formatSealDate(undefined)).toBeNull();
    expect(formatSealDate('')).toBeNull();
    expect(formatSealDate('10/11')).toBeNull();
  });
});

describe('印刷後（閲覧モード）は受付中の部品を出さない（#671 Q-20261009-05・T 10-20 隔離庫で再現）', () => {
  it('存档证件条: 印刷後は出さない（「OCR で読み取り直す」が押せてしまう）', () => {
    expect(showStoredFrontStrip({ hasStoredFront: true, current: true, locked: true })).toBe(false);
    expect(showStoredFrontStrip({ hasStoredFront: true, current: true, locked: false })).toBe(true);
    expect(showStoredFrontStrip({ hasStoredFront: true, current: false, locked: false })).toBe(false);
    expect(showStoredFrontStrip({ hasStoredFront: false, current: true, locked: false })).toBe(false);
  });
  it('「最終住所」: 印刷後は名片の住所（LockedAddress）が同じ住所を出すので重ねない', () => {
    expect(showFinalAddressLine({ hasChoice: true, differsFromRegistered: true, locked: true })).toBe(false);
    expect(showFinalAddressLine({ hasChoice: true, differsFromRegistered: true, locked: false })).toBe(true);
    expect(showFinalAddressLine({ hasChoice: true, differsFromRegistered: false, locked: false })).toBe(false);
    expect(showFinalAddressLine({ hasChoice: false, differsFromRegistered: true, locked: false })).toBe(false);
  });
  it('SlipForm はこの 2 つの判定を通して描く（JSX に条件を直書きしない）', async () => {
    const src = (await import('../components/SlipForm.tsx?raw')).default as string;
    expect(src).toMatch(/showStoredFrontStrip\(\{[^}]*locked:\s*isLocked/);
    expect(src).toMatch(/showFinalAddressLine\(\{[^}]*locked:\s*isLocked/);
  });
});
