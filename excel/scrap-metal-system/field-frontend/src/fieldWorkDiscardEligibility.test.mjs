import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeFieldWorkDiscardEligibility, decodeFieldWorkDiscardEligibilityJson } from './fieldWorkDiscardEligibility.mjs';
import { createFieldKernelHttpPorts } from './fieldKernelHttpPorts.mjs';

const workId='11111111-1111-4111-8111-111111111111',expected={workId,minCursor:{epoch:2,seq:3}};
const eligible={wireVersion:'field-discard-eligibility/1',workId,atCursor:{epoch:2,seq:3},eligible:true,reasonCode:null};
test('eligibility does not infer a PC tab from the unchanged business cursor',()=>{
  assert.equal(decodeFieldWorkDiscardEligibility(eligible,expected).eligible,true);
  const blocked={...eligible,eligible:false,reasonCode:'PC_TAB_CREATED'};
  assert.equal(decodeFieldWorkDiscardEligibility(blocked,expected).eligible,false);
  assert.deepEqual(blocked.atCursor,eligible.atCursor);
});
test('eligibility identity, closed reason, boolean and monotonic cut are all required',()=>{
  for(const bad of [
    {...eligible,workId:'22222222-2222-4222-8222-222222222222'},
    {...eligible,eligible:1}, {...eligible,eligible:true,reasonCode:'PC_TAB_CREATED'},
    {...eligible,eligible:false,reasonCode:null}, {...eligible,eligible:false,reasonCode:'OTHER'},
    {...eligible,atCursor:{epoch:2,seq:2}}, {...eligible,atCursor:{epoch:1,seq:3}},
    {...eligible,coreOrderId:null}, {...eligible,atCursor:{epoch:2,seq:3,pcTabCreated:false}},
  ]) assert.throws(()=>decodeFieldWorkDiscardEligibility(bad,expected));
  const getter={...eligible};Object.defineProperty(getter,'eligible',{enumerable:true,get(){throw Error('must not invoke');}});
  assert.throws(()=>decodeFieldWorkDiscardEligibility(getter,expected),/invalid reply/);
  assert.throws(()=>decodeFieldWorkDiscardEligibilityJson(JSON.stringify(eligible).replace('"eligible":true','"eligible":true,"eligible":false'),expected));
});

const session={wireVersion:'field-join/1',terminalId:workId,deviceKey:'fd_22222222-2222-4222-8222-222222222222',terminalLabel:'',credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',principalId:workId,deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444',purpose:'FIELD',mode:'TEST',credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}};
test('qualification-bound eligibility uses the separate exact read body and no write key/digest',async()=>{
  let request;
  const ports=createFieldKernelHttpPorts({baseUrl:'https://synthetic.invalid',session,clientSessionKey:'discard-read-session',fetchImpl:async(url,init)=>{request={url,init};return Response.json(eligible);}});
  const result=await ports.readDiscardEligibility({workId});assert.equal(result.eligible,true);
  assert.equal(request.url,'https://synthetic.invalid/api/field-agent/shared-work/discard-eligibility');
  assert.deepEqual(JSON.parse(request.init.body),{wireVersion:'field-producer/1',deviceKey:session.deviceKey,clientSessionKey:'discard-read-session',workId});
  assert.equal(request.init.headers['X-Field-Key'],session.credential);assert.equal(request.init.credentials,'omit');assert.equal(request.init.cache,undefined);// POST に no-store を付けると Chromium が事前確認を毎回送る（#1035）
  assert.equal(request.init.redirect,'error');assert.equal(request.init.referrerPolicy,'no-referrer');
});
test('eligibility HTTP failure or malformed reply never becomes eligible or sends a write',async()=>{
  for(const response of [new Response('old route',{status:404}),Response.json({...eligible,eligible:false,reasonCode:null}),Response.json({...eligible,extra:'x'.repeat(2200)})]){
    const urls=[];const ports=createFieldKernelHttpPorts({baseUrl:'https://synthetic.invalid',session,clientSessionKey:'discard-read-session',fetchImpl:async url=>{urls.push(url);return response;}});
    await assert.rejects(ports.readDiscardEligibility({workId}));assert.equal(urls.length,1);assert.ok(urls[0].endsWith('/discard-eligibility'));
  }
});
