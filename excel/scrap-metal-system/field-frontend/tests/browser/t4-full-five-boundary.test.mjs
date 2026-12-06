// Frontend command/client boundary only. Mock transport cannot establish backend acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import {captureFieldRawCommand} from '../../src/fieldRawCommand.mjs';
import {createFieldKernelClient} from '../../src/fieldKernelClient.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const context={requestId:'full-five-original',workId:id(5),epoch:2,lineId:'line-1',readingId:'read-1',expectedVersion:3,fence:3,clientSeq:8};
const session=()=>({wireVersion:'field-join/1',terminalId:id(1),deviceKey:`fd_${id(2)}`,terminalLabel:'',credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',principalId:id(1),deviceKey:`fd_${id(2)}`,qualificationId:id(3),shiftId:id(4),purpose:'FIELD',mode:'TEST',credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}});

test('existing tare and garbage kg command fields preserve exact raw scalar and original scope; percent has no current contract',()=>{
 for(const field of ['weight','tareWeight','garbageWeight','deductionWeight'])for(const value of ['5.200','1000.','bad','']){
  const command=captureFieldRawCommand(context,{type:'inputChanged',field,value});
  assert.deepEqual(command,{...context,type:'inputChanged',payload:{field,value}});
 }
 assert.throws(()=>captureFieldRawCommand(context,{type:'inputChanged',field:'garbageRate',value:'5'}),'rate must not silently become garbage kg');
});

test('lost ACK followed by qualification loss queries original tare request and cannot issue a second business write',async()=>{
 let active=true;const wire=[];
 const client=createFieldKernelClient({baseUrl:'https://example.test',session:session(),clientSessionKey:'synthetic-session',canDispatch:()=>active,
  fetchImpl:async(url,init)=>{wire.push({url,body:JSON.parse(init.body)});throw Error('synthetic lost ACK');}});
 const command=captureFieldRawCommand(context,{type:'inputChanged',field:'tareWeight',value:'5.200'});
 const original=await client.prepare('line',command),snapshot=structuredClone(original);
 await assert.rejects(client.send(original),{code:'FIELD_REQUEST_UNKNOWN'});
 active=false;
 await assert.rejects(client.send(original),{code:'FIELD_WRITE_UNAVAILABLE'});
 await assert.rejects(client.queryOutcome(original),{code:'FIELD_REQUEST_UNKNOWN'});
 assert.deepEqual(original,snapshot,'request, raw and epoch/fence/clientSeq remain unchanged');
 assert.equal(wire.length,2);assert.ok(wire[0].url.endsWith('/line'));assert.ok(wire[1].url.endsWith('/query'));
 assert.deepEqual(wire[0].body.command,command);
 assert.equal(wire[1].body.requestId,context.requestId);assert.equal(wire[1].body.workId,context.workId);
 assert.equal(wire[1].body.requestKind,'line');
});
