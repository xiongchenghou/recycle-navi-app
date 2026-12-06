import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeFieldWorkListReply,decodeFieldWorkListReplyJson,decodeFieldWorkListReplyBytes} from './fieldWorkListReply.mjs';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const summary=(n,change={})=>({workId:uuid(n),callDate:'2026-10-03',callNumber:1,plate:{number:'0',region:null,class:null,kana:null},vehicleHint:'合成小トラック',lifecycle:'open',epoch:0,seq:0,...change});
const page=()=>({wireVersion:'sw-wire/1',kind:'list',result:{items:[summary(1),summary(2)],nextToken:'opaque.token'}});
test('same call number UUIDs kept distinct and zero plate/raw N0 preserved',()=>{
 const input=page(),result=decodeFieldWorkListReply(input);assert.deepEqual(result,input.result);
 assert.equal(result.items.length,2);assert.notEqual(result.items[0].workId,result.items[1].workId);assert.equal(result.items[0].plate.number,'0');
 assert.equal(result.items[0].epoch,0);assert.equal(result.items[0].seq,0);
 assert.deepEqual(decodeFieldWorkListReplyJson(JSON.stringify(input)),result);
 assert.deepEqual(decodeFieldWorkListReplyBytes(new TextEncoder().encode(JSON.stringify(input))),result);
});
test('SQL strict tuple sorting by date, numeric callNumber, UUID; unique work ids',()=>{
 const input=page();input.result.items=[summary(9,{callDate:'2026-10-02',callNumber:10}),summary(1,{callNumber:2}),summary(2,{callNumber:2}),summary(3,{callNumber:10})];assert.doesNotThrow(()=>decodeFieldWorkListReply(input));
 for(const items of [[summary(2),summary(1)],[summary(1,{callNumber:10}),summary(2,{callNumber:2})],[summary(1,{callDate:'2026-10-04'}),summary(2)],[summary(1),summary(1)],[summary(1),summary(1,{callDate:'2026-10-04'})]]){
  input.result.items=items;assert.throws(()=>decodeFieldWorkListReply(input));
 }
});
test('real Gregorian dates include year0000 and leap century boundary',()=>{
 for(const date of ['0000-02-29','2000-02-29','2024-02-29','9999-12-31']){const input=page();input.result.items=[summary(1,{callDate:date})];assert.doesNotThrow(()=>decodeFieldWorkListReply(input));}
 for(const date of ['1900-02-29','2026-02-29','2026-04-31','2026-00-01','2026-13-01','2026-01-00','2026-1-01','+2026-01-01']){const input=page();input.result.items=[summary(1,{callDate:date})];assert.throws(()=>decodeFieldWorkListReply(input));}
});
test('safe N maxima, canonical UUID and lifecycle closed enums',()=>{
 for(const lifecycle of ['open','reviewing','final']){const input=page();input.result.items=[summary(1,{callNumber:Number.MAX_SAFE_INTEGER,epoch:Number.MAX_SAFE_INTEGER,seq:Number.MAX_SAFE_INTEGER,lifecycle})];assert.doesNotThrow(()=>decodeFieldWorkListReply(input));}
 for(const key of ['callNumber','epoch','seq'])for(const value of [-1,-0,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'1',1n]){const input=page();input.result.items=[summary(1,{[key]:value})];assert.throws(()=>decodeFieldWorkListReply(input));}
 for(const patch of [{workId:'1'},{workId:'AAAAAAAA-0000-4000-8000-000000000001'},{lifecycle:'complete'}]){const input=page();input.result.items=[summary(1,patch)];assert.throws(()=>decodeFieldWorkListReply(input));}
});
test('plate nullable extras/hint and real UTF8 byte caps preserve controls allowed by Java',()=>{
 const input=page();input.result.items=[summary(1,{plate:{number:'😀'.repeat(8),region:'界'.repeat(21),class:'a'.repeat(64),kana:'\u0000'},vehicleHint:'😀'.repeat(64)})];assert.doesNotThrow(()=>decodeFieldWorkListReply(input));
 {const c=structuredClone(input);c.result.items[0].plate.number='';assert.doesNotThrow(()=>decodeFieldWorkListReply(c));} // 空＝車番未入力（10-26 裁定 140）
 for(const change of [p=>p.number='😀'.repeat(9),p=>p.region='',p=>p.region='界'.repeat(22),p=>p.kana='\ud800']){const c=structuredClone(input);change(c.result.items[0].plate);assert.throws(()=>decodeFieldWorkListReply(c));}
 input.result.items[0].vehicleHint=null;assert.equal(decodeFieldWorkListReply(input).items[0].vehicleHint,null);
 input.result.items[0].vehicleHint='';assert.equal(decodeFieldWorkListReply(input).items[0].vehicleHint,'');
 input.result.items[0].vehicleHint='a'.repeat(257);assert.throws(()=>decodeFieldWorkListReply(input));
});
test('exact success shell/result/summary/plate reject missing extras or errors',()=>{
 for(const change of [p=>p.digest='a'.repeat(64),p=>p.kind='catalog',p=>p.wireVersion='field-producer/1',p=>p.result.total=2,p=>delete p.result.nextToken,p=>delete p.result.items[0].epoch,p=>p.result.items[0].permission='edit',p=>p.result.items[0].plate.tail='0']){const input=page();change(input);assert.throws(()=>decodeFieldWorkListReply(input));}
 for(const input of [{wireVersion:'sw-wire/1',error:{code:'INVALID_ID'}},{status:400,error:'Bad Request'}])assert.throws(()=>decodeFieldWorkListReply(input));
});
test('dense arrays max100 and empty complete list; nonnull token is not completion',()=>{
 const input=page();input.result.items=Array.from({length:100},(_,i)=>summary(i+1));assert.equal(decodeFieldWorkListReply(input).items.length,100);
 input.result.items.push(summary(101));assert.throws(()=>decodeFieldWorkListReply(input));input.result.items=[];input.result.nextToken=null;assert.deepEqual(decodeFieldWorkListReply(input),{items:[],nextToken:null});
 input.result.nextToken='token';assert.throws(()=>decodeFieldWorkListReply(input));
 for(const mutate of [p=>p.result.items=Array(1),p=>p.result.items.x=1,p=>Object.defineProperty(p.result.items,'0',{enumerable:false})]){const p=page();mutate(p);assert.throws(()=>decodeFieldWorkListReply(p));}
});
test('Java opaque token UTF8 1024 bytes scalar/nonblank/no controls/dangerous names',()=>{
 const input=page();input.result.nextToken='界'.repeat(341)+'x';assert.equal(decodeFieldWorkListReply(input).nextToken,input.result.nextToken);
 for(const token of ['界'.repeat(342),'','\u00a0','a\u0000','constructor','prototype','__proto__','\ud800',1]){input.result.nextToken=token;assert.throws(()=>decodeFieldWorkListReply(input));}
 input.result.nextToken='expired.or-wrong-signature';assert.equal(decodeFieldWorkListReply(input).nextToken,input.result.nextToken);
});
test('recursive frozen independent copy, no aliases/getters/prototype dangerous shape',()=>{
 const input=page(),result=decodeFieldWorkListReply(input);
 for(const v of [result,result.items,...result.items,...result.items.map(i=>i.plate)])assert.equal(Object.isFrozen(v),true);
 input.result.items[0].plate.number='changed';assert.equal(result.items[0].plate.number,'0');assert.throws(()=>result.items[0].plate.number='x');
 for(const path of ['root','result','summary','plate','array']){const p=page(),target=path==='root'?p:path==='result'?p.result:path==='summary'?p.result.items[0]:path==='plate'?p.result.items[0].plate:p.result.items;
 Object.defineProperty(target,'evil',{enumerable:true,get(){throw Error('getter executed');}});assert.throws(()=>decodeFieldWorkListReply(p),TypeError);}
 const p=page();Object.setPrototypeOf(p.result.items[0],{});assert.throws(()=>decodeFieldWorkListReply(p));
 const q=page();q[Symbol('x')]=1;assert.throws(()=>decodeFieldWorkListReply(q));
});
test('strict parser duplicate/Unicode/tail/float/exponent/unsafe N/proto keys',()=>{
 const json=JSON.stringify(page());
 for(const raw of [json.replace('"kind":"list"','"kind":"list","k\\u0069nd":"list"'),json+' {}',json.replace('"seq":0','"seq":1.0'),json.replace('"seq":0','"seq":1e0'),json.replace('"seq":0','"seq":-0'),json.replace('"seq":0','"seq":9007199254740992'),json.replace('"number":"0"','"number":"\\ud800"'),json.replace('"plate":{','"plate":{"__proto__":{},')])assert.throws(()=>decodeFieldWorkListReplyJson(raw));
 assert.throws(()=>decodeFieldWorkListReplyJson(json+' '.repeat(262144)));
});
test('bytes entry rejects malformed UTF8, lone continuation and BOM; no fake replacement decoding',()=>{
 for(const bytes of [Uint8Array.of(0xc0,0xaf),Uint8Array.of(0x80),Uint8Array.of(0xed,0xa0,0x80),Uint8Array.of(0xf4,0x90,0x80,0x80)])assert.throws(()=>decodeFieldWorkListReplyBytes(bytes));
 const valid=new TextEncoder().encode(JSON.stringify(page())),bom=new Uint8Array(valid.length+3);bom.set([0xef,0xbb,0xbf]);bom.set(valid,3);assert.throws(()=>decodeFieldWorkListReplyBytes(bom));
 assert.throws(()=>decodeFieldWorkListReplyBytes(new Uint8Array(262145)));assert.throws(()=>decodeFieldWorkListReplyBytes('text'));
});
