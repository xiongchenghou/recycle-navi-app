import test from 'node:test';
import assert from 'node:assert/strict';
import {kernelCanonicalInput,fieldKernelDigestBytes} from './fieldKernelDigestBytes.mjs';
const p='00000000-0000-4000-8000-000000000001',w='00000000-0000-4000-8000-000000000002';
const scope=()=>({principalKind:'FIELD_TERMINAL',principalId:p,boundDeviceKey:'d'});
const context={wireVersion:'sw-wire/1',deviceKey:'d',clientSessionKey:'s'};
const base={requestId:'q',workId:w,epoch:0,lineId:'l',readingId:'r',expectedVersion:0,fence:0,clientSeq:Number.MAX_SAFE_INTEGER,type:'inputChanged',payload:{field:'weight',value:'25.\u0000界'}};
const fixtures=[
['createWork',{...context,requestId:'q',plate:{number:'0',region:null,class:'1',kana:null},vehicleHint:''},['0',null,'1',null,''],'0500000007040000000a637265617465576f726b040000000973772d776972652f31040000000b73772d6469676573742f32040000000e4649454c445f5445524d494e414c040000002430303030303030302d303030302d343030302d383030302d303030303030303030303031040000000164050000000504000000013000040000000131000400000000'],
['line',{...context,command:base},[w,0,'l','r',0,0,Number.MAX_SAFE_INTEGER,'inputChanged','weight','25.\u0000界'],'0500000007040000000c696e7075744368616e676564040000000973772d776972652f31040000000b73772d6469676573742f32040000000e4649454c445f5445524d494e414c040000002430303030303030302d303030302d343030302d383030302d303030303030303030303031040000000164050000000a040000002430303030303030302d303030302d343030302d383030302d30303030303030303030303203000000000000000004000000016c04000000017203000000000000000003000000000000000003001fffffffffffff040000000c696e7075744368616e6765640400000006776569676874040000000732352e00e7958c'],
['line',{...context,command:{...base,expectedVersion:null,fence:null,clientSeq:0,type:'appendReading',payload:{inputs:{weight:'bad',itemId:''},source:'truck',createLine:true}}},[w,0,'l','r',null,null,0,'appendReading','truck',true,[['itemId',''],['weight','bad']]],'0500000007040000000d617070656e6452656164696e67040000000973772d776972652f31040000000b73772d6469676573742f32040000000e4649454c445f5445524d494e414c040000002430303030303030302d303030302d343030302d383030302d303030303030303030303031040000000164050000000b040000002430303030303030302d303030302d343030302d383030302d30303030303030303030303203000000000000000004000000016c0400000001720000030000000000000000040000000d617070656e6452656164696e670400000005747275636b020500000002050000000204000000066974656d49640400000000050000000204000000067765696768740400000003626164'],
['lease',{...context,requestId:'q',workId:w,epoch:0,lineId:'l',expectedVersion:0,fence:0,clientSeq:0,action:'takeover'},[w,0,'l',0,0,0,'takeover'],'050000000704000000056c65617365040000000973772d776972652f31040000000b73772d6469676573742f32040000000e4649454c445f5445524d494e414c040000002430303030303030302d303030302d343030302d383030302d3030303030303030303030310400000001640500000007040000002430303030303030302d303030302d343030302d383030302d30303030303030303030303203000000000000000004000000016c030000000000000000030000000000000000030000000000000000040000000874616b656f766572']
];
const bytes=(k,r,s=scope())=>Buffer.from(fieldKernelDigestBytes(k,r,s)).toString('hex');
for(const [kind,r,b,hex] of fixtures)test('fixed '+(kind==='line'?r.command.type:kind)+' full bytes',()=>{
 const action=kind==='line'?r.command.type:kind;
 assert.deepEqual(kernelCanonicalInput(kind,r,scope()),[action,'sw-wire/1','sw-digest/2','FIELD_TERMINAL',p,'d',b]);
 assert.equal(bytes(kind,r),hex);assert.equal(fieldKernelDigestBytes(kind,r,scope()).length,hex.length/2);
});
test('session/request excluded; identity/device/seq included',()=>{
 const [k,r]=fixtures[1],c=structuredClone(r);c.clientSessionKey='other';c.command.requestId='other';assert.equal(bytes(k,r),bytes(k,c));
 assert.notEqual(bytes(k,r),bytes(k,r,{...scope(),principalId:w}));
 c.deviceKey='other';assert.notEqual(bytes(k,r),bytes(k,c,{...scope(),boundDeviceKey:'other'}));
 c.deviceKey='d';c.command.clientSeq=1;assert.notEqual(bytes(k,r),bytes(k,c));
});
test('ASCII inputs order, empty map, false and small existing line',()=>{
 const r=structuredClone(fixtures[2][1]);r.command.payload.inputs={itemId:'',weight:'bad'};assert.equal(bytes('line',r),fixtures[2][3]);
 r.command.payload={inputs:{},source:'small',createLine:false};r.command.expectedVersion=0;r.command.fence=0;
 assert.deepEqual(kernelCanonicalInput('line',r,scope())[6].slice(-3),['small',false,[]]);
});
test('all lease options',()=>{for(const action of ['acquire','renew','release','takeover']){const r={...fixtures[3][1],action};assert.equal(kernelCanonicalInput('lease',r,scope())[6].at(-1),action);}});
test('raw scalars remain exact; UTF8 caps and invalid surrogates',()=>{
 for(const raw of ['', 'wrong','25.','\u0000','😀','e\u0301']){const r=structuredClone(fixtures[1][1]);r.command.payload.value=raw;assert.equal(kernelCanonicalInput('line',r,scope())[6].at(-1),raw);}
 for(const raw of ['\ud800','\udfff','界'.repeat(1366)]){const r=structuredClone(fixtures[1][1]);r.command.payload.value=raw;assert.throws(()=>bytes('line',r));}
 const r=structuredClone(fixtures[1][1]);r.command.payload.value='a'.repeat(4096);assert.doesNotThrow(()=>bytes('line',r));
});
test('reject unsafe N/null combinations/coercion',()=>{
 for(const v of [-1,-0,1.5,Number.MAX_SAFE_INTEGER+1,NaN,Infinity,1n,'1',null,{valueOf:()=>1}]){const r=structuredClone(fixtures[1][1]);r.command.epoch=v;assert.throws(()=>bytes('line',r));}
 for(const pair of [[0,null],[null,0],[0,0]]){const r=structuredClone(fixtures[2][1]);[r.command.expectedVersion,r.command.fence]=pair;assert.throws(()=>bytes('line',r));}
 const r=structuredClone(fixtures[1][1]);r.command.expectedVersion=null;assert.throws(()=>bytes('line',r));
});
test('reject strict schema/whitelist/enums',()=>{
 for(const mutate of [r=>r.extra=1,r=>r.wireVersion='field-producer/1',r=>r.command.status='pending',r=>r.command.payload.field='x',r=>r.command.payload.value=2,r=>delete r.command.fence]){const r=structuredClone(fixtures[1][1]);mutate(r);assert.throws(()=>bytes('line',r));}
 for(const action of ['query','snapshot','business',null])assert.throws(()=>bytes(action,fixtures[3][1]));
 const r=structuredClone(fixtures[2][1]);r.command.payload.inputs.extra='x';assert.throws(()=>bytes('line',r));
});
test('scope/device and identifiers reject invalid values',()=>{
 for(const s of [{...scope(),principalKind:'STAFF'},{...scope(),principalId:1},{...scope(),principalId:p.toUpperCase().replace('000001','ABCDEF')},{...scope(),boundDeviceKey:'x'},{...scope(),extra:1}])assert.throws(()=>bytes('lease',fixtures[3][1],s));
 for(const id of ['', '\u00a0','\u001c','constructor','x'.repeat(129)]){const r={...fixtures[3][1],requestId:id};assert.throws(()=>bytes('lease',r));}
});
test('plate required-null and exact byte limits',()=>{
 const r=structuredClone(fixtures[0][1]);r.plate.number='a'.repeat(32);r.plate.region='界'.repeat(21);r.vehicleHint='';assert.doesNotThrow(()=>bytes('createWork',r));
 {const c=structuredClone(r);c.plate.number='';assert.doesNotThrow(()=>bytes('createWork',c));} // 空＝車番未入力（10-26 裁定 140）
 for(const change of [x=>x.plate.number='a'.repeat(33),x=>x.plate.region='',x=>delete x.vehicleHint,x=>x.vehicleHint='a'.repeat(257)]){const c=structuredClone(r);change(c);assert.throws(()=>bytes('createWork',c));}
});
test('data descriptors and prototypes rejected without getter execution',()=>{
 for(const target of ['root','command','payload','scope']){const r=structuredClone(fixtures[1][1]),s=scope();const obj=target==='root'?r:target==='scope'?s:target==='command'?r.command:r.command.payload;
 Object.defineProperty(obj,'evil',{enumerable:true,get(){throw Error('getter executed');}});assert.throws(()=>bytes('line',r,s),/invalid input/);}
 const r=Object.create({});Object.assign(r,fixtures[1][1]);assert.throws(()=>bytes('line',r));
 const s=scope();s[Symbol('x')]=1;assert.throws(()=>bytes('line',fixtures[1][1],s));
});
test('output no alias or input mutation',()=>{
 const r=structuredClone(fixtures[2][1]),before=structuredClone(r),c=kernelCanonicalInput('line',r,scope()),b=fieldKernelDigestBytes('line',r,scope());c[6].at(-1)[0][1]='mutated';b.fill(0);
 assert.deepEqual(r,before);assert.equal(bytes('line',r),fixtures[2][3]);assert.ok(b instanceof Uint8Array);
});

test('five-measurement kernel digest includes exact new raw field only when present',()=>{
 const r=structuredClone(fixtures[2][1]);r.command.payload.inputs={weight:'85.2',tareWeight:'5.200',dustRate:'5.'};
 assert.deepEqual(kernelCanonicalInput('line',r,scope())[6].at(-1),[['dustRate','5.'],['tareWeight','5.200'],['weight','85.2']]);
 const h=bytes('line',r);r.command.payload.inputs.dustRate='5.0';assert.notEqual(bytes('line',r),h);
});
