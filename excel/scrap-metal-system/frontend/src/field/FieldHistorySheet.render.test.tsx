// @vitest-environment jsdom
//
// 外場の履歴の面板（D 草稿 v5・大王 10-23 選 B）：今日／7日間・状態の札で絞る・車番で探す・外場で入力中だった内容
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FieldHistoryPanel } from './FieldSheets';
import { FIELD_COPY } from './fieldCopy';
import type { FieldHistoryEntry } from './fieldPort';

afterEach(cleanup);

const copy = FIELD_COPY.ja;
const entry = (workId: string, outcome: FieldHistoryEntry['outcome'], more: Partial<FieldHistoryEntry> = {}): FieldHistoryEntry => ({
  workId, sentAt: '10:23', vehicleNo: '56', plate: { region: '', plateClass: '', kana: '' }, itemCount: 1, netTotal: 120, outcome, dateJst: '2026-10-23', ...more,
});
const noop = () => undefined;
const rows = () => screen.queryAllByTestId('field-history-row');

describe('履歴の面板', () => {
  const list = [
    entry('a', 'printed', { vehicleNo: '1234', slipNo: 101500 }),
    entry('b', 'printed', { vehicleNo: '88', slipNo: 101501, voided: true }),
    entry('c', 'ended', { vehicleNo: '300', deletedBy: '鈴木' }),
    entry('d', 'discarded', { vehicleNo: '1299', deletedBy: 'DT3-1 · 外場 鈴木' }),
    entry('e', 'sent', { vehicleNo: '77' }),
  ];

  it('札・備考：完了（伝票）＝番号／作廃（内場）＝番号・内場 PC／取消＝内場 PC・名前／削除（外場）＝端末名', () => {
    render(<FieldHistoryPanel range="today" onRange={noop} entries={list} copy={copy} onClose={noop} />);
    expect(rows().map((r) => r.getAttribute('data-kind'))).toEqual(['done', 'void', 'cancel', 'fieldDel', 'live']);
    expect(rows().map((r) => r.querySelector('.hk')!.textContent)).toEqual(['完了（伝票）', '作廃（内場）', '取消', '削除（外場）', copy.stSent]);
    expect(rows().map((r) => r.querySelector('.n')!.textContent)).toEqual(['No.101500', 'No.101501 · 内場 PC', '内場 PC · 鈴木', 'DT3-1 · 外場 鈴木', '']);
  });

  it('状態の札で絞る・車番の数字鍵で前方一致に絞る・合うものが無ければ案内', () => {
    render(<FieldHistoryPanel range="today" onRange={noop} entries={list} copy={copy} onClose={noop} />);
    fireEvent.click(screen.getByTestId('field-history-filter-fieldDel'));
    expect(rows().map((r) => r.getAttribute('data-kind'))).toEqual(['fieldDel']);
    fireEvent.click(screen.getByTestId('field-history-filter-all'));
    fireEvent.click(screen.getByLabelText('1'));
    fireEvent.click(screen.getByLabelText('2'));
    expect(screen.getByTestId('field-history-query').textContent).toBe('12');
    expect(rows().map((r) => r.querySelector('.v')!.textContent)).toEqual(['1234', '1299']);
    fireEvent.click(screen.getByTestId('field-history-filter-void'));
    expect(screen.getByTestId('field-history-empty').textContent).toBe(copy.histEmpty);
  });

  it('7日間は日付の見出しで分ける（新しい日が上）・今日／7日間の切替を親へ渡す', () => {
    const picked: string[] = [];
    render(<FieldHistoryPanel range="week" onRange={(r) => picked.push(r)} copy={copy} onClose={noop}
      entries={[entry('a', 'printed', { dateJst: '2026-10-22' }), entry('b', 'sent', { dateJst: '2026-10-23' })]} />);
    expect(screen.getAllByTestId('field-history-date').map((d) => d.textContent)).toEqual(['10/23（金）', '10/22（木）']);
    fireEvent.click(screen.getByTestId('field-history-today'));
    expect(picked).toEqual(['today']);
  });
  it('中文の画面: 7日間の日付の曜日も中文（10/23（周五））・日本語の曜日を写死にしない（A #1639 意見）', () => {
    render(<FieldHistoryPanel range="week" onRange={noop} copy={FIELD_COPY.zh} onClose={noop}
      entries={[entry('a', 'printed', { dateJst: '2026-10-22' }), entry('b', 'sent', { dateJst: '2026-10-23' })]} />);
    expect(screen.getAllByTestId('field-history-date').map((d) => d.textContent)).toEqual(['10/23（周五）', '10/22（周四）']);
  });

  it('🔴 外場が打っている途中で内場が印刷した来場だけ「外場で入力中だった内容 ›」を開ける', () => {
    render(<FieldHistoryPanel range="today" onRange={noop} copy={copy} onClose={noop} entries={[
      entry('a', 'printed', { typed: [{ productName: '銅線', net: 12.5 }] }), entry('b', 'printed', { typed: null }),
    ]} />);
    const btns = screen.getAllByTestId('field-history-typed');
    expect(btns).toHaveLength(1);
    fireEvent.click(btns[0]);
    expect(rows()[0].querySelector('.tl')!.textContent).toContain('銅線');
    expect(rows()[0].querySelector('.tl')!.textContent).toContain('12.5 kg');
  });

  it('🔴 内場が「同じ荷」として閉じた作業は備考に「内場で閉じました（No.x と同じ荷）」（大王 10-20 草稿）', () => {
    render(<FieldHistoryPanel range="today" onRange={noop} copy={copy} onClose={noop} entries={[entry('a', 'closedSameLoad', { closedSlipNo: 101234 })]} />);
    expect(rows()[0].querySelector('.n')!.textContent).toBe('内場で閉じました（No.101234 と同じ荷）');
  });

  it('4 言語とも新しい文言が空でない', () => {
    for (const c of Object.values(FIELD_COPY)) {
      for (const k of ['stPrinted', 'stEnded', 'stDiscarded', 'stSameLoad', 'histToday', 'hist7', 'histSearch', 'histTyped', 'histEmpty', 'histOffice'] as const) expect(c[k]).toMatch(/\S/);
      expect(c.stSameLoad).toContain('{no}');
      expect(c.histFilters.every((f) => /\S/.test(f))).toBe(true);
    }
  });
});
