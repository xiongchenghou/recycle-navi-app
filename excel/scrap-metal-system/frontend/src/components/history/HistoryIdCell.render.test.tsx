// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Slip } from '../../types';
import type { HistoryIdThumbView } from '../../hooks/useHistoryIdThumbs';
import { useLayoutStore } from '../../stores/useLayoutStore';
import HistoryIdCell, { HistoryIdChip } from './HistoryIdCell';

/**
 * 取引履歴の「証件」の格（52×34）と手機の小札。
 * 状態ごとの見た目・<b>材料が無ければ何も描かない</b>・<b>押しても行の詳細を開かない</b> を固定する。
 */

const base: Slip = {
  id: 1, slipNo: 90001, transactionDate: '2026-10-10T09:00:00',
  customerName: '田中商店', plateNo: '1234', region: '', operatorName: '担当', remarks: '',
  printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 100, totalAmount: 30000,
  taxAmount: 2727, slipType: 'PURCHASE', status: 'PRINTED', paymentMethod: 'CASH', items: [],
};

const READY: HistoryIdThumbView = {
  status: 'ready',
  src: 'data:image/jpeg;base64,QUJD',
  record: { slipId: 1, source: 'INTAKE', intakeId: 55, thumbMime: 'image/jpeg', thumbBase64: 'QUJD' },
};

/** 行（<tr onClick>）の中に置いて描く —— 伝播の止め忘れを捕まえるため */
function renderInRow(slip: Slip, view: HistoryIdThumbView | null) {
  const rowClick = vi.fn();
  const onOpen = vi.fn();
  render(
    <table>
      <tbody>
        <tr onClick={rowClick}>
          <td data-testid="cell-td">
            <HistoryIdCell slip={slip} view={view} onOpen={onOpen} />
          </td>
        </tr>
      </tbody>
    </table>,
  );
  return { rowClick, onOpen };
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(cleanup);

describe('🔴 材料が無い行は空（「なし」と描かない）', () => {
  it('idEvidence が無い行は格に何も描かない', () => {
    renderInRow(base, null);
    expect(screen.getByTestId('cell-td').childElementCount).toBe(0);
    expect(screen.queryByText('なし')).toBeNull();
  });

  it('陽性対照: NONE なら「なし」を描く（上の空は「描かない」の結果）', () => {
    renderInRow({ ...base, idEvidence: 'NONE' }, null);
    expect(screen.getByTestId('cell-td').childElementCount).toBe(1);
    expect(screen.getByText('なし')).toBeTruthy();
  });

  it('手機の小札も同じく出さない', () => {
    render(<HistoryIdChip slip={base} onOpen={vi.fn()} />);
    expect(screen.queryByTestId('history-id-chip')).toBeNull();
  });
});

describe('小図の 3 態', () => {
  it('THIS_SLIP: 小図・aria-label＝title・alt も同じ文', () => {
    renderInRow({ ...base, idEvidence: 'THIS_SLIP', idEvidenceAt: '2026-10-10T09:12:00' }, READY);
    const btn = screen.getByTestId('history-id-cell');
    const label = 'この取引で読んだ証明書（2026/10/10）・クリックで拡大';
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('aria-label')).toBe(label);
    expect(btn.getAttribute('title')).toBe(label);
    const img = screen.getByTestId('history-id-thumb') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('data:image/jpeg;base64,QUJD');
    expect(img.getAttribute('alt')).toBe(label);
    expect(img.className).toContain('object-contain');
    expect(img.className).not.toContain('opacity-45');
  });

  it('REUSED: 小図＋角標「既往」', () => {
    renderInRow({ ...base, idEvidence: 'REUSED', idEvidenceAt: '2026-09-29T09:00:00' }, READY);
    expect(screen.getByText('既往')).toBeTruthy();
    expect(screen.getByTestId('history-id-cell').getAttribute('aria-label')).toContain('本日提示なし');
  });

  it('ON_FILE: 淡い小図＋角標「控え」、取引後なら「取引後」も', () => {
    renderInRow({ ...base, idEvidence: 'ON_FILE', idOnFileAfterTxn: true }, READY);
    expect(screen.getByTestId('history-id-thumb').className).toContain('opacity-45');
    expect(screen.getByText('控え')).toBeTruthy();
    expect(screen.getByText('取引後')).toBeTruthy();
  });

  it('取得中は骨組み、取れなかったら黙って空の枠（知らせない）', () => {
    renderInRow({ ...base, idEvidence: 'THIS_SLIP' }, { status: 'loading' });
    expect(screen.getByTestId('history-id-loading')).toBeTruthy();
    cleanup();
    renderInRow({ ...base, idEvidence: 'THIS_SLIP' }, { status: 'empty' });
    expect(screen.getByTestId('history-id-empty')).toBeTruthy();
    expect(screen.queryByTestId('history-id-thumb')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('🔴 期限切れ: 赤点に読み上げ用の「期限切れ」が付き、title の末尾にも書く', () => {
    renderInRow({ ...base, idEvidence: 'THIS_SLIP', idExpired: true }, READY);
    const dot = screen.getByTestId('history-id-expired');
    expect(dot.querySelector('.sr-only')?.textContent).toBe('期限切れ');
    expect(screen.getByTestId('history-id-cell').getAttribute('title')).toMatch(/・期限切れの証明書$/);
  });
});

describe('小図を出さない態', () => {
  it.each([
    ['NONE', 'なし'],
    ['CORP_QUICK', '法人'],
    ['SALE', '—'],
    ['EXCEL', 'Excel'],
    ['UNKNOWN', '?'],
  ] as const)('%s →「%s」の箱（小図は出さない）', (kind, text) => {
    renderInRow({ ...base, idEvidence: kind }, null);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByTestId('history-id-thumb')).toBeNull();
    expect(screen.queryByTestId('history-id-loading')).toBeNull();
  });

  it('NONE の小字（申告・署名）', () => {
    renderInRow({ ...base, idEvidence: 'NONE', idCheckMethod: 'DECLARATION_AND_SIGNATURE' }, null);
    expect(screen.getByText('申告・署名')).toBeTruthy();
  });
});

describe('🔴 押しても行の詳細は開かない', () => {
  it('小図の格: 拡大を開き、行へは伝えない', () => {
    const slip = { ...base, idEvidence: 'THIS_SLIP' as const };
    const { rowClick, onOpen } = renderInRow(slip, READY);
    fireEvent.click(screen.getByTestId('history-id-cell'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(slip);
    expect(rowClick).not.toHaveBeenCalled();
  });

  it('小図の無い格: 何も開かず、行へも伝えない', () => {
    const { rowClick, onOpen } = renderInRow({ ...base, idEvidence: 'NONE' }, null);
    fireEvent.click(screen.getByTestId('history-id-cell'));
    expect(onOpen).not.toHaveBeenCalled();
    expect(rowClick).not.toHaveBeenCalled();
  });
});

describe('手機の小札（規格 §2.11）', () => {
  it('文字は CSV と同じ。小図の態は押すと拡大、カードへは伝えない', () => {
    const cardClick = vi.fn();
    const onOpen = vi.fn();
    const slip = { ...base, idEvidence: 'REUSED' as const, idExpired: true };
    render(
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
      <div onClick={cardClick}>
        <HistoryIdChip slip={slip} onOpen={onOpen} />
      </div>,
    );
    const chip = screen.getByTestId('history-id-chip');
    expect(chip.tagName).toBe('BUTTON');
    expect(screen.getByTestId('history-id-chip-text').textContent).toBe('既往（期限切れ）');
    expect(chip.className).toContain('max-md:min-h-touch');
    fireEvent.click(chip);
    expect(onOpen).toHaveBeenCalledWith(slip);
    expect(cardClick).not.toHaveBeenCalled();
  });

  it('小図の無い態は押せない札（押せばカードの既定＝詳細）', () => {
    render(<HistoryIdChip slip={{ ...base, idEvidence: 'NONE', idCheckMethod: 'SIGNATURE_ONLY' }} onOpen={vi.fn()} />);
    const chip = screen.getByTestId('history-id-chip');
    expect(chip.tagName).toBe('SPAN');
    expect(screen.getByTestId('history-id-chip-text').textContent).toBe('なし（署名のみ）');
    // 押せない札でも状態の文は読み上げられる
    expect(chip.querySelector('.sr-only')?.textContent).toBe('証明書の記録がありません');
  });
});
