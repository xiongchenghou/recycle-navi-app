import { beforeEach, expect, it, vi } from 'vitest';
const get=vi.hoisted(()=>vi.fn());const post=vi.hoisted(()=>vi.fn());
vi.mock('./client',()=>({default:{get,post}}));
import {getCounterRecoverySessions,recoverCounterSession,endCounterSession,restartCounterSession,resolveCounterEnd,resolveCounterRestart,type CounterRecoverySession} from './counter';
const row:CounterRecoverySession={sessionId:'old-session',pcTabKey:'closed-tab',slipId:null,plateNo:'8801',operatorName:'synthetic',step:'PROFILE',status:'IN_PROGRESS',updatedAt:'2026-10-01T14:22:00.123456',canManage:true};
beforeEach(()=>vi.clearAllMocks());
it('一覧は特定端末だけを読み、サーバの版を丸めず保持する',async()=>{
 get.mockResolvedValue({data:[row]});expect(await getCounterRecoverySessions('exact-device')).toEqual([row]);
 expect(get).toHaveBeenCalledExactlyOnceWith('/counter/devices/exact-device/recovery');
});
it.each(['SUSPEND','RESUME'] as const)('操作%sは特定受付と端末と確認時点の版だけを送る',async action=>{
 post.mockResolvedValue({});await recoverCounterSession('exact-device',row,action);
 expect(post).toHaveBeenCalledExactlyOnceWith('/counter/sessions/old-session/recovery',{deviceId:'exact-device',expectedUpdatedAt:'2026-10-01T14:22:00.123456',action});
});
it('END uses the same exact device/session/version instead of the legacy unversioned cancel',async()=>{
 post.mockResolvedValue({});await endCounterSession('exact-device',row);
 expect(post).toHaveBeenCalledExactlyOnceWith('/counter/sessions/old-session/recovery',{deviceId:'exact-device',expectedUpdatedAt:row.updatedAt,action:'END'});
});
it('atomic restart binds the explicit current tab and preserves the server version unchanged',async()=>{
 const body={deviceId:'exact-device',pcTabKey:'current-new-tab',displayJson:'{}'};
 post.mockResolvedValue({data:{sessionId:'new-session'}});expect(await restartCounterSession(body,row)).toBe('new-session');
 expect(post).toHaveBeenCalledExactlyOnceWith('/counter/sessions/old-session/restart',{...body,expectedUpdatedAt:row.updatedAt});
});
it('an uncertain restart is not silently retried by the API wrapper',async()=>{
 post.mockRejectedValueOnce(new Error('unknown-response'));
 await expect(restartCounterSession({deviceId:'exact-device',pcTabKey:'current-new-tab'},row)).rejects.toThrow('unknown-response');
 expect(post).toHaveBeenCalledTimes(1);expect(get).not.toHaveBeenCalled();
});
it('restart readback asks only the trusted minimal result for the exact current tab',async()=>{
 const result={status:'CANCELLED',updatedAt:row.updatedAt,restartedSessionId:'new-session',restartedStatus:'PENDING'};
 get.mockResolvedValue({data:result});expect(await resolveCounterRestart('exact-device',row,'current-new-tab')).toEqual(result);
 expect(get).toHaveBeenCalledExactlyOnceWith('/counter/sessions/old-session/recovery-result',{params:{deviceId:'exact-device',pcTabKey:'current-new-tab'}});
});
it('close readback sends the exact device without requesting another customer session payload',async()=>{
 get.mockResolvedValue({data:{status:'CANCELLED',updatedAt:row.updatedAt}});expect(await resolveCounterEnd('exact-device',row)).toEqual({status:'CANCELLED',updatedAt:row.updatedAt});
 expect(get).toHaveBeenCalledExactlyOnceWith('/counter/sessions/old-session/recovery-result',{params:{deviceId:'exact-device'}});
});
