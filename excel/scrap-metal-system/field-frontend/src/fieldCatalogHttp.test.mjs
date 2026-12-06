import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createFieldKernelHttpPorts } from './fieldKernelHttpPorts.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';

const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const receipt=()=>({wireVersion:'field-join/1',terminalId:id(1),deviceKey:'fd_'+id(2),terminalLabel:'',credential:'field1.'+'A'.repeat(43),qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',principalId:id(1),deviceKey:'fd_'+id(2),qualificationId:id(3),shiftId:id(4),purpose:'FIELD',mode:'TEST',credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}});
const page=()=>({wireVersion:'field-catalog/1',kind:'catalog',result:{items:[{productId:'9007199254740993',name:'アルミ・nhôm',categoryId:null,category:null,unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'-2.00',masterRevision:'a'.repeat(64)}],nextToken:null}});
const read=(p,c)=>{assert.equal(typeof p.readCatalog,'function','catalog read capability must exist');return p.readCatalog(c);};
async function local(t,handle){
 const requests=[],source=receipt();
 const server=createServer(async(req,res)=>{let body='';for await(const b of req)body+=b;requests.push({url:req.url,method:req.method,headers:req.headers,body});handle(req,res,requests.at(-1));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const baseUrl=`http://127.0.0.1:${server.address().port}`;
 return {requests,source,baseUrl,ports:createFieldKernelHttpPorts({baseUrl,session:source,clientSessionKey:'session-1'})};
}
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
test('catalog uses readonly FIELD GET and no JSON body or kernel context; Long and raw default remain exact',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));const result=await read(h.ports,{afterToken:null,limit:100});
 assert.equal(result.items[0].productId,'9007199254740993');assert.equal(result.items[0].defaultWeightDeductionRaw,'-2.00');
 assert.equal(h.requests.length,1);assert.equal(h.requests[0].method,'GET');assert.equal(h.requests[0].url,'/api/field-agent/catalog?limit=100&names=true');
 assert.equal(h.requests[0].body,'');assert.equal(h.requests[0].headers['x-field-key'],receipt().credential);
 assert.equal(h.requests[0].headers.authorization,undefined);assert.equal(h.requests[0].headers.cookie,undefined);
 assert.ok(Object.isFrozen(result.items[0]));
});
test('opaque page token is encoded once, never parsed or replaced with a work request identity',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));const token='opaque/one?x=1&z=2';
 const command={afterToken:token,limit:1},p=read(h.ports,command);command.afterToken='other';command.limit=100;await p;
 const url=new URL(h.requests[0].url,'https://example.test');assert.deepEqual([...url.searchParams],[['limit','1'],['afterToken',token],['names','true']]);
});
test('catalog captures the original private qualification and never accepts caller identity overrides',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));h.source.credential='mutated';await read(h.ports,{afterToken:null,limit:1});
 assert.equal(h.requests[0].headers['x-field-key'],receipt().credential);
 await assert.rejects(read(h.ports,{afterToken:null,limit:1,deviceKey:'spoof'}));assert.equal(h.requests.length,1);
});
test('invalid pagination arguments and accessors fail before network',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));
 for(const limit of [0,101,-1,1.5,NaN,'1'])await assert.rejects(read(h.ports,{afterToken:null,limit}));
 for(const afterToken of ['',42,'x'.repeat(1025),'\ud800'])await assert.rejects(read(h.ports,{afterToken,limit:1}));
 await assert.rejects(read(h.ports,{afterToken:null,get limit(){throw Error('getter must not run');}}));assert.equal(h.requests.length,0);
});
for(const status of [400,401,503])test(`catalog HTTP ${status} is a failure, not an empty successful master or an automatic retry`,async t=>{
 const h=await local(t,(_,res)=>json(res,{wireVersion:'field-producer/1',error:{code:'TEMPORARILY_UNAVAILABLE'}},status));
 await assert.rejects(read(h.ports,{afterToken:null,limit:1}),e=>e.code==='FIELD_HTTP_REJECTED'&&e.status===status);assert.equal(h.requests.length,1);
});
test('HTTP200 error profile, duplicate keys and over-budget catalog are not successful pages',async t=>{
 let mode=0;const h=await local(t,(_,res)=>{
  res.writeHead(200,{'Content-Type':'application/json'});
  if(mode++===0)res.end('{"wireVersion":"field-producer/1","error":{"code":"INVALID_LIMIT"}}');
  else if(mode===2)res.end(JSON.stringify(page()).replace('"kind":"catalog"','"kind":"wrong","kind":"catalog"'));
  else {const value=page();value.result.items[0].name='界'.repeat(90000);res.end(JSON.stringify(value));}
 });
 for(let n=0;n<3;n++)await assert.rejects(read(h.ports,{afterToken:null,limit:1}),e=>e.code==='FIELD_REPLY_INVALID');assert.equal(h.requests.length,3);
});
test('catalog redirect is not followed to another path or credential receiver',async t=>{
 let outside=0;const h=await local(t,(req,res)=>{
  if(req.url==='/outside'){outside++;json(res,page());return;}res.writeHead(302,{Location:'/outside'});res.end();
 });
 await assert.rejects(read(h.ports,{afterToken:null,limit:1}));assert.equal(outside,0);assert.equal(h.requests.length,1);
});
test('catalog lost response never retries or synthesizes an empty collection',async t=>{
 const h=await local(t,req=>req.socket.destroy());await assert.rejects(read(h.ports,{afterToken:null,limit:1}),e=>e.code==='FIELD_REQUEST_UNKNOWN');assert.equal(h.requests.length,1);
});
test('qualified client delegates read-only catalog without requesting a write hash or ID',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));const client=createFieldKernelClient({baseUrl:h.baseUrl,session:receipt(),clientSessionKey:'session-1',subtle:null});
 const result=await read(client,{afterToken:null,limit:1});assert.equal(result.items[0].productId,'9007199254740993');assert.equal(h.requests.length,1);
});

// #782: the catalog carries nameEn / nameVi / nameZh / namesRevision only when asked with names=true. This field asks; a backend
// that does not know the parameter answers exactly as before (no name keys) and the catalog still works (Japanese names).
test('asks for names=true; a backend without the names answers as before and the catalog still reads',async t=>{
 const h=await local(t,(_,res)=>json(res,page()));const result=await read(h.ports,{afterToken:null,limit:100});
 assert.equal(new URL(h.requests[0].url,'https://example.test').searchParams.get('names'),'true');
 assert.equal(result.items[0].name,'アルミ・nhôm');assert.equal(Object.hasOwn(result.items[0],'nameVi'),false);
});
test('a backend with the names returns the four keys, decoded strictly',async t=>{
 const named=page();Object.assign(named.result.items[0],{nameEn:'Aluminium',nameVi:'Nhôm',nameZh:null,namesRevision:'e'.repeat(64)});
 const h=await local(t,(_,res)=>json(res,named));const result=await read(h.ports,{afterToken:null,limit:100});
 assert.equal(result.items[0].nameVi,'Nhôm');assert.equal(result.items[0].nameZh,null);assert.equal(result.items[0].namesRevision,'e'.repeat(64));
 const bad=page();Object.assign(bad.result.items[0],{nameEn:7});
 const h2=await local(t,(_,res)=>json(res,bad));await assert.rejects(read(h2.ports,{afterToken:null,limit:100}));
});
