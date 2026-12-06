import { describe, expect, it } from 'vitest';
import {
  addBand, digitsOnly, draftOf, hasErrors, hundredSplit, isDirty, MAX_SLOT_BANDS, rangeEnd, removeBand, rowErrors, toSettings,
  type BandDraft,
} from './counterSlotBands';

const loaded = { enabled: true, kgPerTruck: 350, bands: [{ fromYen: 0, normalRatePct: 7, colaRatePct: 3 }, { fromYen: 5000, normalRatePct: 0, colaRatePct: 10 }] };
const d = (fromYen: string, normalRatePct: string, colaRatePct: string): BandDraft => ({ fromYen, normalRatePct, colaRatePct });
const EX = [d('0', '7', '3'), d('5000', '0', '10'), d('30000', '0', '20'), d('100000', '0', '30')];

describe('明細待ちスロットの金額の段（D 草稿 v1）', () => {
  it('大王の例は誤りなし・各段の終わりは次の段 −1・最後は上限なし', () => {
    expect(hasErrors(rowErrors(EX))).toBe(false);
    expect([0, 1, 2, 3].map(i => rangeEnd(EX, i))).toEqual([4999, 29999, 99999, 'open']);
  });

  it('次の段が空か逆順なら終わりは分からない（〜 ？）', () => {
    expect(rangeEnd([d('0', '7', '3'), d('', '0', '')], 0)).toBeNull();
    expect(rangeEnd([d('0', '7', '3'), d('5000', '0', '10'), d('3000', '0', '20')], 1)).toBeNull();
  });

  it('3 種の誤り: 金額が上の段以下／空・合計 100% 超・空の率。誤りは 1 行 1 文', () => {
    const errs = rowErrors([d('0', '7', '3'), d('5000', '0', '10'), d('3000', '0', '20'), d('100000', '0', ''), d('200000', '0', '120'), d('', '0', '5')]);
    expect(errs[2]).toMatchObject({ from: true, cola: false, message: { code: 'fromNotAbove', value: 5000 } });
    expect(errs[3]).toMatchObject({ from: false, cola: true, message: { code: 'colaEmpty' } });
    expect(errs[4]).toMatchObject({ cola: true, message: { code: 'sumOver', value: 120 } });
    expect(errs[5]).toMatchObject({ from: true, message: { code: 'fromEmpty' } });
    expect(errs[0].message).toBeNull();
    expect(rowErrors([d('0', '7', '3'), d('5000', '0', '10'), d('5000', '0', '20')])[2]).toMatchObject({ from: true, message: { code: 'fromNotAbove', value: 5000 } });
    expect(hasErrors(errs)).toBe(true);
  });

  it('0 円の段: 普通＋コーラ が 100 を超えたら両方赤・普通が空も誤り', () => {
    expect(rowErrors([d('0', '60', '41')])[0]).toMatchObject({ normal: true, cola: true, message: { code: 'sumOver', value: 101 } });
    expect(rowErrors([d('0', '', '3')])[0]).toMatchObject({ normal: true, message: { code: 'normalEmpty' } });
    expect(rowErrors([d('0', '0', '100')])[0].message).toBeNull();
  });

  it('2 段目以降の普通は数えない（画面は「0 円の段だけ」・送るのも 0）', () => {
    expect(rowErrors([d('0', '7', '3'), d('5000', '99', '10')])[1].message).toBeNull();
    expect(hundredSplit(d('5000', '99', '10'), false)).toEqual({ normal: 0, cola: 10, miss: 90 });
    expect(toSettings({ enabled: true, bands: [d('0', '7', '3'), d('5000', '99', '10')] }, loaded).bands[1].normalRatePct).toBe(0);
  });

  it('100 回中の割り振りは打ち途中でも 100 をはみ出さない', () => {
    expect(hundredSplit(d('0', '7', '3'), true)).toEqual({ normal: 7, cola: 3, miss: 90 });
    expect(hundredSplit(d('0', '80', '50'), true)).toEqual({ normal: 80, cola: 20, miss: 0 });
    expect(hundredSplit(d('0', '', ''), true)).toEqual({ normal: 0, cola: 0, miss: 100 });
  });

  it('送る形: enabled は画面の値・kgPerTruck は読んだ値のまま・先頭は 0 円', () => {
    const out = toSettings({ enabled: false, bands: EX }, loaded);
    expect(out).toEqual({ enabled: false, kgPerTruck: 350, bands: [
      { fromYen: 0, normalRatePct: 7, colaRatePct: 3 }, { fromYen: 5000, normalRatePct: 0, colaRatePct: 10 },
      { fromYen: 30000, normalRatePct: 0, colaRatePct: 20 }, { fromYen: 100000, normalRatePct: 0, colaRatePct: 30 }] });
  });

  it('変更の有無: 読んだままなら無し・開関か段が変われば有り', () => {
    expect(isDirty(draftOf(loaded), loaded)).toBe(false);
    expect(isDirty({ ...draftOf(loaded), enabled: false }, loaded)).toBe(true);
    expect(isDirty({ enabled: true, bands: EX }, loaded)).toBe(true);
  });

  it('追加は 20 段まで・0 円の段は消せない', () => {
    let bands = draftOf(loaded).bands;
    while (bands.length < MAX_SLOT_BANDS) bands = addBand(bands);
    expect(addBand(bands)).toHaveLength(MAX_SLOT_BANDS);
    expect(addBand([d('0', '7', '3')])[1]).toEqual(d('', '0', ''));
    expect(removeBand(EX, 0)).toBe(EX);
    expect(removeBand(EX, 2).map(b => b.fromYen)).toEqual(['0', '5000', '100000']);
  });

  it('入力: 全角も読み・カンマや記号は捨て・頭の 0 を落とし・桁を切る', () => {
    expect(digitsOnly('１５０，０００', 12)).toBe('150000');
    expect(digitsOnly('¥1,234', 12)).toBe('1234');
    expect(digitsOnly('007', 3)).toBe('7');
    expect(digitsOnly('0', 3)).toBe('0');
    expect(digitsOnly('1234', 3)).toBe('123');
  });
});
