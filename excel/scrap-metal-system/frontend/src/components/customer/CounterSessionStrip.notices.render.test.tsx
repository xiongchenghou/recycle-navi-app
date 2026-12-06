// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';

/** OCR 平板 v3.2 T3a（草稿 第六節 PC 受付条 ⑤⑥）: 帯の一行の知らせと、押した先（既存の道）。🔴 実画面と同じ compact で描く（畳まれて隠れていた） */
const state = vi.hoisted(() => ({ session: {} as Record<string, unknown>, register: vi.fn(), waive: vi.fn() }));
vi.mock('../../api/counter', () => ({
  cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  recordIpadUnavailable: vi.fn(), transcribeCounterOperatorDeclaration: vi.fn(),
  recordCounterContactWaiver: (...a: unknown[]) => state.waive(...a),
  registerCounterDeclaredAddress: (...a: unknown[]) => state.register(...a),
  getCounterContactInfo: vi.fn(async () => ({ customerId: 7, declared: { name: '架空 太郎', address: '', phone: '' }, correction: null,
    master: { id: 7, name: '架空 太郎', address: '旧住所', phone: '' } })),
  postCounterContactCorrection: vi.fn(),
  getCounterSession: vi.fn(async () => state.session),
  getCounterSignature: vi.fn(async () => null),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

import CounterSessionStrip from './CounterSessionStrip';

const base = { id: 's1', step: 'PROFILE', status: 'IN_PROGRESS', signedAt: null, collectedAt: null, intakeId: null };
function mount(session: Record<string, unknown>, extra: { masterAddressBlank?: boolean; onPickIdExit?: (r: string) => Promise<void>;
  onAddressRegistered?: (a: string) => void; onResendAfterNotMe?: (mode: 'PICK' | 'NONE') => void } = {}) {
  state.session = { ...base, ...session };
  render(<CounterSessionStrip compact sessionId="s1" who="架空" onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()}
    slipFinished={false} onPickIdExit={extra.onPickIdExit as never} masterAddressBlank={extra.masterAddressBlank}
    onAddressRegistered={extra.onAddressRegistered} onResendAfterNotMe={extra.onResendAfterNotMe} />);
}
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); vi.clearAllMocks(); state.waive = vi.fn(async () => undefined); state.register = vi.fn(async () => ({ address: '神奈川県架空市5-5-5' })); });
afterEach(cleanup);

describe('⑤ お客様が手で名前を書いている', () => {
  it('🔴 一行で知らせ、「操作員が手で入力する」は既存の代理入力の道（OPERATOR_INPUT）を選ぶ', async () => {
    const pick = vi.fn(async () => undefined);
    mount({ displayJson: '{"idExitRoute":"CUSTOMER_INPUT"}', submittedJson: '{"declared":{}}' }, { onPickIdExit: pick });
    const notice = await screen.findByTestId('counter-strip-notice-name-pending');
    expect(notice.textContent).toContain('まだ書かれていません');
    fireEvent.click(screen.getByTestId('counter-strip-notice-name-pending-action'));
    await waitFor(() => expect(pick).toHaveBeenCalledWith('OPERATOR_INPUT'));
  });
});

describe('③ お客様が「証明書がない」を押した（T3b）', () => {
  it('🔴 一行で知らせ、「進め方を選ぶ」で今までの 4 つの道の窓を開く（客は道を選ばない）', async () => {
    mount({ idExitRequestedAt: '2026-10-12T10:00:00' }, { onPickIdExit: vi.fn(async () => undefined) });
    const notice = await screen.findByTestId('counter-strip-notice-id-exit-requested');
    expect(notice.textContent).toContain('証明書がない');
    fireEvent.click(screen.getByTestId('counter-strip-notice-id-exit-requested-action'));
    expect(await screen.findByTestId('counter-idexit-customer')).toBeTruthy();
    expect(screen.getByTestId('counter-idexit-operator')).toBeTruthy();
  });
});

describe('⑥ お客様が住所を書いた・主档は空', () => {
  it('🔴 住所を見せて「顧客マスタに登録する」→ 押した保存で登録し、伝票の住所へも知らせる', async () => {
    const registered = vi.fn();
    mount({ displayJson: '{}', submittedJson: '{"declared":{"name":"架空 太郎","address":"神奈川県架空市5-5-5","edited":{"address":true}}}' },
      { masterAddressBlank: true, onAddressRegistered: registered });
    const notice = await screen.findByTestId('counter-strip-notice-address-written');
    expect(notice.textContent).toContain('神奈川県架空市5-5-5');
    fireEvent.click(screen.getByTestId('counter-strip-notice-address-written-action'));
    await waitFor(() => expect(state.register).toHaveBeenCalledWith('s1'));
    await waitFor(() => expect(registered).toHaveBeenCalledWith('神奈川県架空市5-5-5'));
  });

  it('主档に住所があれば出さない（勝手に上書きの入口を作らない）', async () => {
    mount({ displayJson: '{}', submittedJson: '{"declared":{"address":"神奈川県架空市5-5-5","edited":{"address":true}}}' }, { masterAddressBlank: false });
    await screen.findByTestId('counter-strip');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('counter-strip-notice-address-written')).toBeNull();
  });
});

describe('② お客様が「私ではありません」を押した', () => {
  it('🔴 見せていた名前と「この受付は終了・読み取り結果は残っています」、送り直しの 2 つの出口', async () => {
    const resend = vi.fn();
    mount({ status: 'CANCELLED', cancelReason: 'NOT_ME', displayJson: '{"name":"架空 太郎"}' }, { onResendAfterNotMe: resend });
    const notice = await screen.findByTestId('counter-strip-notice-not-me');
    expect(notice.textContent).toContain('架空 太郎');
    fireEvent.click(screen.getByTestId('counter-strip-notice-not-me-pick'));
    expect(resend).toHaveBeenLastCalledWith('PICK');
    fireEvent.click(screen.getByTestId('counter-strip-notice-not-me-none'));
    expect(resend).toHaveBeenLastCalledWith('NONE');
  });

  it('🔴 PC の受付行に display は無い —— 名前は伝票のお客様名（平板へ渡した名前）。帯の宛名（who）は車号のことがあるので使わない', async () => {
    state.session = { ...base, status: 'CANCELLED', cancelReason: 'NOT_ME' };
    render(<CounterSessionStrip compact sessionId="s1" who="7733" shownName="架空 太郎" onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()} slipFinished={false} />);
    expect((await screen.findByTestId('counter-strip-notice-not-me')).textContent).toContain('架空 太郎');
    cleanup();
    render(<CounterSessionStrip compact sessionId="s1" who="7733" shownName="" onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()} slipFinished={false} />);
    expect((await screen.findByTestId('counter-strip-notice-not-me')).textContent).not.toContain('7733');
  });
});

describe('🔴 区（zoneLayout・PC の客人確認区）では知らせを主釦が担う（区に文字の枠は置かない・大王 10-08）', () => {
  it('知らせがあれば主釦が短い字で出て、押せば知らせの文と出口が開く', async () => {
    state.session = { ...base, displayJson: '{}', submittedJson: '{"declared":{"name":"架空 太郎","address":"","phone":"","skipped":{"address":"t","phone":"t"}}}' };
    const host = document.createElement('div');
    document.body.appendChild(host);
    render(<CounterSessionStrip compact zoneLayout primaryHost={host} actionsHost={null} onStatusText={vi.fn()} sessionId="s1" who="架空" shownName="架空 太郎"
      onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()} slipFinished={false} />);
    const primary = await screen.findByTestId('counter-strip-details-open');
    expect(host.contains(primary)).toBe(true);
    expect(primary.textContent).toContain('住所・電話なし');
    fireEvent.click(primary);
    expect((await screen.findByTestId('counter-strip-notice-skipped')).textContent).toContain('このまま印刷できます');
    expect(screen.getByTestId('counter-strip-notice-skipped-action')).toBeTruthy();
    host.remove();
  });
  it('知らせが無ければ主釦は出ない（進行中の知らせは出さない従来どおり）', async () => {
    state.session = { ...base, displayJson: '{}', submittedJson: '{"declared":{"name":"架空 太郎","address":"住所","phone":"090"}}' };
    const host = document.createElement('div');
    document.body.appendChild(host);
    render(<CounterSessionStrip compact zoneLayout primaryHost={host} actionsHost={null} onStatusText={vi.fn()} sessionId="s1" who="架空"
      onCollected={vi.fn()} onSessionRead={vi.fn()} onDismiss={vi.fn()} slipFinished={false} />);
    await screen.findByTestId('counter-strip');
    await new Promise(r => setTimeout(r, 30));
    expect(host.querySelector('[data-testid="counter-strip-details-open"]')).toBeNull();
    host.remove();
  });
});

describe('④ ご住所・お電話が未入力（お客様がとばした）', () => {
  it('🔴 一行で知らせ（印刷は止めない）、「操作員が手で入力する」で客户资料弹窗（大王 10-08 ⑦）を開く', async () => {
    mount({ displayJson: '{}', submittedJson: '{"declared":{"name":"架空 太郎","address":"","phone":"","skipped":{"address":"t","phone":"t"}}}' });
    const notice = await screen.findByTestId('counter-strip-notice-skipped');
    expect(notice.textContent).toContain('このまま印刷できます');
    fireEvent.click(screen.getByTestId('counter-strip-notice-skipped-action'));
    // 弹窗は ⑦（#667・A PASS）のもの。主档の住所を初期値に、保存で何が変わるかを併記する
    expect((await screen.findByTestId('counter-contact-address') as HTMLInputElement).value).toBe('旧住所');
  });
});

describe('🔴 本人確認が要る便: 電話・住所の放行（大王 10-11「电话必填…柜台在电脑上点『无电话』才放行」）', () => {
  it('平板が電話・住所で止まっていれば口を出し、押すと PHONE／ADDRESS を放行する', async () => {
    mount({ displayJson: '{}', submittedJson: JSON.stringify({ declared: { name: '根本 太郎', phone: '', address: '', contactPending: ['phone', 'address'] } }) });
    const row = await screen.findByTestId('counter-strip-notice-contact-pending');
    expect(row.textContent).toContain('電話番号と住所がまだ空');
    fireEvent.click(screen.getByTestId('counter-strip-release-phone'));
    await waitFor(() => expect(state.waive).toHaveBeenCalledWith('s1', 'PHONE'));
    fireEvent.click(screen.getByTestId('counter-strip-release-address'));
    await waitFor(() => expect(state.waive).toHaveBeenCalledWith('s1', 'ADDRESS'));
  });
  it('放行済みは「放行済み（誰）」だけ。口は出ない', async () => {
    mount({ displayJson: '{}', contactWaiver: { phone: { by: '四本松 里佳', at: '2026-10-11T12:00' } },
      submittedJson: JSON.stringify({ declared: { phone: '', skipped: { phone: '2026-10-11T12:00' }, contactPending: ['phone'] } }) });
    expect((await screen.findByTestId('counter-strip-notice-contact-released')).textContent).toContain('四本松 里佳');
    expect(screen.queryByTestId('counter-strip-release-phone')).toBeNull();
    expect(screen.queryByTestId('counter-strip-notice-skipped')).toBeNull();
  });
});

describe('🔴 OCR が氏名を読み違えた便: 係員が証明書と目視で照らす（2026-10-11 審査 P1）', () => {
  it('平板が氏名で止まっていれば申告の氏名を見せ、押すとその氏名で NAME を確かめる', async () => {
    mount({ displayJson: '{}', submittedJson: JSON.stringify({ declared: { name: '渡辺 太郎', phone: '09000000000', address: '架空県1', contactPending: ['name'] } }) });
    const row = await screen.findByTestId('counter-strip-notice-name-not-id');
    expect(row.textContent).toContain('渡辺 太郎');
    fireEvent.click(screen.getByTestId('counter-strip-confirm-name'));
    await waitFor(() => expect(state.waive).toHaveBeenCalledWith('s1', 'NAME', '渡辺 太郎'));
  });
  it('確かめた氏名のままなら「目視で確認済み（誰）」だけ。口は出ない', async () => {
    mount({ displayJson: '{}', contactWaiver: { name: { by: '四本松 里佳', at: '2026-10-11T12:00', name: '渡辺 太郎' } },
      submittedJson: JSON.stringify({ declared: { name: '渡辺 太郎', contactPending: ['name'] } }) });
    expect((await screen.findByTestId('counter-strip-notice-name-eye-checked')).textContent).toContain('四本松 里佳');
    expect(screen.queryByTestId('counter-strip-confirm-name')).toBeNull();
  });
});

describe('署名し直し中（D 草稿 2026-10-15 ①・#853 の続き）', () => {
  it('🔴 受付行の印（signatureRevision）で「前の署名は無効・いま OCR で署名し直し」を一行で出す', async () => {
    mount({ signatureRevision: { previousName: '架空 太郎', voidedAt: '2026-10-15T01:00:00' } });
    const notice = await screen.findByTestId('counter-strip-notice-resigning');
    expect(notice.textContent).toContain('OCR');
    expect(notice.textContent).toContain('署名');
  });
});
