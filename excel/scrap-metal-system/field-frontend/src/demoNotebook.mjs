// Local synthetic demo only. Never a FIELD transport or production data store.
// SOURCE_SET_SHA versions the nine baseline data/validation modules, not cosmetic App code.
import { catalog, unitOf } from './catalog.mjs';
import { demoMassReading } from './demoMassAllocation.mjs';
export const SOURCE_SET_SHA = '14f35cc3587b18369e15d5db879fcdaa8326fbb8b1fdee88641cb89b8b88688f';
const fail=message=>{throw new TypeError(message)};
const text=(v,empty=true)=>{if(typeof v!=='string'||(!empty&&!v.length))fail('string required')};
const positive=v=>{if(!Number.isSafeInteger(v)||v<1)fail('positive integer required')};
const bool=v=>{if(v!==undefined&&typeof v!=='boolean')fail('boolean required')};
const list=v=>{if(!Array.isArray(v))fail('array required');return v};
const obj=(v,keys,required=[])=>{if(!v||typeof v!=='object'||Array.isArray(v))fail('object required');for(const k of Object.keys(v))if(!keys.includes(k))fail('unsupported field: '+k);for(const k of required)if(!Object.hasOwn(v,k)||v[k]===undefined)fail('missing field: '+k);return v};
const unique=values=>{if(new Set(values).size!==values.length)fail('duplicate identity')};
const product=(v,empty=false)=>{text(v,empty);if(v&&!catalog.some(x=>x.name===v))fail('unknown demo product')};
const decimal=v=>String(v).replace(/^0+(?=\d)/,'').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
// Reject non-data input before any getter executes or JSON drops a field.
function data(value,stack=new Set()) {
 if(value===null||['string','boolean','undefined'].includes(typeof value))return;
 if(typeof value==='number'){if(!Number.isFinite(value))fail('nonfinite number');return}
 if(typeof value!=='object'||stack.has(value))fail('non-JSON/cyclic input');
 if(Object.getPrototypeOf(value)!==(Array.isArray(value)?Array.prototype:Object.prototype)&&Object.getPrototypeOf(value)!==null)fail('unexpected prototype');
 stack.add(value);
 for(const key of Reflect.ownKeys(value)) {
  if(Array.isArray(value)&&key==='length')continue;
  if(typeof key!=='string'||['__proto__','constructor','prototype'].includes(key))fail('unsafe key');
  const descriptor=Object.getOwnPropertyDescriptor(value,key);
  if(!descriptor.enumerable||!Object.hasOwn(descriptor,'value'))fail('non-data descriptor');
  data(descriptor.value,stack);
 }
 if(Array.isArray(value)){for(let i=0;i<value.length;i++)if(!Object.hasOwn(value,i)||value[i]===undefined)fail('sparse array');if(Object.keys(value).some(k=>!/^\d+$/.test(k)||Number(k)>=value.length))fail('array properties')}
 stack.delete(value);
}
function plate(p){obj(p,['region','kind','kana','number'],['region','kind','kana','number']);Object.values(p).forEach(v=>text(v))}
function raw(r,removed=false){obj(r,['id','name','weight','deduction','by',...(removed?['removedBy','time']:[])],['id','name','weight','deduction','by',...(removed?['removedBy','time']:[])]);text(r.id,false);product(r.name,true);for(const k of ['weight','deduction','by',...(removed?['removedBy','time']:[])])text(r[k])}
function amount(r){obj(r,['name','weight','deduction'],['name','weight']);product(r.name);if(typeof r.weight!=='number'||r.weight<=0)fail('invalid recorded amount');if(r.deduction!==undefined&&(typeof r.deduction!=='number'||r.deduction<0||r.deduction>r.weight||(unitOf(r.name)!=='kg'&&r.deduction!==0)))fail('invalid deduction')}
function row(r){obj(r,['name','weights','by','recorders','deductions','readingIds'],['name','weights','by']);product(r.name);text(r.by);if(!list(r.weights).length)fail('empty item');for(const w of r.weights)amount({name:r.name,weight:w});for(const key of ['recorders','deductions','readingIds'])if(r[key]!==undefined&&list(r[key]).length!==r.weights.length)fail('reading cardinality');r.recorders?.forEach(x=>text(x));r.deductions?.forEach((d,i)=>amount({name:r.name,weight:r.weights[i],deduction:d}));r.readingIds?.forEach(x=>{if(x!==null)text(x,false)})}
const visitKeys=['id','callDate','callNumber','plate','feature','featureTags','featureNote','status','items','archived','archivedBy','archivedAt','officeStarted','hasBeenSubmitted','changedAfterHandoff','candidatesPending','workflowHistory','completedDate','fieldDraftReadings','fieldReadingSources','removedFieldDraftReadings','removedItems','corrections','fieldReadingOrder','fieldReadingLegacySlots','massAllocations'];
export function validateNotebook(input) {
 data(input);obj(input,['schema','visits','activeId','drafts','plateHistory','returnPoint','guardedVisitIds'],['schema','visits','activeId','drafts','plateHistory','returnPoint','guardedVisitIds']);
 if(input.schema!=='demo-field-notebook/1')fail('unsupported notebook schema');
 text(input.activeId);const visits=list(input.visits),byId=new Map(),calls=[],owners=new Map(),liveGlobal=new Set();
 const claim=(id,visitId)=>{text(id,false);if(owners.has(id)&&owners.get(id)!==visitId)fail('cross-visit reading identity');owners.set(id,visitId)};
 for(const v of visits){
  obj(v,visitKeys,['id','callDate','callNumber','plate','status','items']);text(v.id,false);if(byId.has(v.id))fail('duplicate visit');byId.set(v.id,v);text(v.callDate,false);if(!/^\d{4}-\d{2}-\d{2}$/.test(v.callDate)||new Date(v.callDate+'T00:00:00Z').toISOString().slice(0,10)!==v.callDate)fail('invalid date');positive(v.callNumber);calls.push(v.callDate+':'+v.callNumber);plate(v.plate);
  if(!['現場作業中','内場待ち','要修正','現場完了'].includes(v.status))fail('unsupported status');
  for(const k of ['feature','featureNote','archivedBy','archivedAt','completedDate'])if(v[k]!==undefined)text(v[k]);
  if(v.featureTags!==undefined){obj(v.featureTags,['色','車種']);Object.values(v.featureTags).forEach(x=>text(x))}
  for(const k of ['archived','officeStarted','hasBeenSubmitted','changedAfterHandoff','candidatesPending'])bool(v[k]);
  if(v.archived&&(typeof v.archivedBy!=='string'||typeof v.archivedAt!=='string'))fail('missing archive history');
  const live=[],known=new Set(),recorded=new Set(),deleted=new Set(),draftIds=new Set();
  const note=id=>{claim(id,v.id);known.add(id)};
  const items=list(v.items);unique(items.map(r=>r.name));items.forEach(r=>{row(r);r.readingIds?.filter(x=>x!==null).forEach(id=>{note(id);live.push(id);recorded.add(id)})});
  list(v.fieldDraftReadings||[]).forEach(r=>{raw(r);note(r.id);live.push(r.id);draftIds.add(r.id)});unique(live);
  live.forEach(id=>{if(liveGlobal.has(id))fail('duplicate live ID');liveGlobal.add(id)});
  list(v.removedItems||[]).forEach(h=>{obj(h,['item','actor','time'],['item','actor','time']);row(h.item);text(h.actor);text(h.time);h.item.readingIds?.filter(x=>x!==null).forEach(id=>{note(id);deleted.add(id)})});
  list(v.removedFieldDraftReadings||[]).forEach(r=>{raw(r,true);note(r.id);deleted.add(r.id)});
  for(const id of deleted)if(live.includes(id))fail('deleted reading still live');
  unique(list(v.removedFieldDraftReadings||[]).map(r=>r.id));const deletedRecorded=list(v.removedItems||[]).flatMap(h=>(h.item.readingIds||[]).filter(id=>id!==null));unique(deletedRecorded);if(deletedRecorded.some(id=>v.removedFieldDraftReadings?.some(r=>r.id===id)))fail('duplicate deleted identity');
  const sources=list(v.fieldReadingSources||[]);unique(sources.map(r=>r.id));sources.forEach(r=>{raw(r);amount({name:r.name,weight:Number(r.weight),deduction:r.deduction===''?0:Number(r.deduction)});if(!recorded.has(r.id)&&!deleted.has(r.id))fail('orphan original source');if(draftIds.has(r.id))fail('recorded source also raw draft');note(r.id)});
  list(v.corrections||[]).forEach(h=>{obj(h,['before','after','readingId','readingNumber','originalRecorder','actor','time'],['before','after','readingNumber','originalRecorder','actor','time']);amount(h.before);amount(h.after);positive(h.readingNumber);for(const k of ['originalRecorder','actor','time'])text(h[k]);if(h.readingId!==undefined){if(!recorded.has(h.readingId)&&!deleted.has(h.readingId))fail('orphan correction');note(h.readingId)}});
  // Stable IDs permit proving each correction chain against retained original input.
  for(const source of sources){let expected={name:source.name,weight:Number(source.weight),deduction:source.deduction===''?0:Number(source.deduction)};const same=(x,y)=>x.name===y.name&&x.weight===y.weight&&(x.deduction||0)===(y.deduction||0);for(const h of v.corrections||[])if(h.readingId===source.id){if(!same(h.before,expected))fail('broken correction chain');expected=h.after}const rows=[...items,...(v.removedItems||[]).map(h=>h.item)];const final=rows.flatMap(r=>(r.readingIds||[]).map((id,i)=>({id,name:r.name,weight:r.weights[i],deduction:r.deductions?.[i]||0}))).filter(r=>r.id===source.id);if(final.length!==1||!same(final[0],expected))fail('record differs from source/correction history')}
  list(v.workflowHistory||[]).forEach(h=>{obj(h,['event','actor','time'],['event','actor','time']);if(!['start','return','withdraw','submit'].includes(h.event))fail('workflow event');text(h.actor);text(h.time)});
  if(v.fieldReadingOrder!==undefined){const order=list(v.fieldReadingOrder);unique(order);order.forEach(id=>{text(id,false);if(!known.has(id))fail('orphan order identity')});for(const id of live)if(!order.includes(id))fail('live reading missing order')}
  else if(live.length)fail('stable reading order missing');
  if(v.fieldReadingLegacySlots!==undefined){const slots=list(v.fieldReadingLegacySlots);unique(slots);slots.forEach(positive);if(slots.some((x,i)=>i&&x<=slots[i-1]))fail('legacy slots unsorted');if(slots.length<items.reduce((n,r)=>n+r.weights.filter((_,i)=>!r.readingIds?.[i]).length,0))fail('legacy slots missing')}
 }
 unique(calls);
 // Validate all ledger event history, not just its final net projection.
 const targets=new Map(),eventOwners=new Map();
 for(const v of visits){
  obj(v.massAllocations||{},Object.keys(v.massAllocations||{}));
  for(const [id,ledger] of Object.entries(v.massAllocations||{})){
   obj(ledger,['source','sourceName','openingDeductionRaw','events'],['source','sourceName','openingDeductionRaw','events']);obj(ledger.source,['readingId','grossRaw','measurementUnit','productId'],['readingId','grossRaw','measurementUnit','productId']);if(ledger.source.readingId!==id||ledger.source.productId!==null||ledger.source.measurementUnit!=='kg')fail('ledger source');product(ledger.sourceName);text(ledger.openingDeductionRaw);list(ledger.events).forEach(e=>{obj(e,['eventId','sourceReadingId','entryId','kind','amountRaw','targetReadingId','productId','reason','supersedes','outcome'],['eventId','sourceReadingId','entryId','kind','amountRaw','targetReadingId','productId','reason','supersedes','outcome']);if(e.sourceReadingId!==id)fail('wrong event source');if(eventOwners.has(e.eventId)&&eventOwners.get(e.eventId)!==v.id+':'+id)fail('cross-source event');eventOwners.set(e.eventId,v.id+':'+id);if(e.kind==='recoverable'){if(typeof e.productId!=='string'||!e.productId.startsWith('demo-name:'))fail('demo product key');product(e.productId.slice(10));if(unitOf(e.productId.slice(10))!=='kg')fail('counted allocation');text(e.targetReadingId,false);const owner=v.id+':'+id+':'+e.entryId;if(targets.has(e.targetReadingId)&&targets.get(e.targetReadingId)!==owner)fail('target reused');targets.set(e.targetReadingId,owner);if(owners.has(e.targetReadingId)&&owners.get(e.targetReadingId)!==v.id)fail('foreign target');if(owners.has(e.targetReadingId)&&!v.items.some(r=>r.readingIds?.includes(e.targetReadingId)))fail('draft/deleted target');if(v.massAllocations?.[e.targetReadingId])fail('source cannot be target');}});
   const view=demoMassReading(v,id);
   for(const child of view.children){const measured=v.items.flatMap(r=>(r.readingIds||[]).map((rid,i)=>({rid,name:r.name,weight:r.weights[i],deduction:r.deductions?.[i]||0}))).filter(r=>r.rid===child.id);if(measured.length&&(measured.length!==1||measured[0].name!==child.name||measured[0].deduction!==0||decimal(measured[0].weight)!==decimal(child.amountRaw)))fail('measured target mismatch');}
  }
 }
 if(input.activeId&&!byId.has(input.activeId))fail('orphan active visit');if(input.activeId&&byId.get(input.activeId).archived)fail('archived active visit');
 obj(input.drafts,Object.keys(input.drafts));for(const [id,d] of Object.entries(input.drafts)){
  const v=byId.get(id);if(!v)fail('orphan editor visit');obj(d,['item','weight','deduction','inputTarget','readingId']);for(const k of ['item','weight','deduction'])if(d[k]!==undefined)text(d[k]);if(d.item!==undefined)product(d.item,true);if(d.inputTarget!==undefined&&!['weight','deduction'].includes(d.inputTarget))fail('input target');
  if(d.readingId!==undefined){text(d.readingId,false);const r=v.fieldDraftReadings?.find(r=>r.id===d.readingId);if(!r)fail('orphan editor reading');if(['item','weight','deduction'].some(k=>(d[k]||'')!==r[k==='item'?'name':k]))fail('editor must checkpoint exact raw before snapshot')}
  else if(d.item||d.weight||d.deduction)fail('checkpoint raw with stable ID first');
 }
 list(input.plateHistory).forEach(plate);
 list(input.guardedVisitIds).forEach(id=>{text(id,false);if(!byId.has(id))fail('orphan guard')});unique(input.guardedVisitIds);
 // Completed status must never be restored as freely editable without office payloads.
 for(const v of visits)if(v.status==='現場完了'&&!input.guardedVisitIds.includes(v.id))fail('completed visit needs restored guard');
 if(input.returnPoint!==null){const r=input.returnPoint;obj(r,['visitId','callNumber','status','page'],['visitId','callNumber','status','page']);const v=byId.get(r.visitId);if(!v||v.archived||r.callNumber!==v.callNumber||!['現場作業中','内場待ち','要修正','現場完了'].includes(r.status))fail('invalid return context');if(!['home','item','weight','records','start'].includes(r.page))fail('unsupported return page')}
 return JSON.parse(JSON.stringify(input));
}
export function decodeNotebookStorage(raw) {
 const e=JSON.parse(raw);data(e);obj(e,['schema','sourceSetSha','writerId','revision','notebook'],['schema','sourceSetSha','writerId','revision','notebook']);if(e.schema!=='demo-field-notebook-storage/1'||e.sourceSetSha!==SOURCE_SET_SHA)fail('unsupported storage/source version');text(e.writerId,false);positive(e.revision);return {...e,notebook:validateNotebook(e.notebook)};
}
export function createNotebookStore({storage,key,writerId,withExclusiveLock}) {
 text(key,false);text(writerId,false);let memory=null,expected=null,booted=false,held=false;
 const result=(ok,reason='')=>({ok,reason,memory,autoSend:false,autoQuery:false});
 const decode=decodeNotebookStorage;
 return {
  confirmedBytes(){return expected;},
  boot(fallback){
   if(booted)return result(false,'already booted');memory=validateNotebook(fallback);booted=true;
   try{expected=storage.getItem(key);if(expected!==null){const e=decode(expected);if(e.writerId!==writerId){held=true;return result(false,'different writer: explicit handoff required')}memory=e.notebook}return result(true)}catch(error){held=true;return result(false,error.message)}
  },
  async save(next){
   // Latest caller-owned memory remains available even if validation/storage fails.
   memory=next;
   if(!booted||held)return result(false,'storage held; no seed overwrite');
   if(typeof withExclusiveLock!=='function')return result(false,'exclusive lock unavailable');
   let validated;try{validated=validateNotebook(next)}catch(error){return result(false,error.message)}
   try{return await withExclusiveLock(async()=>{
    const current=storage.getItem(key);if(current!==expected){held=true;return result(false,'storage changed: conflict')}
    const previous=current===null?null:decode(current);if(previous&&previous.writerId!==writerId){held=true;return result(false,'different writer')}
    const revision=(previous?.revision||0)+1;positive(revision);
    const bytes=JSON.stringify({schema:'demo-field-notebook-storage/1',sourceSetSha:SOURCE_SET_SHA,writerId,revision,notebook:validated});
    try{storage.setItem(key,bytes)}catch(error){held=true;return result(false,error.message)}
    const observed=storage.getItem(key);if(observed!==bytes){held=true;return result(false,'write not confirmed')}
    expected=bytes;memory=validated;return result(true);
   })}catch(error){held=true;return result(false,error.message)}
  }
 };
}
