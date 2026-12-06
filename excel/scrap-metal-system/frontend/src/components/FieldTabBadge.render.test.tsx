// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import FieldTabBadge, { FieldTabChip } from './FieldTabBadge';

import { useLayoutStore } from '../stores/useLayoutStore';
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

describe('FieldTabBadge', () => {
  it('外場が来場を削除した標签は「外場で削除」と出し、入力は残るという説明を title に持つ', () => {
    const { container } = render(<FieldTabBadge field={{ workId: 'w', shiftId: 's', discardedAt: 1 }} />);
    const badge = container.querySelector('[data-field-discarded]')!;
    expect(badge).not.toBeNull();
    expect(badge.getAttribute('title')).toBeTruthy();
    expect(screen.queryByText('外場から更新')).toBeNull();
  });

  it('平常時は状態札を出さない（「外場」の印は FieldTabChip が持つ）', () => {
    const { container } = render(<FieldTabBadge field={{ workId: 'w', shiftId: 's' }} />);
    expect(container.querySelector('[data-field-badge]')).toBeNull();
  });

  it('車牌の食い違いは赤い「外場!」札（件数は title）', () => {
    const { container } = render(<FieldTabBadge field={{ workId: 'w', shiftId: 's', conflicts: 2 }} />);
    const b = container.querySelector('[data-field-conflict]')!;
    expect(b.textContent).toBe('外場!');
    expect(b.getAttribute('title')).toContain('2');
  });

  it('🔴 内場が戻した間は橙「外場で再計量中」、外場が直して送り直したら緑「外場から再受信」、印刷後はどちらも出さない', () => {
    const { container, rerender } = render(<FieldTabBadge field={{ workId: 'w', shiftId: 's', returnedAt: 1 }} slipStatus="INPUTTING" />);
    expect(container.querySelector('[data-field-returned]')!.textContent).toBe('外場で再計量中');
    expect(container.querySelector('[data-field-resent]')).toBeNull();
    rerender(<FieldTabBadge field={{ workId: 'w', shiftId: 's', resentAt: 2 }} slipStatus="INPUTTING" />);
    expect(container.querySelector('[data-field-resent]')!.textContent).toBe('外場から再受信');
    expect(container.querySelector('[data-field-returned]')).toBeNull();
    rerender(<FieldTabBadge field={{ workId: 'w', shiftId: 's', resentAt: 2 }} slipStatus="PRINTED" />);
    expect(container.querySelector('[data-field-badge]')).toBeNull();
  });

  it('FieldTabChip は黄色い「外場」札', () => {
    const { container } = render(<FieldTabChip />);
    expect(container.querySelector('[data-field-chip]')!.textContent).toBe('外場');
  });

  it('🔴 戻し中に取り消しが届かない: 赤い「外場につながりません」（外場が終わっていたら「外場が終了しています」）', () => {
    const { container, rerender } = render(<FieldTabBadge field={{ workId: 'w', shiftId: 's', returnedAt: 1, cancelReturnFailed: { at: 2, ended: false } }} slipStatus="SAVED" />);
    expect(container.querySelector('[data-field-stuck]')!.textContent).toBe('外場につながりません');
    expect(container.querySelector('[data-field-returned]')).toBeNull();
    rerender(<FieldTabBadge field={{ workId: 'w', shiftId: 's', returnedAt: 1, cancelReturnFailed: { at: 2, ended: true } }} slipStatus="SAVED" />);
    expect(container.querySelector('[data-field-stuck]')!.textContent).toBe('外場が終了しています');
  });

  it('🔴 戻し中に強制印刷して未通知: 赤い「強制印刷・外場へ未通知」。伝わったら消える', () => {
    const { container, rerender } = render(<FieldTabBadge field={{ workId: 'w', shiftId: 's', returnedAt: 1, forcedWhileReturnedAt: 3 }} slipStatus="PRINTED" />);
    expect(container.querySelector('[data-field-forced-pending]')!.textContent).toBe('強制印刷・外場へ未通知');
    rerender(<FieldTabBadge field={{ workId: 'w', shiftId: 's', returnedAt: null, printedAt: 4, forcedWhileReturnedAt: 3 }} slipStatus="PRINTED" />);
    expect(container.querySelector('[data-field-badge]')).toBeNull();
  });
});

