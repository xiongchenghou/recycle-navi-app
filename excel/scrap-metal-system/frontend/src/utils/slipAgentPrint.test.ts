import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ status: vi.fn(), request: vi.fn(), read: vi.fn() }));
vi.mock('../api/idDocuments', () => ({ scannerAgentApi: { status: api.status } }));
vi.mock('../api/slips', () => ({ slipApi: { requestAgentPrint: api.request, getAgentPrint: api.read } }));
import { AgentPrintError, agentPrintOutcomeUnknown, printViaAgent, type PrintViaAgentOptions } from './slipAgentPrint';
const options = (): PrintViaAgentOptions => ({ reprint: false, requestKey: 'fixed', expectedDetailsRevision: 'rev-A',
  isCurrent: () => true, browserPrint: vi.fn().mockResolvedValue([77, 78]), onRoute: vi.fn() });
const job = (status: string) => ({ data: { jobId: 'job-A', status, slipIds: [77, 78], expiresAt: new Date(Date.now() + 180_000).toISOString() } });
beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); api.status.mockResolvedValue({ data: { online: true, slipPrintSupported: true } }); });
afterEach(() => { vi.useRealTimers(); });
describe('single agent/browser print path', () => {
  it('waits for ACCEPTED before returning and requests the complete group once', async () => {
    api.request.mockResolvedValue(job('REQUESTED')); api.read.mockResolvedValueOnce(job('CLAIMED')).mockResolvedValueOnce(job('ACCEPTED'));
    const o = options(); const run = printViaAgent(77, o); await vi.advanceTimersByTimeAsync(2000);
    expect(await run).toEqual({ route: 'agent', slipIds: [77, 78] });
    expect(api.request).toHaveBeenCalledExactlyOnceWith(77, { reprint: false, requestKey: 'fixed', expectedDetailsRevision: 'rev-A' });
    expect(o.browserPrint).not.toHaveBeenCalled(); expect(o.onRoute).toHaveBeenCalledWith('agent');
  });
  it.each([{ online: false }, { online: true, slipPrintSupported: false }])('explicit unavailable %o uses browser with notice', async status => {
    api.status.mockResolvedValue({ data: status }); const o = options();
    expect(await printViaAgent(77, o)).toEqual({ route: 'browser', slipIds: [77, 78] });
    expect(o.onRoute).toHaveBeenCalledWith('browser'); expect(api.request).not.toHaveBeenCalled();
  });
  it('① 状態が読めなければ依頼を作らずブラウザーで刷る（まだ何も送っていないので二重にならない・営業を止めない）', async () => {
    api.status.mockRejectedValue(new Error('network')); const o = options();
    await expect(printViaAgent(77, o)).resolves.toMatchObject({ route: 'browser' });
    expect(o.browserPrint).toHaveBeenCalledTimes(1); expect(api.request).not.toHaveBeenCalled();
    expect(o.onRoute).toHaveBeenCalledWith('browser');
  });
  it('① 離線と言われなくても「確かに使える」でなければ依頼を作らない（online/対応が欠けた応答）', async () => {
    api.status.mockResolvedValue({ data: { online: true } }); const o = options();
    await expect(printViaAgent(77, o)).resolves.toMatchObject({ route: 'browser' });
    expect(api.request).not.toHaveBeenCalled();
  });
  it('late agent status after tab/customer change cannot dispatch', async () => {
    const o = options(); o.isCurrent = () => false;
    await expect(printViaAgent(77, o)).rejects.toMatchObject({ kind: 'contextChanged' });
    expect(api.request).not.toHaveBeenCalled(); expect(o.browserPrint).not.toHaveBeenCalled();
  });
  it.each(['FAILED', 'EXPIRED'])('%s never auto retries or supplements with browser', async status => {
    api.request.mockResolvedValue(job(status)); const o = options();
    await expect(printViaAgent(77, o)).rejects.toMatchObject({ kind: status.toLowerCase() });
    expect(api.request).toHaveBeenCalledTimes(1); expect(o.browserPrint).not.toHaveBeenCalled();
  });
  it('registration result unknown never posts again or uses browser', async () => {
    api.request.mockRejectedValue(new Error('network')); const o = options();
    await expect(printViaAgent(77, o)).rejects.toMatchObject({ kind: 'unknownResult' });
    expect(api.request).toHaveBeenCalledTimes(1); expect(o.browserPrint).not.toHaveBeenCalled();
  });
  it('poll result unknown never posts again or uses browser', async () => {
    api.request.mockResolvedValue(job('CLAIMED')); api.read.mockRejectedValue(new Error('network'));
    const o = options(); const assertion = expect(printViaAgent(77, o)).rejects.toMatchObject({ kind: 'unknownResult' });
    await vi.advanceTimersByTimeAsync(1000); await assertion;
    expect(api.request).toHaveBeenCalledTimes(1); expect(o.browserPrint).not.toHaveBeenCalled();
  });
  it('bounded polling stops without retry or automatic browser printing', async () => {
    api.request.mockResolvedValue(job('CLAIMED')); api.read.mockResolvedValue(job('CLAIMED'));
    const o = options(); const assertion = expect(printViaAgent(77, o)).rejects.toMatchObject({ kind: 'unknownResult' });
    // 期限（180 秒）＋この PC の時計の進みを見込んだ猶予 15 秒
    await vi.advanceTimersByTimeAsync(195_000); await assertion;
    expect(api.request).toHaveBeenCalledTimes(1); expect(o.browserPrint).not.toHaveBeenCalled();
  });
  it('PRINT_AGENT_NOT_READY alone guarantees no queue and permits browser fallback', async () => {
    api.request.mockRejectedValue({ response: { status: 409, data: { code: 'PRINT_AGENT_NOT_READY' } } });
    const o = options();
    expect(await printViaAgent(77, o)).toEqual({ route: 'browser', slipIds: [77, 78] });
    expect(o.browserPrint).toHaveBeenCalledTimes(1);
  });
  it.each(['DETAILS_REVISION_CONFLICT', 'COUNTER_DETAILS_UNCONFIRMED'])('依頼を作る前の門 %s は「送っていない」と言い切る（出紙の確認窓を開かない）', async code => {
    api.request.mockRejectedValue({ response: { status: 409, data: { code } } }); const o = options();
    const error = await printViaAgent(77, o).catch(e => e);
    expect(error).toMatchObject({ kind: 'detailsPending' });
    expect(agentPrintOutcomeUnknown(error)).toBe(false);
    expect(o.browserPrint).not.toHaveBeenCalled(); expect(api.request).toHaveBeenCalledTimes(1);
  });
  it('409 でなければ同じ code でも「送っていない」と言い切らない', async () => {
    api.request.mockRejectedValue({ response: { status: 502, data: { code: 'DETAILS_REVISION_CONFLICT' } } });
    await expect(printViaAgent(77, options())).rejects.toMatchObject({ kind: 'unknownResult' });
  });
  it('印刷済みの依頼が走っている 409 は紙が出得るので「不明」のまま', async () => {
    api.request.mockRejectedValue({ response: { status: 409, data: { code: 'PRINT_ALREADY_PENDING' } } });
    await expect(printViaAgent(77, options())).rejects.toMatchObject({ kind: 'unknownResult' });
  });
  it.each([{}, { code: 'OTHER_CONFLICT' }])('ordinary 409 %o cannot supplement paper', async data => {
    api.request.mockRejectedValue({ response: { status: 409, data } }); const o = options();
    await expect(printViaAgent(77, o)).rejects.toMatchObject({ kind: 'unknownResult' });
    expect(o.browserPrint).not.toHaveBeenCalled();
  });
  it('a valid claimed lease can finish at 61 seconds rather than timing out at 60', async () => {
    api.request.mockResolvedValue(job('CLAIMED'));
    const waiting = job('CLAIMED'); api.read.mockResolvedValue(waiting);
    let settled = false; const run = printViaAgent(77, options()).then(value => { settled = true; return value; }, () => { settled = true; return null; });
    await vi.advanceTimersByTimeAsync(61_000); expect(settled).toBe(false);
    api.read.mockResolvedValue(job('ACCEPTED')); await vi.advanceTimersByTimeAsync(1000);
    expect(await run).toEqual({ route: 'agent', slipIds: [77, 78] });
  });

  it('claim renewal can extend the original expiry and polling follows the new lease', async () => {
    const original = { ...job('REQUESTED').data, expiresAt: new Date(Date.now() + 30000).toISOString() };
    const renewed = job('CLAIMED');
    api.request.mockResolvedValue({ data: original }); api.read.mockResolvedValue(renewed);
    let settled = false;
    const run = printViaAgent(77, options()).then(value => { settled = true; return value; }, () => { settled = true; return null; });
    await vi.advanceTimersByTimeAsync(31000); expect(settled).toBe(false);
    api.read.mockResolvedValue(job('ACCEPTED')); await vi.advanceTimersByTimeAsync(1000);
    expect(await run).toEqual({ route: 'agent', slipIds: [77, 78] });
  });

  it('expired cached lease is read from the original server job before deciding; ACCEPTED never reposts', async () => {
    const o = options(); o.existingJob = { jobId: 209, status: 'CLAIMED', slipIds: [77, 78],
      expiresAt: new Date(Date.now() - 1000).toISOString() };
    api.read.mockResolvedValue({ data: { ...o.existingJob, status: 'ACCEPTED' } });
    expect(await printViaAgent(77, o)).toEqual({ route: 'agent', slipIds: [77, 78] });
    expect(api.read).toHaveBeenCalledExactlyOnceWith(77, 209);
    expect(api.status).not.toHaveBeenCalled(); expect(api.request).not.toHaveBeenCalled();
    expect(o.browserPrint).not.toHaveBeenCalled();
  });
  it('cached ACCEPTED still validates server ownership and terminal state, without physical dispatch', async () => {
    const o = options(); o.existingJob = { jobId: 209, status: 'ACCEPTED', slipIds: [77, 78] };
    api.read.mockRejectedValue(new Error('read unavailable'));
    await expect(printViaAgent(77, o)).rejects.toMatchObject({ kind: 'unknownResult' });
    expect(api.request).not.toHaveBeenCalled(); expect(o.browserPrint).not.toHaveBeenCalled();
  });

});

/* Claude 審査 #433 B2: 紙が一枚も出ていないと確定した終わり方だけ、通常の印刷へ切り替える */
describe('never-sent jobs fall back to browser printing', () => {
  const ended = (status: string, printError: string) => ({ data: { ...job(status).data, printError } });

  it.each([['EXPIRED', 'PRINT_REQUEST_EXPIRED'], ['FAILED', 'SLIP_PRINT_NOT_SENT'], ['FAILED', 'AGENT_BUSY']])(
    '%s %s prints once in the browser', async (status, printError) => {
      api.request.mockResolvedValue(job('REQUESTED')); api.read.mockResolvedValue(ended(status, printError));
      const o = options(); const run = printViaAgent(77, o); await vi.advanceTimersByTimeAsync(1000);
      expect(await run).toEqual({ route: 'browser', slipIds: [77, 78] });
      expect(o.browserPrint).toHaveBeenCalledTimes(1); expect(o.onRoute).toHaveBeenLastCalledWith('browser');
      expect(api.request).toHaveBeenCalledTimes(1);
    });

  it.each([['FAILED', 'SLIP_PRINT_UNCONFIRMED'], ['EXPIRED', 'PRINT_OUTCOME_UNKNOWN']])(
    'negative control: %s %s may have printed, so no browser paper', async (status, printError) => {
      api.request.mockResolvedValue(job('CLAIMED')); api.read.mockResolvedValue(ended(status, printError));
      const o = options(); const assertion = expect(printViaAgent(77, o)).rejects.toMatchObject({ kind: status.toLowerCase() });
      await vi.advanceTimersByTimeAsync(1000); await assertion;
      expect(o.browserPrint).not.toHaveBeenCalled();
    });

  it('does not fall back after the tab moved on', async () => {
    api.request.mockResolvedValue(job('REQUESTED')); api.read.mockResolvedValue(ended('EXPIRED', 'PRINT_REQUEST_EXPIRED'));
    let current = true; const o = { ...options(), isCurrent: () => current };
    const assertion = expect(printViaAgent(77, o)).rejects.toMatchObject({ kind: 'contextChanged' });
    current = false; await vi.advanceTimersByTimeAsync(1000); await assertion;
    expect(o.browserPrint).not.toHaveBeenCalled();
  });

  it('waits past a local deadline for the server verdict (PC clock ahead)', async () => {
    const lapsed = { data: { ...job('CLAIMED').data, expiresAt: new Date(Date.now() - 1000).toISOString() } };
    api.request.mockResolvedValue(lapsed);
    api.read.mockResolvedValueOnce(lapsed).mockResolvedValue(job('ACCEPTED'));
    const run = printViaAgent(77, options()); await vi.advanceTimersByTimeAsync(3000);
    expect(await run).toEqual({ route: 'agent', slipIds: [77, 78] });
  });
});
describe('③ 紙が出たか分からない終わり方（agentPrintOutcomeUnknown）', () => {
  it.each(['unknownResult', 'failed', 'expired'] as const)('%s は人に選ばせる側', kind => {
    expect(agentPrintOutcomeUnknown(new AgentPrintError(kind))).toBe(true);
  });
  it.each(['notSent', 'contextChanged', 'unknownAgent'] as const)('%s は含めない（出ていないと確定・宛先が替わった・依頼前）', kind => {
    expect(agentPrintOutcomeUnknown(new AgentPrintError(kind))).toBe(false);
  });
  it('AgentPrintError でない例外は含めない', () => { expect(agentPrintOutcomeUnknown(new Error('x'))).toBe(false); });
});
