import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeFieldCatalogReply,decodeFieldCatalogReplyJson} from './fieldCatalogReply.mjs';
const item=(productId,changes={})=>({productId,name:'銅 铜 النحاس',categoryId:'9007199254740993',category:'',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'-0.2500',masterRevision:'a'.repeat(64),...changes});
const page=()=>({wireVersion:'field-catalog/1',kind:'catalog',result:{items:[item('1',{name:null,category:null,categoryId:null,unitCode:null,unitState:'UNRESOLVED',defaultWeightDeductionRaw:null}),item('9007199254740993',{unitCode:''}),item('9223372036854775807')],nextToken:'opaque.expired-looking-token'}});
test('handwritten multilingual Long/null/negative/empty-unit page preserved',()=>{
 const input=page(),result=decodeFieldCatalogReply(input);assert.deepEqual(result,input.result);
 assert.deepEqual(Object.keys(result),['items','nextToken']);
 assert.equal(result.items[1].productId,'9007199254740993');assert.equal(result.items[2].productId,'9223372036854775807');
 assert.equal(result.items[1].unitCode,'');assert.equal(result.items[1].defaultWeightDeductionRaw,'-0.2500');
 assert.equal(result.items[0].defaultWeightDeductionRaw,null);
 assert.deepEqual(decodeFieldCatalogReplyJson(JSON.stringify(input)),result);
});
test('deep frozen independent result has no caller alias',()=>{
 const input=page(),before=structuredClone(input),result=decodeFieldCatalogReply(input);
 for(const object of [result,result.items,...result.items])assert.equal(Object.isFrozen(object),true);
 assert.notEqual(result,input.result);assert.notEqual(result.items,input.result.items);assert.notEqual(result.items[0],input.result.items[0]);
 assert.throws(()=>result.items[0].name='changed');input.result.items[0].name='caller';assert.equal(result.items[0].name,null);assert.equal(before.result.items[0].name,null);
});
test('pagination ends only with null, short/full pages and opaque expired token preserved',()=>{
 for(const count of [1,100]){const input=page();input.result.items=Array.from({length:count},(_,i)=>item(String(i+1)));assert.equal(decodeFieldCatalogReply(input).nextToken,input.result.nextToken);input.result.nextToken=null;assert.equal(decodeFieldCatalogReply(input).nextToken,null);}
 const empty={wireVersion:'field-catalog/1',kind:'catalog',result:{items:[],nextToken:null}};assert.deepEqual(decodeFieldCatalogReply(empty),empty.result);
 empty.result.nextToken='token';assert.throws(()=>decodeFieldCatalogReply(empty));
});
test('Long canonical positive max and strict increasing numeric order',()=>{
 for(const id of ['0','01','-1','+1','1.0','1e2',' 1','9223372036854775808',9007199254740993,1n,null]){const input=page();input.result.items=[item(id)];assert.throws(()=>decodeFieldCatalogReply(input));}
 const input=page();input.result.items=[item('2'),item('10')];assert.doesNotThrow(()=>decodeFieldCatalogReply(input));
 for(const ids of [['10','2'],['2','2']]){input.result.items=ids.map(id=>item(id));assert.throws(()=>decodeFieldCatalogReply(input));}
});
test('shell and exact keys reject errors or unexpected business fields',()=>{
 for(const input of [{wireVersion:'field-producer/1',error:{code:'INVALID_ID'}},{status:400,error:'Bad Request'}, {...page(),wireVersion:'field-producer/1'}, {...page(),kind:'query'}])assert.throws(()=>decodeFieldCatalogReply(input));
 for(const change of [p=>p.extra=1,p=>p.result.total=3,p=>delete p.result.nextToken,p=>p.result.items[0].editable=true,p=>delete p.result.items[0].categoryId]){const input=page();change(input);assert.throws(()=>decodeFieldCatalogReply(input));}
});
test('nullable strings/state/revision exact; no invented display limits',()=>{
 for(const key of ['name','category','categoryId','unitCode','defaultWeightDeductionRaw']){const input=page();input.result.items[1][key]=false;assert.throws(()=>decodeFieldCatalogReply(input));}
 for(const change of [{unitCode:null,unitState:'RESOLVED'},{unitCode:'',unitState:'UNRESOLVED'},{unitState:'UNKNOWN'},{masterRevision:'A'.repeat(64)},{masterRevision:'a'.repeat(63)}]){const input=page();Object.assign(input.result.items[1],change);assert.throws(()=>decodeFieldCatalogReply(input));}
 const input=page();input.result.items[1].name='界'.repeat(10000);input.result.items[1].categoryId='';input.result.items[1].defaultWeightDeductionRaw='-12345678901234567890.000';assert.doesNotThrow(()=>decodeFieldCatalogReply(input));
});
test('dense arrays max100/no attached properties/hidden indices/accessors',()=>{
 for(const change of [p=>p.result.items=Array(1),p=>p.result.items=Array.from({length:101},(_,i)=>item(String(i+1))),p=>p.result.items.extra=1,p=>Object.defineProperty(p.result.items,'0',{enumerable:false}),p=>Object.defineProperty(p.result.items,'0',{get(){throw Error('getter executed');}})]){const input=page();change(input);assert.throws(()=>decodeFieldCatalogReply(input),TypeError);}
});
test('data objects reject getters/symbols/hidden props/prototypes without access',()=>{
 for(const location of ['shell','result','item']){const input=page(),target=location==='shell'?input:location==='result'?input.result:input.result.items[0];Object.defineProperty(target,'evil',{enumerable:true,get(){throw Error('getter executed');}});assert.throws(()=>decodeFieldCatalogReply(input),/invalid reply/);}
 for(const change of [p=>p[Symbol('x')]=1,p=>Object.defineProperty(p.result,'x',{value:1}),p=>Object.setPrototypeOf(p.result.items[0],{})]){const input=page();change(input);assert.throws(()=>decodeFieldCatalogReply(input));}
});
test('opaque token bounded by characters and kept verbatim, not authenticated',()=>{
 const input=page();input.result.nextToken='界'.repeat(1024);assert.equal(decodeFieldCatalogReply(input).nextToken,input.result.nextToken);
 input.result.nextToken+='x';assert.throws(()=>decodeFieldCatalogReply(input));
 input.result.nextToken=1;assert.throws(()=>decodeFieldCatalogReply(input));
 input.result.nextToken='invalid-signature.expired';assert.equal(decodeFieldCatalogReply(input).nextToken,'invalid-signature.expired');
});
test('ordinary parser duplicate/escaped duplicate/Unicode/trailing/budget rejects',()=>{
 const json=JSON.stringify(page());
 for(const raw of [json.replace('"kind":"catalog"','"kind":"catalog","kind":"catalog"'),json.replace('"kind":"catalog"','"kind":"catalog","k\\u0069nd":"catalog"'),json+' {}',json.replace('"category":""','"category":"\\ud800"'),json.replace('"productId":"1"','"productId":9007199254740993'),json+' '.repeat(262144)])assert.throws(()=>decodeFieldCatalogReplyJson(raw));
 for(const raw of [null,{},''])assert.throws(()=>decodeFieldCatalogReplyJson(raw));
 const input=page();input.result.items[0].name='\udfff';assert.throws(()=>decodeFieldCatalogReply(input));
});

test('five-measurement catalog supports old eight or new nine exact keys without inventing a rate',()=>{
 const old=page();assert.equal(Object.hasOwn(decodeFieldCatalogReply(old).items[0],'defaultDustRateRaw'),false);
 for(const raw of [null,'0','5.000','100']){const w=page();w.result.items[1].defaultDustRateRaw=raw;assert.equal(decodeFieldCatalogReply(w).items[1].defaultDustRateRaw,raw);}
 const w=page();w.result.items[1].defaultDustRateRaw=5;assert.throws(()=>decodeFieldCatalogReply(w),TypeError);
});
