import { describe, it, expect } from 'vitest';
import {
  hasDetailValue, detailFilledCount, shouldExpandDetail, shouldExpandDetailForSlip, hasNegativeRawNet,
} from './slipItemDetail';

/**
 * 「畳んだせいで入力済みの値が見えなくなる」が起きないことを固定する。
 * ここが緩むとモバイルで打った皮重・ダストが黙って隠れる。
 */
describe('slipItemDetail 詳細欄の折り畳み判定', () => {
  describe('negative weight warning shared across desktop and mobile', () => {
    it('warns for tare or combined deductions exceeding gross weight', () => {
      expect(hasNegativeRawNet({ grossWeight: '100', emptyWeight: '101' })).toBe(true);
      expect(hasNegativeRawNet({ grossWeight: '100', emptyWeight: '80', dustDeduction: '15', weightDeduction: '6' })).toBe(true);
    });
    it('allows zero, partial input and negative monetary adjustments without false warnings', () => {
      expect(hasNegativeRawNet({ grossWeight: '100', emptyWeight: '80', dustDeduction: '15', weightDeduction: '5' })).toBe(false);
      expect(hasNegativeRawNet({ grossWeight: '-', emptyWeight: '' })).toBe(false);
      expect(hasNegativeRawNet({})).toBe(false);
      expect(hasNegativeRawNet({ grossWeight: '100', weightDeduction: '-20' })).toBe(false);
    });
  });
  describe('hasDetailValue', () => {
    it('空・未定義・ゼロ表記はすべて「入っていない」', () => {
      expect(hasDetailValue('')).toBe(false);
      expect(hasDetailValue(undefined)).toBe(false);
      expect(hasDetailValue(null)).toBe(false);
      expect(hasDetailValue('0')).toBe(false);
      // 重量欄は blur で '0.0' に正規化されるので、これを「値あり」にすると全カードが開く
      expect(hasDetailValue('0.0')).toBe(false);
      expect(hasDetailValue('0.00')).toBe(false);
    });

    it('非ゼロの数値は「入っている」', () => {
      expect(hasDetailValue('0.5')).toBe(true);
      expect(hasDetailValue('120')).toBe(true);
      expect(hasDetailValue('5.5')).toBe(true);
    });

    it('マイナス値も「入っている」（逆有償の重量引が隠れては困る）', () => {
      expect(hasDetailValue('-30')).toBe(true);
    });

    it('数値にならない文字列は「入っていない」（入力途中の残骸で開かない）', () => {
      expect(hasDetailValue('-')).toBe(false);
      expect(hasDetailValue('.')).toBe(false);
      expect(hasDetailValue('abc')).toBe(false);
    });
  });

  describe('shouldExpandDetail / detailFilledCount', () => {
    const empty = { emptyWeight: '0.0', dustRate: '0', dustDeduction: '', weightDeduction: '0.0' };

    it('全部ゼロなら畳んでよい（大多数の行）', () => {
      expect(shouldExpandDetail(empty)).toBe(false);
      expect(detailFilledCount(empty)).toBe(0);
    });

    it('未入力の新規行も畳んでよい', () => {
      expect(shouldExpandDetail({})).toBe(false);
    });

    it('ダスト率が入っていれば開く（品目選択で自動的に入る品目がある）', () => {
      expect(shouldExpandDetail({ ...empty, dustRate: '5.5' })).toBe(true);
    });

    it('皮重・重量引・ダスト引 どれか 1 つでも入っていれば開く', () => {
      expect(shouldExpandDetail({ ...empty, emptyWeight: '2450' })).toBe(true);
      expect(shouldExpandDetail({ ...empty, weightDeduction: '4' })).toBe(true);
      expect(shouldExpandDetail({ ...empty, dustDeduction: '33.0' })).toBe(true);
    });

    it('件数はバッジ表示用に正確に数える', () => {
      expect(detailFilledCount({ ...empty, emptyWeight: '2450', dustRate: '5.5' })).toBe(2);
      expect(detailFilledCount({
        emptyWeight: '10', dustRate: '5', dustDeduction: '2', weightDeduction: '1',
      })).toBe(4);
    });
  });

  /**
   * 開閉は**行ごとではなく伝票ごと**（大王の裁定 2026-08-14）。
   * ここが行ごとに戻ると「1 行ずつ開く」に逆戻りする。
   */
  describe('shouldExpandDetailForSlip 伝票単位の初期開閉', () => {
    const blank = {};

    it('どの行も詳細を使っていなければ畳む（全体の 83.1% はこちら）', () => {
      expect(shouldExpandDetailForSlip([blank, blank, blank])).toBe(false);
    });

    it('1 行でも使っていれば全行を開く — 使う伝票は他の行でも使うため', () => {
      expect(shouldExpandDetailForSlip([blank, { dustRate: '5' }, blank])).toBe(true);
    });

    it('最終行だけが使っていても開く（先頭行しか見ない実装への牙）', () => {
      expect(shouldExpandDetailForSlip([blank, blank, { emptyWeight: '2450' }])).toBe(true);
    });

    it('ゼロ表記だけの伝票は「使っていない」と同じ扱い', () => {
      expect(shouldExpandDetailForSlip([{ dustRate: '0', emptyWeight: '0.0' }])).toBe(false);
    });

    it('空の伝票（行が 1 つも無い）でも落ちない', () => {
      expect(shouldExpandDetailForSlip([])).toBe(false);
    });
  });
});
