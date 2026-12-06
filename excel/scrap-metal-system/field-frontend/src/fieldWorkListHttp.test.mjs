import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createFieldKernelHttpPorts } from './fieldKernelHttpPorts.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { createFieldPairingSession } from './fieldPairingSession.mjs';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const receipt=()=>({wireVersion:'field-join/1',terminalId:id(1),deviceKey:'fd_'+id(2),terminalLabel:'',credential:'field1.'+'A'.repeat(43),qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',principalId:id(1),deviceKey:'fd_'+id(2),qualificationId:id(3),shiftId:id(4),purpose:'FIELD',mode:'TEST',credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}});
const page=()=>({wireVersion:'sw-wire/1',kind:'list',result:{items:[{workId:id(10),callDate:'2026-10-03',callNumber:1,plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null,lifecycle:'open',epoch:0,seq:0}],nextToken:null}});
const read=(p,c)=>{assert.equal(typeof p.readWorks,'function','work discovery must be a qualified read capability');return p.readWorks(c);};
async function local(t,handle){
 const requests=[],source=receipt();
 const server=createServer(async(req,res)=>{let body='';for await(const b of req)body+=b;requests.push({url:req.url,method:req.method,headers:req.headers,body});handle(req,res);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const baseUrl=`http://127.0.0.1:${server.address().port}`;
 return {requests,source,baseUrl,ports:createFieldKernelHttpPorts({baseUrl,session:source,clientSessionKey:'session-1'})};
}
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
test('work list uses fixed FIELD POST legacy context with no new request/digest identity',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));const result=await read(h.ports,{afterToken:null,limit:100});
 assert.equal(result.items[0].plate.number,'0');assert.equal(result.items[0].workId,id(10));assert.ok(Object.isFrozen(result.items[0].plate));
 const r=h.requests[0];assert.equal(r.url,'/api/field-agent/shared-work/list');assert.equal(r.method,'POST');
 assert.deepEqual(JSON.parse(r.body),{wireVersion:'sw-wire/1',deviceKey:'fd_'+id(2),clientSessionKey:'session-1',afterToken:null,limit:100});
 assert.equal(r.headers['x-field-key'],receipt().credential);assert.equal(r.headers.cookie,undefined);assert.equal(r.headers.authorization,undefined);
});
test('work list captures opaque token and private qualification before awaits',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));h.source.credential='mutated';
 const c={afterToken:'opaque/?&next=1',limit:1},p=read(h.ports,c);c.afterToken='other';c.limit=100;await p;
 assert.equal(JSON.parse(h.requests[0].body).afterToken,'opaque/?&next=1');assert.equal(JSON.parse(h.requests[0].body).limit,1);
 assert.equal(h.requests[0].headers['x-field-key'],receipt().credential);
});
test('list input validation rejects invalid limits, opaque tokens, getters and identity overrides before fetch',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));
 for(const limit of [0,101,1.5,-0,'1',NaN])await assert.rejects(read(h.ports,{afterToken:null,limit}));
 for(const afterToken of ['',42,'界'.repeat(342),'__proto__','\u0000','\ud800','  '])await assert.rejects(read(h.ports,{afterToken,limit:1}));
 let getter=0;await assert.rejects(read(h.ports,{afterToken:null,get limit(){getter++;return 1;}}));assert.equal(getter,0);
 await assert.rejects(read(h.ports,{afterToken:null,limit:1,deviceKey:'spoof'}));assert.equal(h.requests.length,0);
});
for(const status of [401,409,503])test(`list HTTP ${status} is failure, not empty success or automatic retry`,async t=>{
 const h=await local(t,(_,res)=>json(res,page(),status));await assert.rejects(read(h.ports,{afterToken:null,limit:1}),e=>e.code==='FIELD_HTTP_REJECTED'&&e.status===status);assert.equal(h.requests.length,1);
});
test('list HTTP200 wrong profile, duplicate keys and UTF8 overbudget fail whole response',async t=>{
 let mode=0;const h=await local(t,(_,res)=>{res.writeHead(200,{'Content-Type':'application/json'});
 if(mode++===0)res.end('{"wireVersion":"sw-wire/1","error":{"code":"INVALID_LIMIT"}}');
 else if(mode===2)res.end(JSON.stringify(page()).replace('"kind":"list"','"kind":"wrong","kind":"list"'));
 else {const v=page();v.result.items[0].vehicleHint='界'.repeat(90000);res.end(JSON.stringify(v));}});
 for(let i=0;i<3;i++)await assert.rejects(read(h.ports,{afterToken:null,limit:1}),e=>e.code==='FIELD_REPLY_INVALID');assert.equal(h.requests.length,3);
});
test('list redirect/lost response never follows credentials or resends POST',async t=>{
 let mode=0;const h=await local(t,(req,res)=>{if(mode++===0){res.writeHead(302,{Location:'/outside'});res.end();}else req.socket.destroy();});
 for(let i=0;i<2;i++)await assert.rejects(read(h.ports,{afterToken:null,limit:1}),e=>e.code==='FIELD_REQUEST_UNKNOWN');assert.equal(h.requests.length,2);
});
test('qualified factory preserves list read without write hash or request ID allocation',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));
 const session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async()=>receipt().qualification,leave:async()=>{}},
 createWorkClient:r=>createFieldKernelClient({baseUrl:h.baseUrl,session:r,clientSessionKey:'session-1',subtle:null})});
 await session.pair('123456');const result=await read(session.getWorkClient(),{afterToken:null,limit:1});assert.equal(result.items.length,1);assert.equal(h.requests.length,1);
});
test('list HTTP preserves a BOM prefix for strict rejection just like the byte decoder',async t=>{
 const h=await local(t,(_,res)=>{res.writeHead(200,{'Content-Type':'application/json'});
  res.end(Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(JSON.stringify(page()))]));});
 await assert.rejects(read(h.ports,{afterToken:null,limit:100}),e=>e.code==='FIELD_REPLY_INVALID');
 assert.equal(h.requests.length,1);assert.deepEqual(Object.keys(JSON.parse(h.requests[0].body)).sort(),['afterToken','clientSessionKey','deviceKey','limit','wireVersion']);
});
