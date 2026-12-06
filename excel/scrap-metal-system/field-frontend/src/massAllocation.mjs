// Local proposed mass-allocation projection, not a wire protocol, authenticated
// measurement, adoption, transaction log or backend idempotency implementation.
const fail=()=>{throw new TypeError('mass allocation: invalid contract');};
function exact(v,keys){
 if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||
 keys.some(k=>{const d=Object.getOwnPropertyDescriptor(v,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))fail();
}
function text(v,nullable=false){
 if(nullable&&v===null)return;
 if(typeof v!=='string')fail();
 for(let i=0;i<v.length;i++){const c=v.charCodeAt(i);if(c>=0xd800&&c<=0xdbff){const d=v.charCodeAt(++i);if(!(d>=0xdc00&&d<=0xdfff))fail();}else if(c>=0xdc00&&c<=0xdfff)fail();}
 if(new TextEncoder().encode(v).length>4096)fail();
}
function id(v){text(v);if(!v)fail();}
function decimal(raw){
 text(raw);if(!/^[0-9]+(?:\.[0-9]*)?$/.test(raw))fail();
 const [whole,fraction='']=raw.split('.');return {n:BigInt(whole+fraction),scale:fraction.length};
}
function format(n,scale){
 const s=n.toString().padStart(scale+1,'0');
 return scale?(s.slice(0,-scale)+'.'+s.slice(-scale)).replace(/0+$/,'').replace(/\.$/,''):s;
}
function conservedAmounts(gross,entries){
 const values=entries.map(e=>decimal(e.amountRaw));
 const scale=Math.max(gross.scale,...values.map(x=>x.scale));
 let garbage=0n,recoverable=0n;
 entries.forEach((e,i)=>{const amount=values[i].n*10n**BigInt(scale-values[i].scale);if(e.kind==='garbage')garbage+=amount;else recoverable+=amount;});
 const total=gross.n*10n**BigInt(scale-gross.scale);if(garbage+recoverable>total)fail();
 return {scale,total,garbage,recoverable};
}
const eventKeys=['eventId','sourceReadingId','entryId','kind','amountRaw','targetReadingId','productId','reason','supersedes','outcome'];
export function projectMassAllocation(source,events){
 exact(source,['readingId','grossRaw','measurementUnit','productId']);id(source.readingId);text(source.productId,true);
 if(source.measurementUnit!=='kg')fail();const gross=decimal(source.grossRaw);
 if(!Array.isArray(events)||Reflect.ownKeys(events).length!==events.length+1)fail();
 const seen=new Map(),current=new Map(),history=[];
 for(let i=0;i<events.length;i++){
  const descriptor=Object.getOwnPropertyDescriptor(events,String(i));if(!descriptor||!Object.hasOwn(descriptor,'value')||!descriptor.enumerable)fail();
  const e=descriptor.value;exact(e,eventKeys);
  for(const k of ['eventId','sourceReadingId','entryId'])id(e[k]);
  if(e.sourceReadingId!==source.readingId||!['garbage','recoverable'].includes(e.kind)||!['accepted','unknown'].includes(e.outcome))fail();
  decimal(e.amountRaw);text(e.reason,true);if(e.supersedes!==null)id(e.supersedes);
  if(e.kind==='garbage'){if(e.targetReadingId!==null||e.productId!==null)fail();}
  else {id(e.targetReadingId);id(e.productId);if(e.targetReadingId===source.readingId)fail();}
  const body=JSON.stringify(eventKeys.filter(k=>k!=='outcome').map(k=>e[k])),prior=seen.get(e.eventId);
  if(prior&&prior.body!==body)fail();
  const copy=Object.freeze(Object.fromEntries(eventKeys.map(k=>[k,e[k]])));history.push(copy);
  if(prior?.accepted||e.outcome==='unknown'){if(!prior)seen.set(e.eventId,{body,accepted:false});continue;}
  const previous=current.get(e.entryId);
  if(previous?(e.supersedes!==previous.eventId||e.kind!==previous.kind||e.targetReadingId!==previous.targetReadingId||e.productId!==previous.productId):e.supersedes!==null)fail();
  if(e.kind==='recoverable'&&[...current.values()].some(x=>x.entryId!==e.entryId&&x.targetReadingId===e.targetReadingId))fail();
  current.set(e.entryId,copy);conservedAmounts(gross,[...current.values()]);
  seen.set(e.eventId,{body,accepted:true});
 }
 const entries=[...current.values()],{scale,total,garbage,recoverable}=conservedAmounts(gross,entries);
 return Object.freeze({sourceReadingId:source.readingId,grossRaw:source.grossRaw,measurementUnit:'kg',productId:source.productId,
  originalNetDecimal:format(total-garbage-recoverable,scale),garbageDecimal:format(garbage,scale),recoverableDecimal:format(recoverable,scale),
  recoverable:Object.freeze(entries.filter(e=>e.kind==='recoverable')),history:Object.freeze(history)});
}
