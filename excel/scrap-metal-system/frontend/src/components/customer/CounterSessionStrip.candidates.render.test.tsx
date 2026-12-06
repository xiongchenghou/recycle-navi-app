// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

let identityResolution: string | null = null;
let sessionOverrides: Record<string, unknown> = {};
vi.mock('../../api/counter', () => ({
  cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  getCounterSession: vi.fn(async () => ({
    id: 's1', status: 'COMPLETED', step: 'DONE', signedAt: '2026-09-29T10:00:00', submittedJson: '{}', identityResolution, ...sessionOverrides,
  })),
  getCounterSignature: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
const invalidateImage = vi.hoisted(() => vi.fn());
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: (id: number | null) => id ? 'data:image/png;base64,合成' : null, invalidateCounterIdThumbCache: invalidateImage }));
const customers: Record<number, { id: number; name: string; plateNo: string; address: string | null }> = {
  11: { id: 11, name: '架空 太郎', plateNo: '1234', address: '架空県架空市1-1' },
  22: { id: 22, name: '架空 太郎', plateNo: '', address: null },
};
vi.mock('../../api/customers', () => ({
  customerApi: {
    getById: vi.fn(async (id: number) => {
      if (!customers[id]) throw new Error('404');
      return { data: customers[id] };
    }),
  },
}));

import CounterSessionStrip from './CounterSessionStrip';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); identityResolution = null; sessionOverrides = {}; });

describe('同源証明書の帰属確認: 手選び済みの旧客を一度明示確認する', () => {
  function blocked(ids: number[] = [11]) {
    sessionOverrides = { status: 'IN_PROGRESS', step: 'PROFILE', signedAt: null, intakeId: 55, mode: 'PURCHASE', receptionMode: 'STANDARD' };
    identityResolution = ambiguous([11, 22], { pickedCustomerId: 11, operatorChoiceCandidateIds: ids,
      documentResolution: { state: 'NEEDS_CHOICE', intakeId: 55, intakeSha256: 'a'.repeat(64), reason: '今回の帰属確認が必要' } });
  }
  it('選択中の同じ旧客も確認可能で、通常選択を呼ばず本次の受付を渡す', async () => {
    blocked(); const confirm = vi.fn().mockResolvedValue(undefined); const ordinary = vi.fn();
    render(<CounterSessionStrip sessionId="s1" who="架空" onCollected={vi.fn()} onDismiss={vi.fn()}
      compact onPickCandidate={ordinary} onConfirmDocumentCandidate={confirm} selectedCustomerId={11} />);
    const button = await screen.findByTestId('counter-strip-document-candidate');
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('counter-strip-identity').textContent).toContain('今回の帰属確認が必要');
    expect(screen.queryByTestId('counter-strip-candidates')).toBeNull();
    fireEvent.click(button);
    expect(invalidateImage).toHaveBeenCalledWith(55);
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('counter-document-choice-confirm'));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ id: 11 }), expect.objectContaining({ id: 's1', intakeId: 55 })));
    expect(ordinary).not.toHaveBeenCalled();
  });
  it.each(['empty', 'other-intake', 'signed', 'finished', 'management'])('%sなら本次の帰属確認を出さない', async condition => {
    blocked(condition === 'empty' ? [] : [11]);
    if (condition === 'other-intake') sessionOverrides.intakeId = 56;
    if (condition === 'signed') sessionOverrides.signedAt = '2026-10-03T10:00:00';
    render(<CounterSessionStrip sessionId="s1" who="架空" onCollected={vi.fn()} onDismiss={vi.fn()}
      onPickCandidate={vi.fn()} onConfirmDocumentCandidate={vi.fn()} selectedCustomerId={11}
      slipFinished={condition === 'finished'} managementOnly={condition === 'management'} />);
    await waitFor(() => expect(screen.getByTestId('counter-strip-title')).toBeTruthy());
    expect(screen.queryByTestId('counter-strip-document-candidate')).toBeNull();
    if (condition === 'empty') expect(screen.getByTestId('counter-strip-document-no-eligible').textContent).toContain('氏名・生年月日');
  });
});

const ambiguous = (candidates: number[], extra: Record<string, unknown> = {}) => JSON.stringify({
  outcome: 'AMBIGUOUS', candidates, hints: [], reason: '証明書で当たる控えが複数ある', ...extra,
});
const strip = (onPickCandidate = vi.fn(), selectedCustomerId: number | null = null) => {
  render(<CounterSessionStrip sessionId="s1" who="架空" onCollected={vi.fn()} onDismiss={vi.fn()}
    onPickCandidate={onPickCandidate} selectedCustomerId={selectedCustomerId} />);
  return onPickCandidate;
};

/**
 * 大王 2026-09-29「已存为草稿…证件与客户的匹配尚未确认…好多好多客户都是这样…我怎么处理啊」。
 * 帯は「候補が 2 人います。どなたか選んでください」と言うのに、その 2 人を画面のどこにも出していなかった。
 */
describe('受付条: 証明書で複数に当たったら候補を並べて選ばせる', () => {
  it('🔴 候補の顧客を名前・番号・住所つきで並べ、押すと親の顧客選択へ渡す', async () => {
    identityResolution = ambiguous([11, 22]);
    const pick = strip();
    const buttons = await screen.findAllByTestId('counter-strip-candidate');
    expect(buttons.map((b) => b.getAttribute('data-customer-id'))).toEqual(['11', '22']);
    expect(buttons[0].textContent).toContain('No.11');
    expect(buttons[0].textContent).toContain('架空県架空市1-1');
    expect(buttons[1].textContent).toContain('住所なし');
    fireEvent.click(buttons[1]);
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ id: 22 }));
  });

  it('いま選ばれている候補は「選択中」で押せない', async () => {
    identityResolution = ambiguous([11, 22]);
    strip(vi.fn(), 11);
    // Q-20261008-11: 選び終えたら 1 行に畳む。「選び直す」で候補を開くと、選択中の物は押せない
    expect((await screen.findByTestId('counter-strip-candidates-collapsed')).textContent).toContain('No.11');
    fireEvent.click(screen.getByTestId('counter-strip-candidates-change'));
    const [first, second] = await screen.findAllByTestId('counter-strip-candidate');
    expect(first.getAttribute('aria-pressed')).toBe('true');
    expect((first as HTMLButtonElement).disabled).toBe(true);
    expect((second as HTMLButtonElement).disabled).toBe(false);
  });

  /* A 審: 受付条が identityBanner へ t を渡す一行が、中国語の画面に日本語を出さない唯一の線。これを外すと日本語に戻る */
  it('中国語の画面では横幅が中国語で出て、日本語の固定文は出ない（t が identityBanner へ渡る）', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    identityResolution = JSON.stringify({ outcome: 'NOT_FOUND', candidates: [], hints: [11], reason: 'r' });
    strip();
    const banner = await screen.findByTestId('counter-strip-identity');
    expect(banner.textContent).toContain('以前的客户');
    expect(banner.textContent).not.toMatch(/以前のお客様|同じ方/u);
  });

  it('引けなかった候補は番号で言い、顧客欄で探すよう促す', async () => {
    identityResolution = ambiguous([11, 99]);
    strip();
    expect((await screen.findByTestId('counter-strip-candidates-failed')).textContent).toContain('99');
    expect(screen.getAllByTestId('counter-strip-candidate')).toHaveLength(1);
  });

  it('陰性対照: 一意に当たった（ONE）・手選び（picked）の受付では並べない', async () => {
    identityResolution = JSON.stringify({ outcome: 'ONE', customerId: 11, candidates: [], hints: [], reason: 'x' });
    strip();
    await waitFor(() => expect(screen.getByTestId('counter-strip-identity')).toBeTruthy());
    expect(screen.queryByTestId('counter-strip-candidates')).toBeNull();
    cleanup();
    identityResolution = ambiguous([11, 22], { pickedCustomerId: 11 });
    strip();
    await waitFor(() => expect(screen.getByTestId('counter-strip-title')).toBeTruthy());
    expect(screen.queryByTestId('counter-strip-candidates')).toBeNull();
  });
});

describe('受付条: 同じ車号の以前のお客様（姓だけ・証明書未登録）を並べる（大王 2026-09-29）', () => {
  const legacy = (hints: number[]) => JSON.stringify({ outcome: 'NOT_FOUND', candidates: [], hints, reason: 'x' });

  it('🔴 以前のお客様を並べ、押せば選ぶ。「別の方（新規登録）」も押せる', async () => {
    identityResolution = legacy([11]);
    const pick = vi.fn();
    const decline = vi.fn();
    render(<CounterSessionStrip sessionId="s1" who="架空" onCollected={vi.fn()} onDismiss={vi.fn()}
      onPickCandidate={pick} onDeclineLegacy={decline} />);
    const [button] = await screen.findAllByTestId('counter-strip-candidate');
    expect(screen.getByTestId('counter-strip-legacy')).toBeTruthy();
    fireEvent.click(button);
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ id: 11 }));
    fireEvent.click(screen.getByTestId('counter-strip-legacy-decline'));
    expect(decline).toHaveBeenCalled();
  });

  it('「別の方」を押した後は並べない', async () => {
    identityResolution = legacy([11]);
    render(<CounterSessionStrip sessionId="s1" who="架空" onCollected={vi.fn()} onDismiss={vi.fn()}
      onPickCandidate={vi.fn()} onDeclineLegacy={vi.fn()} legacyDeclined />);
    await waitFor(() => expect(screen.getByTestId('counter-strip-identity')).toBeTruthy());
    expect(screen.queryByTestId('counter-strip-legacy')).toBeNull();
  });
});
