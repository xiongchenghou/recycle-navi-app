import { describe, it, expect } from 'vitest';
import { openingEditDirty, openingFace, parseOpeningInput } from './dailyOpening';

describe('parseOpeningInput — 開始残高の入力（Q-20260926-16）', () => {
  it('全角・カンマ・¥ を許す', () => {
    expect(parseOpeningInput('３００，０００')).toBe(300000);
    expect(parseOpeningInput('¥298,500')).toBe(298500);
    expect(parseOpeningInput(' 0 ')).toBe(0);
  });
  it('空・負・小数・文字は null（保存させない）', () => {
    expect(parseOpeningInput('')).toBeNull();
    expect(parseOpeningInput('-100')).toBeNull();
    expect(parseOpeningInput('100.5')).toBeNull();
    expect(parseOpeningInput('abc')).toBeNull();
  });
});

describe('openingFace — 開始残高の見せ方', () => {
  it('手で決めた日は、前回の実測との差を符号つきで出す', () => {
    const f = openingFace({
      openingBalance: 300000, openingSource: 'MANUAL', carriedBalance: 298500,
      openingBalanceDate: '2026-09-25', openingManual: { amount: 300000, setBy: '四本松 誠', notes: '両替分' },
    });
    expect(f).toMatchObject({ manual: true, amount: 300000, carried: 298500, diff: 1500, carriedFrom: '2026-09-25' });
    expect(f.setBy).toBe('四本松 誠');
    expect(f.notes).toBe('両替分');
  });
  it('引き継ぎの日は差 0・manual=false（旧後端で openingSource が無くても同じ）', () => {
    const f = openingFace({ openingBalance: 298500, openingBalanceDate: '2026-09-25' });
    expect(f.manual).toBe(false);
    expect(f.diff).toBe(0);
    expect(f.carried).toBe(298500);
  });
  it('手で決めた日は決めた時点の控えで差を出す（後から前日の実測を直しても動かない）', () => {
    const f = openingFace({
      openingBalance: 300000, openingSource: 'MANUAL', carriedBalance: 250000, openingBalanceDate: '2026-09-24',
      openingManual: { amount: 300000, carriedAmount: 298500, carriedFrom: '2026-09-25' },
    });
    expect(f).toMatchObject({ carried: 298500, diff: 1500, carriedFrom: '2026-09-25' });
  });
  it('旧「開始残高の修正」入金を外した額は手で決めた日だけ出す', () => {
    expect(openingFace({
      openingBalance: 80000, openingSource: 'MANUAL', legacyOpeningAdjustExcluded: 30000,
      openingManual: { amount: 80000 },
    }).legacyExcluded).toBe(30000);
    expect(openingFace({ openingBalance: 80000, legacyOpeningAdjustExcluded: 30000 }).legacyExcluded).toBe(0);
  });
  it('EMPTY（新式で初期資金が未入力）は empty=true・式の額は 0・目安は前回の実測（参考）', () => {
    const f = openingFace({ openingBalance: 0, openingSource: 'EMPTY', carriedBalance: 50000 });
    expect(f).toMatchObject({ empty: true, manual: false, amount: 0, carried: 50000 });
    expect(openingFace({ openingBalance: 50000, openingSource: 'CARRY' }).empty).toBe(false);
    expect(openingFace({ openingBalance: 1, openingSource: 'MANUAL', openingManual: { amount: 1 } }).empty).toBe(false);
  });
  it('summary が無ければ 0 の引き継ぎ扱い', () => {
    expect(openingFace(null)).toMatchObject({ manual: false, amount: 0, diff: 0 });
  });
});

describe('openingEditDirty — 開始残高の未保存', () => {
  const face = { amount: 80000, notes: '両替分' };
  it('メモだけ直しても未保存として数える', () => {
    expect(openingEditDirty(face, true, '80000', '両替分（訂正）')).toBe(true);
  });
  it('金額もメモも元のままなら未保存ではない・閉じていれば常に false', () => {
    expect(openingEditDirty(face, true, '80000', ' 両替分 ')).toBe(false);
    expect(openingEditDirty(face, false, '1', 'x')).toBe(false);
    expect(openingEditDirty({ amount: 50000 }, true, '50000', '')).toBe(false);
  });
});
