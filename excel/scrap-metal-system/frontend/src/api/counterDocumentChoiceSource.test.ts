import { beforeEach, describe, expect, it, vi } from 'vitest';
const http = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('axios', () => ({ default: { create: () => ({ ...http, interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } }) } }));
vi.mock('./client', () => ({ default: http }));
import { getCounterDocumentCustomerChoice, chooseCounterDocumentCustomer } from './counter';
import { selectCounterRegistration, confirmCounterRegistration, markCounterStep, confirmCounterSession, resolveCounterDocument } from './counterAgent';
beforeEach(() => { vi.clearAllMocks(); http.post.mockResolvedValue({ data: {} }); });
describe('server-owned document choice source transport', () => {
  const version = 'server-choice-version';
  const declared = { name: '合成氏名' };
  const calls = [
    { path: '/counter-agent/registration/select', call: (v?: string) => selectCounterRegistration('s', { kind: 'INDIVIDUAL' }, v), body: { sessionId: 's', selection: { kind: 'INDIVIDUAL' } } },
    { path: '/counter-agent/registration/confirm', call: (v?: string) => confirmCounterRegistration('s', declared, v), body: { sessionId: 's', declared } },
    { path: '/counter-agent/step', call: (v?: string) => markCounterStep('s', 'SIGNATURE', '{}', v), body: { sessionId: 's', step: 'SIGNATURE', submittedJson: '{}' } },
    { path: '/counter-agent/confirm', call: (v?: string) => confirmCounterSession('s', '{}', 'DETAILS', v), body: { sessionId: 's', step: 'DETAILS', submittedJson: '{}' } },
  ];
  it.each(calls)('puts captured version at top level for $path and keeps ordinary sessions compatible', async ({ path, call, body }) => {
    await call(version);expect(http.post).toHaveBeenLastCalledWith(path, { ...body, operatorDocumentChoiceVersion: version });
    await call();expect(http.post).toHaveBeenLastCalledWith(path, body);
  });
  it('確定の知らせ: 特典の新版がこの後出るときだけ perkPending を添える', async () => {
    await confirmCounterSession('s', '{}', 'DETAILS', undefined, undefined, true);
    expect(http.post).toHaveBeenLastCalledWith('/counter-agent/confirm', { sessionId: 's', step: 'DETAILS', submittedJson: '{}', perkPending: true });
    await confirmCounterSession('s', '{}', 'DETAILS', undefined, undefined, false);
    expect(http.post).toHaveBeenLastCalledWith('/counter-agent/confirm', { sessionId: 's', step: 'DETAILS', submittedJson: '{}' });
  });
  it('passes the captured version to the real resolver without inventing one for ordinary requests', async () => {
    const body = { sessionId: 's', intakeId: 1, intakeSha256: 'a'.repeat(64), declared };
    await resolveCounterDocument({ ...body, operatorDocumentChoiceVersion: version });
    expect(http.post).toHaveBeenLastCalledWith('/counter-agent/registration/resolve-document', { ...body, operatorDocumentChoiceVersion: version });
    await resolveCounterDocument(body);expect(http.post).toHaveBeenLastCalledWith('/counter-agent/registration/resolve-document', body);
  });
  it.each([null, undefined])('sends an explicit null CAS even when GET serializes unselected as %s', async expectedPcCustomerId => {
    const context = { sessionId: 's', pcTabKey: 'tab', intakeId: 1, intakeSha256: 'a'.repeat(64), expectedPcCustomerId };
    http.get.mockResolvedValue({ data: context });
    const result = await getCounterDocumentCustomerChoice('s', 'tab');
    expect(http.get).toHaveBeenCalledWith('/counter/sessions/s/document-customer-choice', { params: { pcTabKey: 'tab' } });
    expect(result.expectedPcCustomerId).toBeNull();
    const { sessionId, ...body } = result;await chooseCounterDocumentCustomer(sessionId, { ...body, chosenCustomerId: 2 });
    expect(http.post).toHaveBeenCalledWith('/counter/sessions/s/document-customer-choice', { pcTabKey: 'tab', intakeId: 1,
      intakeSha256: 'a'.repeat(64), expectedPcCustomerId: null, chosenCustomerId: 2 });
  });
});
