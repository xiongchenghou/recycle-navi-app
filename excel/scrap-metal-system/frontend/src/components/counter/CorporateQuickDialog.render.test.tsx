// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const requirements = vi.hoisted(() => vi.fn());
const record = vi.hoisted(() => vi.fn());
const translate = vi.hoisted(() => (key: string) => key);
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: translate }) }));
vi.mock('../../api/counterVisit', () => ({ quickRequirements: requirements, recordVisitVerification: record }));
import CorporateQuickDialog from './CorporateQuickDialog';
const props = { customerId: 38, companyName: 'テスト会社', companyAddress: 'テスト住所', plateNo: '1847',
  pcTabKey: 'tab-test', operatorName: 'テスト操作員', items: [{ productId: 7, amount: 5000 }], onClose: vi.fn() };
beforeEach(() => { requirements.mockReset(); record.mockReset().mockResolvedValue('verified-current'); });
afterEach(cleanup);
async function ready() { await waitFor(() => expect((screen.getByRole('button', { name: 'counterQuick.send' }) as HTMLButtonElement).disabled).toBe(false)); }
function complete() {
  for (const title of ['counterQuick.companyFact', 'counterQuick.recipientFact']) {
    const fields = within(screen.getByText(title).closest('fieldset')!);
    fireEvent.change(fields.getByLabelText('counterQuick.subjectName'), { target: { value: title.includes('company') ? 'テスト会社' : 'テスト受取人' } });
    fireEvent.change(fields.getByLabelText('counterQuick.subjectAddress'), { target: { value: 'テスト住所' } });
    fireEvent.change(fields.getByLabelText('counterQuick.actualTime'), { target: { value: '2026-09-30T17:00' } });
    fireEvent.change(fields.getByLabelText('counterQuick.paperLocation'), { target: { value: '保管棚A' } });
    fireEvent.change(fields.getByLabelText('counterQuick.paperNumber'), { target: { value: '紙控えTEST' } });
    fireEvent.click(fields.getByLabelText('counterQuick.copyComplete'));
    fireEvent.click(fields.getByLabelText('counterQuick.confirmActual'));
  }
}
function submit() { fireEvent.submit(screen.getByRole('button', { name: 'counterQuick.send' }).closest('form')!); }
describe('今回法人快速の事実確認', () => {
  it('対象外は個人事実を要求せず、署名受付だけを送る', async () => {
    requirements.mockResolvedValue({ status: 'NOT_REQUIRED', theftApplicable: false, antiqueApplicable: false });
    const send = vi.fn().mockResolvedValue(undefined); render(<CorporateQuickDialog {...props} onSend={send} />);
    await ready(); expect(screen.queryByText('counterQuick.recipientFact')).toBeNull(); submit();
    await waitFor(() => expect(send).toHaveBeenCalledWith(undefined)); expect(record).not.toHaveBeenCalled();
  });
  it('品目不明は署名を免除として扱わず送信を止める', async () => {
    requirements.mockResolvedValue({ status: 'PENDING', theftApplicable: false, antiqueApplicable: false });
    const send = vi.fn(); render(<CorporateQuickDialog {...props} onSend={send} />);
    await screen.findByText('counterQuick.itemsPending'); submit(); expect(send).not.toHaveBeenCalled(); expect(record).not.toHaveBeenCalled();
  });
  it('対象取引の未入力を確定済みとして捏造しない', async () => {
    requirements.mockResolvedValue({ status: 'REQUIRED', theftApplicable: false, antiqueApplicable: true });
    const send = vi.fn(); render(<CorporateQuickDialog {...props} onSend={send} />);
    await ready(); submit(); await screen.findByText('counterQuick.completeFacts'); expect(record).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  });
  it('実際の二者事実を別々に記録し、再送では同じ今回核验IDを再利用する', async () => {
    requirements.mockResolvedValue({ status: 'REQUIRED', theftApplicable: false, antiqueApplicable: true });
    const send = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    render(<CorporateQuickDialog {...props} onSend={send} />); await ready(); complete(); submit();
    await screen.findByText('offline'); submit(); await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(record).toHaveBeenCalledOnce();
    expect(record.mock.calls[0][0]).toMatchObject({ customerId: 38, plateNo: '1847', company: { subjectName: 'テスト会社', verifiedAt: '2026-09-30T17:00', outcome: 'CONFIRMED' }, recipient: { subjectName: 'テスト受取人', evidence: { copyComplete: true, paperRecordNo: '紙控えTEST' } } });
    expect(send.mock.calls).toEqual([['verified-current'], ['verified-current']]);
  });
  it('金属盗難法対象では本日提示と有効期限の実際確認がなければ止める', async () => {
    requirements.mockResolvedValue({ status: 'REQUIRED', theftApplicable: true, antiqueApplicable: false });
    const send = vi.fn(); render(<CorporateQuickDialog {...props} onSend={send} />); await ready(); complete(); submit();
    await screen.findByText('counterQuick.presentedRequired'); expect(record).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  });
  it('外観: 公司と車号は別々のラベル付き格子、対象外は緑の結論ブロック＋OCR 流れの行＋記録の表単は出さない', async () => {
    requirements.mockResolvedValue({ status: 'NOT_REQUIRED', theftApplicable: false, antiqueApplicable: false });
    render(<CorporateQuickDialog {...props} onSend={vi.fn()} />); await ready();
    const who = within(screen.getByTestId('quick-who'));
    expect(who.getByText('counterQuick.company').parentElement!.textContent).toContain('テスト会社');
    expect(who.getByText('counterQuick.plate').parentElement!.textContent).toContain('1847');
    expect(within(screen.getByTestId('quick-not-required')).getByText('counterQuick.okTitle')).toBeTruthy();
    const flow = screen.getByTestId('quick-flow').textContent!;
    expect(flow.indexOf('counterQuick.flowCompanyPlate')).toBeLessThan(flow.indexOf('counterQuick.flowSign'));
    expect(flow.indexOf('counterQuick.flowSign')).toBeLessThan(flow.indexOf('counterQuick.flowConfirm'));
    expect(screen.queryByTestId('quick-required')).toBeNull(); expect(document.querySelector('fieldset')).toBeNull();
    expect(screen.getByRole('dialog').className).toContain('max-w-[560px]');
  });
  it('外観: 記録が必要な取引は琥珀の見出し＋該当する理由だけを出し、表単の幅は広いまま', async () => {
    requirements.mockResolvedValue({ status: 'REQUIRED', theftApplicable: true, antiqueApplicable: false });
    render(<CorporateQuickDialog {...props} onSend={vi.fn()} />); await ready();
    const block = within(screen.getByTestId('quick-required'));
    expect(block.getByText('counterQuick.reqTitle')).toBeTruthy(); expect(block.getByText('counterQuick.reasonTheft')).toBeTruthy();
    expect(block.queryByText('counterQuick.reasonAntique')).toBeNull();
    expect(document.querySelectorAll('fieldset')).toHaveLength(2); expect(screen.getByRole('dialog').className).toContain('max-w-4xl');
  });
  it('外観: 品目未定は赤い誤りではなく琥珀の案内で、送信は従来どおり止まる', async () => {
    requirements.mockResolvedValue({ status: 'PENDING', theftApplicable: false, antiqueApplicable: false });
    render(<CorporateQuickDialog {...props} onSend={vi.fn()} />);
    const note = await screen.findByTestId('quick-pending');
    expect(note.className).toContain('amber'); expect(note.className).not.toContain('red');
    expect((screen.getByRole('button', { name: 'counterQuick.send' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
