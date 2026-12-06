import { decodeFieldWorkListReply } from './fieldWorkListReply.mjs';
const failure=()=>Object.assign(new Error('FIELD_DISCARD_PERSISTENCE_FAILED'),{code:'FIELD_DISCARD_PERSISTENCE_FAILED'});
const summaryKeys=['workId','callDate','callNumber','plate','vehicleHint','lifecycle','epoch','seq'];
const validate=summary=>decodeFieldWorkListReply({wireVersion:'sw-wire/1',kind:'list',result:{items:[Object.fromEntries(summaryKeys.map(k=>[k,summary[k]]))],nextToken:null}}).items[0];
// Only the display summary and original request key. The original command/seq/digest live in the qualified journal.
export function createFieldWorkDiscardStorage(journal,storage=globalThis.localStorage){
 if(!journal||typeof journal.discardStorageKey!=='function'||!storage)throw failure();
 const key=journal.discardStorageKey();
 if(typeof key!=='string'||!key.startsWith('jinwa-field-discard-index-v1:')||key.length>4096)throw failure();
 const active=()=>{try{if(journal.discardStorageKey()!==key)throw failure();}catch{throw failure();}};
 const read=()=>{
  try{active();const text=storage.getItem(key);if(text===null)return [];
   const v=JSON.parse(text);if(v.schema!=='field-discard-index/1'||Object.keys(v).length!==2||!Array.isArray(v.items)||v.items.length>100)throw failure();
   const ids=new Set();return v.items.map(x=>{if(Object.keys(x).length!==2||typeof x.requestId!=='string'||!x.requestId||ids.has(x.summary?.workId))throw failure();const summary=validate(x.summary);ids.add(summary.workId);return {summary,requestId:x.requestId};});
  }catch{throw failure();}
 };
 const write=items=>{try{active();storage.setItem(key,JSON.stringify({schema:'field-discard-index/1',items}));}catch{throw failure();}};
 return Object.freeze({read,
  save(summary,requestId){const checked=validate(summary),items=read(),old=items.find(x=>x.summary.workId===checked.workId);if(old&&old.requestId!==requestId)throw failure();write([...items.filter(x=>x.summary.workId!==checked.workId),{summary:checked,requestId}]);},
  remove(workId,requestId){const items=read(),old=items.find(x=>x.summary.workId===workId);if(old&&old.requestId!==requestId)throw failure();write(items.filter(x=>x.summary.workId!==workId));},
 });
}
export function readPendingWorkDiscards(store){if(!store||typeof store.read!=='function')throw failure();return store.read().map(x=>({...x.summary,discardPending:true}));}
