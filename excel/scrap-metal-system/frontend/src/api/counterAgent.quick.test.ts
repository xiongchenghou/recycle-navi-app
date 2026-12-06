import { beforeEach, describe, expect, it, vi } from 'vitest';
const http = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('axios', () => ({ default: { create: () => ({ post: http.post, interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } } }) } }));
import { fetchCurrentCounterSession, pollCounterSession } from './counterAgent';
const quick = { id: 'visit-A', step: 'SIGNATURE', receptionMode: 'CORPORATE_QUICK', displayJson: JSON.stringify({
  company: { name: '合成会社', address: '旧住所', phone: '0000000000' }, plateNo: '1847',
  idDoc: { name: '旧担当' }, name: '旧担当', contact: { id: 8, phone: '00000000000' },
  pcCustomerId: 33, total: '¥11,000', detailsRev: 'revision-1', detailsTotalYen: 11000,
}) };
const doc = { status: 'DONE', name: '旧担当', address: '旧住所', returning: { phone: '00000000000' } };
beforeEach(() => { vi.clearAllMocks(); });
describe('quick device response boundary', () => {
  it('drops private display fields before returning a claim', async () => {
    http.post.mockResolvedValue({ data: { session: quick, deviceName: '合成端末' } });
    const result = await pollCounterSession();
    expect(result.session?.receptionMode).toBe('CORPORATE_QUICK');
    expect(JSON.parse(result.session!.displayJson!)).toEqual({
      company: { name: '合成会社' }, plateNo: '1847', total: '¥11,000',
      receptionMode: 'CORPORATE_QUICK', partyKind: 'CORPORATE', detailsRev: 'revision-1', detailsTotalYen: 11000,
    });
    expect(http.post).toHaveBeenCalledTimes(1);
  });
  it('suppresses identity and returning data on reconnect/current reads', async () => {
    http.post.mockResolvedValue({ data: { session: quick, idDocument: doc, ended: null, version: 'v2' } });
    const result = await fetchCurrentCounterSession('visit-A', 'v1');
    expect(result.idDocument).toEqual({ status: 'NONE', name: null, address: null });
    expect(JSON.parse(result.session!.displayJson!)).not.toHaveProperty('contact');
    expect(result.version).toBe('v2');
    expect(http.post).toHaveBeenCalledWith('/counter-agent/session', { sessionId: 'visit-A', knownVersion: 'v1' });
  });
  it('keeps old standard responses and their legitimate identity/returning result compatible', async () => {
    const standard = { id: 'visit-B', step: 'PROFILE', displayJson: quick.displayJson };
    http.post.mockResolvedValue({ data: { session: standard, idDocument: doc, ended: null } });
    const result = await fetchCurrentCounterSession('visit-B');
    expect(result.session?.receptionMode).toBe('STANDARD');
    expect(result.session?.displayJson).toBe(quick.displayJson);
    expect(result.idDocument).toEqual(doc);
  });
});

it.each([false,true])('preserves server session domain %s on standard claim and current response',async testMode=>{
 const standard={id:'visit-domain',step:'PROFILE',testMode,displayJson:JSON.stringify({storedFrontSourceContextRequired:true})};
 http.post.mockResolvedValue({data:{session:standard,idDocument:{status:'DONE',intakeId:102,intakeSha256:'c'.repeat(64)},ended:null}});
 expect((await pollCounterSession()).session?.testMode).toBe(testMode);
 expect((await fetchCurrentCounterSession('visit-domain')).session?.testMode).toBe(testMode);
});
it('does not invent a domain for old standard responses',async()=>{
 http.post.mockResolvedValue({data:{session:{id:'old-domain',displayJson:'{}'},idDocument:{status:'NONE'},ended:null}});
 expect((await pollCounterSession()).session).not.toHaveProperty('testMode');
 expect((await fetchCurrentCounterSession('old-domain')).session).not.toHaveProperty('testMode');
});
