import test from 'node:test';
import assert from 'node:assert/strict';
import {captureFieldRawCommand} from './fieldRawCommand.mjs';
const context=()=>({requestId:'q',workId:'00000000-0000-4000-8000-000000000002',epoch:0,lineId:'l',readingId:'r',expectedVersion:null,fence:null,clientSeq:0});
const inputs=()=>({itemId:'9007199254740993',unitCode:'kg',weight:'1000.',deductionWeight:''});
const append=()=>({type:'appendReading',inputs:inputs(),createLine:true});
test('one append preserves raw inputs and caller identifiers, only small source',()=>{
 const c=context(),i=append(),out=captureFieldRawCommand(c,i);
 assert.deepEqual(out,{...c,type:'appendReading',payload:{inputs:i.inputs,source:'small',createLine:true}});
 assert.equal(Array.isArray(out),false);assert.equal(out.payload.inputs.weight,'1000.');assert.equal(out.payload.inputs.itemId,'9007199254740993');
});
test('existing inputChanged command preserves all intermediate/raw scalar values',()=>{
 const c={...context(),expectedVersion:0,fence:0,clientSeq:Number.MAX_SAFE_INTEGER};
 for(const value of ['', 'wrong','-', '1000.','\u0000','😀','e\u0301','9223372036854775807']){
  const out=captureFieldRawCommand(c,{type:'inputChanged',field:'weight',value});
  assert.deepEqual(out,{...c,type:'inputChanged',payload:{field:'weight',value}});
 }
});
test('kernel seven fields optional/empty inputs remain no defaults',()=>{
 for(const input of [{},{grossWeight:'0',tareWeight:'',garbageWeight:'bad',itemId:'',unitCode:'',weight:'',deductionWeight:''}]){
  const out=captureFieldRawCommand(context(),{type:'appendReading',inputs:input,createLine:true});assert.deepEqual(out.payload.inputs,input);
 }
});
test('append existing N tuple and new null tuple; no version/seq allocation',()=>{
 const c={...context(),expectedVersion:0,fence:0},i={...append(),createLine:false};
 assert.equal(captureFieldRawCommand(c,i).expectedVersion,0);
 for(const tuple of [[0,null],[null,0],[null,null]])assert.throws(()=>captureFieldRawCommand({...c,expectedVersion:tuple[0],fence:tuple[1]},i));
 for(const tuple of [[0,null],[null,0],[0,0]])assert.throws(()=>captureFieldRawCommand({...context(),expectedVersion:tuple[0],fence:tuple[1]},append()));
 assert.throws(()=>captureFieldRawCommand(context(),{type:'inputChanged',field:'weight',value:''}));
});
test('deep freeze/no alias/input mutation',()=>{
 const c=context(),i=append(),before=structuredClone({c,i}),out=captureFieldRawCommand(c,i);
 for(const v of [out,out.payload,out.payload.inputs])assert.equal(Object.isFrozen(v),true);
 assert.notEqual(out.payload.inputs,i.inputs);assert.deepEqual({c,i},before);
 i.inputs.weight='changed';c.requestId='changed';assert.equal(out.payload.inputs.weight,'1000.');assert.equal(out.requestId,'q');
 assert.throws(()=>out.payload.inputs.weight='mutated');
});
test('UTF8 cap4096 and Unicode scalar boundaries reused',()=>{
 const c={...context(),expectedVersion:0,fence:0};
 assert.doesNotThrow(()=>captureFieldRawCommand(c,{type:'inputChanged',field:'weight',value:'😀'.repeat(1024)}));
 for(const value of ['a'.repeat(4097),'😀'.repeat(1025),'\ud800','\udfff',12,null,{toString:()=>''}])assert.throws(()=>captureFieldRawCommand(c,{type:'inputChanged',field:'weight',value}));
});
test('unsafe numeric metadata rejects no coercion or Long truncation',()=>{
 for(const key of ['epoch','clientSeq','expectedVersion','fence'])for(const value of [-1,-0,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,1n,'1']){
  const c={...context(),expectedVersion:0,fence:0,[key]:value};assert.throws(()=>captureFieldRawCommand(c,{type:'inputChanged',field:'weight',value:''}));
 }
});
test('strict context/intent/field/type/source shape',()=>{
 for(const change of [c=>delete c.requestId,c=>c.actor='x',c=>c.workId='1',c=>c.lineId='',c=>c.readingId=null]){const c=context();change(c);assert.throws(()=>captureFieldRawCommand(c,append()));}
 for(const i of [{...append(),source:'truck'},{...append(),createLine:1},{type:'inputChanged',field:'invalid',value:''},{type:'inputChanged',field:'weight',value:'',inputs:{}},{type:'completeReading',inputs:{}},{...append(),inputs:{extra:''}}])assert.throws(()=>captureFieldRawCommand(context(),i));
});
test('getters/hidden/symbol/prototype rejected before access',()=>{
 for(const target of ['context','intent','inputs']){
  const c=context(),i=append(),obj=target==='context'?c:target==='intent'?i:i.inputs;
  Object.defineProperty(obj,'evil',{enumerable:true,get(){throw Error('getter executed');}});assert.throws(()=>captureFieldRawCommand(c,i),TypeError);
 }
 const i=append();Object.defineProperty(i,'type',{get(){throw Error('getter executed');}});assert.throws(()=>captureFieldRawCommand(context(),i),TypeError);
 const c=context();c[Symbol('x')]=1;assert.throws(()=>captureFieldRawCommand(c,append()));
 const inherited=Object.assign(Object.create({}),context());assert.throws(()=>captureFieldRawCommand(inherited,append()));
});
test('null-prototype data accepted and preserves no fabricated business fields',()=>{
 const c=Object.assign(Object.create(null),context()),i=Object.assign(Object.create(null),append());
 assert.deepEqual(Object.keys(captureFieldRawCommand(c,i)),[...Object.keys(c),'type','payload']);
});
