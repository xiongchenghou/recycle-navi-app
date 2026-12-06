// 11-18 変異検査（外場 同時編集 #1479）: PC から外場の作業を直すときの判断で、誰も赤くならなかった 5 か所を釘留めする（口径は変えない）
import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { pcEditFailureOf, plateFieldsOf, removedFieldReadingsOf, sendablePlate } from './fieldPcEdit';
import { fieldRowKey } from './fieldOrderTabs';

const fieldRow = (readingId: string): SlipFormItem => ({ ...emptySlipFormItem(), clientItemKey: fieldRowKey(readingId) });
const plate = (o: Partial<ReturnType<typeof plateFieldsOf>> = {}) => ({ number: '12', region: '', class: '', kana: '', ...o });

describe('PC が消した外場の行', () => {
  it('前に在って今は無い読取だけ（残っている行は消すと言わない）', () => {
    expect(removedFieldReadingsOf([fieldRow('r1'), fieldRow('r2'), emptySlipFormItem()], [fieldRow('r1')])).toEqual(['r2']);
    expect(removedFieldReadingsOf([fieldRow('r1')], [fieldRow('r1')])).toEqual([]);
  });
});

describe('送る車番', () => {
  it('タブの車番は前後の空白を落とす（「 12 」を送ると後端が INVALID_PLATE）', () => {
    expect(plateFieldsOf({ plateNo: ' 12 ' }).number).toBe('12');
  });
  it('地名は 12 字まで・分類は国交省の字だけ・かなは 1 字（字の数で数える）', () => {
    expect(sendablePlate(plate({ region: 'あ'.repeat(12) }))).toBe(true);
    expect(sendablePlate(plate({ region: 'あ'.repeat(13) }))).toBe(false);
    expect(sendablePlate(plate({ class: '30A' }))).toBe(true);
    expect(sendablePlate(plate({ class: '30B' }))).toBe(false);
    expect(sendablePlate(plate({ kana: 'あ' }))).toBe(true);
    expect(sendablePlate(plate({ kana: 'あい' }))).toBe(false);
  });
});

describe('直しを断られたときの出口', () => {
  it('権限なし・確定済み・直せない＝final／外場へ戻した＝wait／車番＝plate／他は retry', () => {
    expect(pcEditFailureOf('NOT_AUTHORIZED')).toBe('final');
    expect(pcEditFailureOf('ALREADY_FINAL')).toBe('final');
    expect(pcEditFailureOf('WORK_NOT_EDITABLE')).toBe('final');
    expect(pcEditFailureOf('FIELD_RETURNED')).toBe('wait');
    expect(pcEditFailureOf('INVALID_PLATE')).toBe('plate');
    expect(pcEditFailureOf(null)).toBe('retry');
  });
});
