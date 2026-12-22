import { describe, expect, it } from 'vitest';
import { clearBlock, clearSummary, isClearShortcut, isPristine, undoPlace, unheld } from './clearSlip';
import type { ScaleOne } from './scale';
import { emptyLine, newDraft, type Draft } from './model';

const d = (o: Partial<Draft> = {}): Draft => ({ ...newDraft('c1'), ...o });
const line = (productName: string, gross: number) => ({ ...emptyLine(), productName, gross });

describe('「この伝票をクリア」できるか', () => {
  it('打ちかけ・空の伝票はできる', () => {
    expect(clearBlock(d(), { webLocked: false, busy: false })).toBeNull();
  });
  it('台帳に入った伝票（正式番号・仮番・保存済）はできない', () => {
    expect(clearBlock(d({ slipNo: 1 }), { webLocked: false, busy: false })).toBe('locked');
    expect(clearBlock(d({ provisionalNo: 'X-1' }), { webLocked: false, busy: false })).toBe('locked');
  });
  it('Web で作廃・完了の伝票はできない', () => {
    expect(clearBlock(d(), { webLocked: true, busy: false })).toBe('locked');
  });
  it('「この伝票を直す」で開いた伝票はできない（打ち直して保存すると二重の伝票になる）', () => {
    expect(clearBlock(d({ edit: { slipNo: 5, baseVersion: 1, date: '2026-01-01' } }), { webLocked: false, busy: false })).toBe('edit');
  });
  it('保存中・秤の読み取り中は待つ', () => {
    expect(clearBlock(d(), { webLocked: false, busy: true })).toBe('busy');
  });
});

describe('まっさらか（まっさらなら押しても何もしない）', () => {
  it('新しい伝票・空行が並んだだけ・ clientId 違いはまっさら', () => {
    expect(isPristine(d({ clientId: 'z', lines: [emptyLine(), emptyLine()] }), 0)).toBe(true);
  });
  it.each<[string, Partial<Draft>]>([
    ['車号', { plateNo: '1' }], ['名前', { customerName: 'あ' }], ['備考', { remarks: 'x' }], ['販売', { slipType: 'SALE' }],
    ['月結', { paymentMethod: 'MONTHLY' }], ['車牌詳細', { plateRegion: '品川' }],
    ['単価だけの行', { lines: [{ ...emptyLine(), unitPrice: 40 }] }], ['重量', { lines: [line('', 5)] }],
  ])('%s があればまっさらではない', (_n, o) => expect(isPristine(d(o), 0)).toBe(false));
  it('秤の読みがあればまっさらではない', () => expect(isPristine(d(), 1)).toBe(false));
});

describe('消した伝票の一言', () => {
  it('客・車号・明細の数・最初の品名と重さ', () => {
    expect(clearSummary(d({ customerName: 'テスト商事', plateNo: '1234', lines: [line('鉄スクラップ', 4560), emptyLine(), line('アルミ', 80)] })))
      .toBe('テスト商事・1234・明細 2 行（鉄スクラップ 4,560 kg ほか）');
  });
  it('1 行なら「ほか」なし・重さが無ければ品名だけ・無い項目は書かない', () => {
    expect(clearSummary(d({ lines: [line('鉄', 0)] }))).toBe('明細 1 行（鉄）');
    expect(clearSummary(d({ lines: [line('', 100)] }))).toBe('明細 1 行（100 kg）');
    expect(clearSummary(d({ plateNo: '1234' }))).toBe('1234');
    expect(clearSummary(d({ slipType: 'SALE' }))).toBe('');
  });
});

describe('「元に戻す」の戻し先', () => {
  const t = (id: string, o: Partial<Draft> = {}, takes = 0) => ({ draft: d({ clientId: id, ...o }), takes });
  it('空のままなら同じ標签へ（別の標签を見ていても）', () => {
    expect(undoPlace([t('a', { plateNo: '1' }), t('blank')], 0, 'blank')).toEqual({ do: 'replace', at: 1 });
  });
  it('もう打っていれば、そのすぐ右に足す（両方残す）', () => {
    expect(undoPlace([t('blank', { plateNo: '9' }), t('b', { plateNo: '1' })], 0, 'blank')).toEqual({ do: 'insert', at: 1, keptLeft: true });
  });
  it('打った物が秤の読みだけでも消さない', () => {
    expect(undoPlace([t('blank', {}, 1)], 0, 'blank')).toEqual({ do: 'insert', at: 1, keptLeft: true });
  });
  it('区分・単価・ダスト率だけ変えた物も消さない', () => {
    for (const o of [{ slipType: 'SALE' as const }, { lines: [{ ...emptyLine(), unitPrice: 50 }] }, { lines: [{ ...emptyLine(), dustRate: 5 }] }])
      expect(undoPlace([t('blank', o)], 0, 'blank')).toEqual({ do: 'insert', at: 1, keptLeft: true });
  });
  it('打った上に 5 枚あれば満杯', () => {
    const five = [t('blank', { plateNo: '9' }), ...['b', 'c', 'd', 'e'].map((x) => t(x, { plateNo: '1' }))];
    expect(undoPlace(five, 0, 'blank')).toEqual({ do: 'full' });
    expect(undoPlace([t('blank'), ...five.slice(1)], 0, 'blank')).toEqual({ do: 'replace', at: 0 });
  });
  it('打ち直しを保存した後なら、その標签と入れ替える（台帳に残っている）', () => {
    expect(undoPlace([t('blank', { plateNo: '9', slipNo: 3 })], 0, 'blank')).toEqual({ do: 'replace', at: 0 });
  });
  it('消した標签を閉じた後: 今のが空なら今の・打ちかけなら最後に足す', () => {
    expect(undoPlace([t('x')], 0, 'blank')).toEqual({ do: 'replace', at: 0 });
    expect(undoPlace([t('x', { plateNo: '1' }), t('y', { plateNo: '2' })], 0, 'blank')).toEqual({ do: 'insert', at: 2, keptLeft: false });
  });
});

describe('Ctrl+Shift+Backspace（Web と同じ）', () => {
  const k = (o = {}) => ({ key: 'Backspace', ctrlKey: true, shiftKey: true, metaKey: false, altKey: false, isComposing: false, keyCode: 8, repeat: false, ...o });
  it('その組み合わせだけ', () => {
    expect(isClearShortcut(k())).toBe(true);
    for (const o of [{ ctrlKey: false }, { shiftKey: false }, { metaKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }, { repeat: true }, { key: 'Delete' }])
      expect(isClearShortcut(k(o)), JSON.stringify(o)).toBe(false);
  });
});

describe('クリアした伝票が持っている秤の読み', () => {
  const one = (o: Partial<ScaleOne>): ScaleOne => ({ enabled: true, connected: true, value: 9000, stable: true, seq: 7, taken: true, step: 10, ...o });
  it('その読みだけ「まだ取れる」に見せる（他の伝票が取った読みは取れないまま）', () => {
    expect(unheld(one({}), [7])!.taken).toBe(false);
    expect(unheld(one({ seq: 8 }), [7])!.taken).toBe(true);
    expect(unheld(one({}), [])!.taken).toBe(true);
    expect(unheld(undefined, [7])).toBeUndefined();
  });
});
