import { describe, expect, it } from 'vitest';
import { comboOf, lastText, viewOf } from './saleView';
import type { Summary } from './saleLedger';

const counts = { accepted: 310, unchanged: 300, changed: 4, added: 6, suspectDeleted: 0, ignoredBlank: 2 };
const sum = (p: Partial<Summary>): Summary => ({ kind: 'ok', counts, review: [], deleted: 0, reviewCount: 0, rejected: [], ...p });

describe('面板の言い方', () => {
  it('待機: 結果の枠は空', () => {
    expect(viewOf({ k: 'idle' })).toMatchObject({ title: '', busy: false });
  });
  it('送っている間は押せない・読んだ行数', () => {
    expect(viewOf({ k: 'sending', rows: 310 })).toMatchObject({ title: '送っています…', body: '310 行を読みました', busy: true });
    expect(viewOf({ k: 'sending', retry: true }).body).toBe('少し待って自動でもう一度送ります');
  });
  it('全部通った: 緑・内訳', () => {
    const v = viewOf({ k: 'done', s: sum({}), rows: 310 });
    expect(v).toMatchObject({ tone: 'ok', title: '送りました 310 行', body: '新しい 6・変わった 4・そのまま 300・空の行 2' });
    expect(v.lines).toEqual([]);
  });
  it('要確認: 琥珀・送り直しでは直らない・行へ・消えた行・送れなかった行', () => {
    const v = viewOf({ k: 'done', rows: 310, s: sum({
      kind: 'review', reviewCount: 3, deleted: 2,
      review: [{ excelRow: 7, text: '7 行 日付・会社・品名が変わった' }],
      rejected: [{ excelRow: 9, text: '9 行 日付が読めません' }],
    }) });
    expect(v.tone).toBe('wn');
    expect(v.title).toBe('送りました・Web で確認 3 件');
    expect(v.body).toContain('送り直しでは直りません');
    expect(v.lines).toEqual([
      { excelRow: 7, text: '7 行 日付・会社・品名が変わった' },
      { excelRow: undefined, text: 'Excel から消えた行 2' },
      { excelRow: 9, text: '送れなかった 9 行 日付が読めません' },
    ]);
  });
  it('送れない行だけのとき: ほかの行は届いていると数で言う', () => {
    const rejected = [{ excelRow: 1010, text: '1010 行 日付が読めません' }];
    const v = viewOf({ k: 'done', rows: 415, s: sum({ kind: 'review', rejected, counts: { ...counts, accepted: 414 } }) });
    expect(v.title).toBe('送れなかった行 1');
    expect(v.body).toBe('ほかの 414 行は届いています。送れなかった行を直してから、もう一度押してください');
    // 1 行も届いていなければ「届いています」と言わない
    const none = viewOf({ k: 'done', rows: 1, s: sum({ kind: 'review', rejected, counts: { ...counts, accepted: 0 } }) });
    expect(none.body).toBe('送れなかった行を直してから、もう一度押してください');
    // 要確認と重なっても、送れなかった行があれば言う
    const both = viewOf({ k: 'done', rows: 415, s: sum({ kind: 'review', reviewCount: 1, rejected, counts: { ...counts, accepted: 414 } }) });
    expect(both.body).toContain('送れなかった 1 行のほかの 414 行は届いています');
  });
  it('写し: 何も反映していない・今の場所', () => {
    const v = viewOf({ k: 'done', rows: 3, s: sum({ kind: 'copy' }) }, '/Users/x/売鉄 (2).xlsm');
    expect(v).toMatchObject({ tone: 'wn', title: 'このファイルは写しかもしれません' });
    expect(v.body).toContain('今回は何も反映していません');
    expect(v.body).toContain('/Users/x/売鉄 (2).xlsm');
  });
  it('網・ログイン・混雑は同じ中身で送り直す釦', () => {
    expect(viewOf({ k: 'net' })).toMatchObject({ tone: 'bad', title: '送れませんでした', button: 'resend' });
    expect(viewOf({ k: 'net' }).body).toContain('何も反映していません');
    expect(viewOf({ k: 'login' })).toMatchObject({ title: 'ログインしてから送れます', button: 'login' });
    expect(viewOf({ k: 'busy' })).toMatchObject({ button: 'resend' });
  });
  it('送らなかった（読めない・準備できない）・400: 理由を出し、釦は無い', () => {
    expect(viewOf({ k: 'notSent', reason: '表を最後まで読めませんでした' })).toMatchObject({ tone: 'bad', title: '送っていません', body: '表を最後まで読めませんでした' });
    expect(viewOf({ k: 'bad', message: 'rows が空です' })).toMatchObject({ tone: 'bad', body: 'rows が空です' });
    expect(viewOf({ k: 'notSent', reason: 'x' }).button).toBeUndefined();
    expect(viewOf({ k: 'bad', message: 'x' }).button).toBeUndefined();
  });
  it('初回の準備', () => {
    expect(viewOf({ k: 'first', step: 'コピーをくらべています' })).toMatchObject({ title: '初回だけ準備します', body: 'コピーをくらべています', busy: true });
  });
});

describe('前回', () => {
  it('無ければ「前回 なし」・あれば月/日 時:分・行数（日本時間）', () => {
    expect(lastText(null)).toBe('前回 なし');
    expect(lastText({ at: '2026-12-08T05:05:00.000Z', rows: 310 })).toBe('前回 12/08 14:05・310 行');
  });
});

describe('キーを録る', () => {
  const k = (key: string, m: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {}) => ({ key, code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...m });
  it('Ctrl/Alt/⌘ の組み＋英数字 1 つだけ受ける', () => {
    expect(comboOf(k('u', { ctrlKey: true, altKey: true }), false)).toBe('Ctrl+Alt+U');
    expect(comboOf(k('U', { ctrlKey: true, shiftKey: true }), false)).toBe('Ctrl+Shift+U');
    expect(comboOf(k('7', { metaKey: true, altKey: true }), true)).toBe('Command+Alt+7');
  });
  it('修飾だけ・修飾なし・Shift だけ・英数字以外は受けない', () => {
    expect(comboOf(k('Control', { ctrlKey: true }), false)).toBeNull();
    expect(comboOf(k('u'), false)).toBeNull();
    expect(comboOf(k('u', { shiftKey: true }), false)).toBeNull();
    expect(comboOf(k('Enter', { ctrlKey: true }), false)).toBeNull();
  });
  it('Alt で key が化けても code から英字を取る（Mac の Option）', () => {
    expect(comboOf({ ...k('¨', { metaKey: true, altKey: true }), code: 'KeyU' }, true)).toBe('Command+Alt+U');
  });
});
