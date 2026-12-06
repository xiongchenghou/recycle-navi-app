// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import CounterIpadBypassDialog from './CounterIpadBypassDialog';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

const open = (variant: 'session' | 'slip' = 'session', onSubmit = vi.fn(async () => {})) => {
  const onClose = vi.fn();
  render(<CounterIpadBypassDialog variant={variant} onSubmit={onSubmit} onClose={onClose} />);
  return { onSubmit, onClose };
};
const record = () => screen.getByTestId('counter-ipad-record') as HTMLButtonElement;

describe('「iPad が使えないので署名なしで進める」の窓', () => {
  it('理由は 2 つだけ・未選択の間は記録できない', () => {
    open();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByLabelText('iPad が使えない（故障・電池切れ）')).toBeTruthy();
    expect(record().disabled).toBe(true);
  });

  it('iPad が使えない を選べば備考なしで記録できる。送るのは理由と前後を除いた備考', async () => {
    const { onSubmit } = open();
    fireEvent.click(screen.getByLabelText('iPad が使えない（故障・電池切れ）'));
    fireEvent.change(screen.getByTestId('counter-ipad-note'), { target: { value: '  電池切れ  ' } });
    expect(record().disabled).toBe(false);
    fireEvent.click(record());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('IPAD_UNAVAILABLE', '電池切れ'));
  });

  it('「その他」は備考が無いと記録できず理由を言う。200 字を超えても記録できない', () => {
    open();
    fireEvent.click(screen.getByLabelText('その他（備考が必要です）'));
    expect(record().disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('備考を書いてください');
    fireEvent.change(screen.getByTestId('counter-ipad-note'), { target: { value: 'あ'.repeat(201) } });
    expect(record().disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('200 字');
    fireEvent.change(screen.getByTestId('counter-ipad-note'), { target: { value: 'タブレットが起動しない' } });
    expect(record().disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('🔴 押す前に「法定台帳は要対応のまま」と対象の範囲を言う（提示済みにはならない）', () => {
    open();
    const legal = screen.getByTestId('counter-ipad-legal').textContent ?? '';
    expect(legal).toContain('要対応');
    for (const w of ['1 万円以上', '電線', '室外機', 'ヒートポンプ', 'グレーチング', 'バイク', '銅']) expect(legal).toContain(w);
    expect(legal).toContain('金額・税・署名の保存は変わりません');
  });

  it('記録の残り方を言い分ける: 受付から＝受付と監査ログ／受付なし＝伝票の監査ログだけ', () => {
    open('session');
    expect(screen.getByTestId('counter-ipad-audit').textContent).toContain('受付に残り');
    cleanup();
    open('slip');
    expect(screen.getByTestId('counter-ipad-audit').textContent).toBe('記録は伝票の監査ログに残ります。');
  });

  it('二重に押しても 1 回だけ送る（処理中は押せない）', async () => {
    let release!: () => void;
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    open('session', onSubmit);
    fireEvent.click(screen.getByLabelText('iPad が使えない（故障・電池切れ）'));
    fireEvent.click(record());
    fireEvent.click(record());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(record().disabled).toBe(true);
    release();
    await waitFor(() => expect(record().disabled).toBe(false));
  });

  it.each([
    ['zh-CN', '记录并不签名继续', '要处理'],
    ['en-US', 'Record and continue without a signature', 'Action needed'],
  ] as const)('%s でも出る（法定台帳の注記を含む）', (locale, recordLabel, legalWord) => {
    useLayoutStore.setState({ locale });
    open();
    expect(screen.getByTestId('counter-ipad-record').textContent).toBe(recordLabel);
    expect(screen.getByTestId('counter-ipad-legal').textContent).toContain(locale === 'zh-CN' ? '需处理' : legalWord);
  });
});
