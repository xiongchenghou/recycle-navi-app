// @vitest-environment jsdom
//
// 小札そのものの描画と操作。「出すか出さないか」の判断は
// utils/transitionalDeduction.test.ts が固定しているので、ここで見るのは
// 「決まった顔が、押せる形・読める文言で出るか」と「押したとき何が起きるか」だけ。

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import SlipDeductionChip from './SlipDeductionChip';
import { useLayoutStore } from '../stores/useLayoutStore';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

const AVAILABLE = { tone: 'available' as const, cut: 2635, rate: 80 };
const APPLIED = { tone: 'applied' as const, cut: 2635, rate: 80 };
const LOCKED = { tone: 'locked' as const, cut: 2635, rate: 80 };

describe('差し引きの小札', () => {
  it('まだ引いていないときは「引ける額」を名乗る', () => {
    render(<SlipDeductionChip face={AVAILABLE} onChange={() => {}} />);
    expect(screen.getByRole('button').textContent).toContain('2,635');
    expect(screen.getByRole('button').textContent).toContain('引ける');
  });

  it('🔴 固まっていたら押せない。理由も名乗る（灰色にするだけでは出口が無い）', () => {
    const onChange = vi.fn();
    render(<SlipDeductionChip face={LOCKED} onChange={onChange} />);
    const btn = screen.getByRole('button');
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(btn.getAttribute('title')).toContain('作廃');
    fireEvent.click(btn);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('押すと理由の面が開き、もう一度押すと閉じる', () => {
    render(<SlipDeductionChip face={AVAILABLE} onChange={() => {}} />);
    const btn = screen.getByRole('button', { name: /情報未提供/ });
    fireEvent.click(btn);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(btn);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('🔴 客の側の理由を選ぶと、そのまま「引く」へ倒れる（裁定 44-3）', () => {
    const onChange = vi.fn();
    render(<SlipDeductionChip face={AVAILABLE} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /情報未提供/ }));
    fireEvent.click(screen.getByText('お客様が拒否された'));
    expect(onChange).toHaveBeenCalledWith({ reason: 'CUSTOMER_REFUSED', applied: true });
  });

  it('🔴 当店の都合を選ぶと引かない（会社が負担する・裁定 44-3）', () => {
    const onChange = vi.fn();
    render(<SlipDeductionChip face={AVAILABLE} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /情報未提供/ }));
    fireEvent.click(screen.getByText('立て込んでいた'));
    expect(onChange).toHaveBeenCalledWith({ reason: 'SHOP_BUSY', applied: false });
  });

  it('切替はそのまま押したか押していないかを渡す（機械が決めない）', () => {
    const onChange = vi.fn();
    render(<SlipDeductionChip face={APPLIED} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /情報未提供/ }));
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenCalledWith({ applied: false });
  });

  it('選んである理由が面の上で分かる', () => {
    render(<SlipDeductionChip face={APPLIED} reason="NO_ID_ON_HAND" onChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /情報未提供/ }));
    const picked = screen.getByText('本人確認書類の持ち合わせが無い').closest('button')!;
    expect(picked.getAttribute('aria-pressed')).toBe('true');
  });

  it('🔴 変換中の Escape では閉じない（ひとことが打てなくなる）', () => {
    render(<SlipDeductionChip face={AVAILABLE} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /情報未提供/ }));
    const note = screen.getByPlaceholderText(/ひとこと/);
    fireEvent.compositionStart(note);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.compositionEnd(note);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('画面の言語で出る（中文の画面に日本語だけを出さない）', () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<SlipDeductionChip face={AVAILABLE} onChange={() => {}} />);
    expect(screen.getByRole('button').textContent).toContain('未提供信息');
  });
});
