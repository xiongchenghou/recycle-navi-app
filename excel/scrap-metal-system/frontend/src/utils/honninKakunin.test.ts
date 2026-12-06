import { describe, expect, it } from 'vitest';
import slipFormRaw from '../components/SlipForm.tsx?raw';
import buttonRaw from '../components/slip/HonninKakuninButton.tsx?raw';
import { canPrintHonninKakunin } from './honninKakunin';

/**
 * 本人確認書の釦（大王 2026-09-26 11:3x 草稿 B「开单页每张伝票旁边一个按钮，点了才打印」・12:1x 権限）。
 * 権限の最終判断は後端（@RequireRole ADMIN/OPERATOR）。ここは釦を出すかだけ。
 */
describe('本人確認書の釦を出すか', () => {
  it('保存済みの伝票なら ADMIN と OPERATOR に出す', () => {
    expect(canPrintHonninKakunin('ADMIN', 'printed', 12)).toBe(true);
    expect(canPrintHonninKakunin('OPERATOR', 'saved', 12)).toBe(true);
  });

  it('🔴 作廃した伝票には出さない（取引が成立していない・紙と同じ canPrintSlip の考え方）', () => {
    expect(canPrintHonninKakunin('ADMIN', 'void', 12)).toBe(false);
  });

  it('まだ保存していない伝票には出さない（台帳に行が無い）', () => {
    expect(canPrintHonninKakunin('ADMIN', 'printed', null)).toBe(false);
    expect(canPrintHonninKakunin('ADMIN', 'printed', undefined)).toBe(false);
  });

  it('ADMIN・OPERATOR 以外の役割には出さない（後端が 403 を返す釦を並べない）', () => {
    expect(canPrintHonninKakunin('VIEWER', 'printed', 12)).toBe(false);
    expect(canPrintHonninKakunin(null, 'printed', 12)).toBe(false);
  });
});

describe('接線', () => {
  it('母数: 2 つのファイルを読めている', () => {
    expect(slipFormRaw.length).toBeGreaterThan(10000);
    expect(buttonRaw.length).toBeGreaterThan(300);
  });

  it('開単頁の完了伝票の操作に釦が居る', () => {
    expect(slipFormRaw).toMatch(/<HonninKakuninButton\s/);
  });

  it('釦は canPrintHonninKakunin で出し分け、本人確認書の口を叩く', () => {
    expect(buttonRaw).toContain('canPrintHonninKakunin(');
    expect(buttonRaw).toContain('honninKakuninApi.pdf(');
  });
});
