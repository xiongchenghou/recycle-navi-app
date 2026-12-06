import { decodeFieldCatalogReply } from './fieldCatalogReply.mjs';

// A qualified client's memory-only page collection, NOT a single catalog snapshot.
// Tokens stay private; product revisions are revalidated by the server on use.
const failure=code=>Object.assign(new Error(code),{code});
// refreshNames runs at most once a minute (A P3: opening every detail re-read the whole catalog).
export const NAMES_REFRESH_MS=60000;
export function createFieldCatalogReceiver({client,now=()=>Date.now()}){
 if(!client||typeof client.readCatalog!=='function')throw failure('FIELD_CATALOG_CLIENT_INVALID');
 let state=Object.freeze({status:'idle',items:Object.freeze([]),error:'',complete:false,names:Object.freeze({})});
 let active=true,flight=null,started=false,nextToken=null,seenTokens=new Set(),namesReadAt=-Infinity;const listeners=new Set();
 function publish(patch){state=Object.freeze({...state,...patch});for(const f of [...listeners]){try{f();}catch{/* A consumer cannot undo an accepted page. */}}}
 function check(){if(!active)throw failure('FIELD_CATALOG_INACTIVE');}
 function load(first){
  if(!active)return Promise.reject(failure('FIELD_CATALOG_INACTIVE'));
  if(flight)return flight;
  if(!first&&(!started||nextToken===null))return Promise.reject(failure('FIELD_CATALOG_PAGE_UNAVAILABLE'));
  const afterToken=first?null:nextToken;
  flight=Promise.resolve().then(async()=>{
   try{
    check();const result=await client.readCatalog({afterToken,limit:100});check();
    const page=decodeFieldCatalogReply({wireVersion:'field-catalog/1',kind:'catalog',result});
    if(page.nextToken!==null&&(!page.nextToken.length||(!first&&seenTokens.has(page.nextToken))))throw failure('FIELD_CATALOG_FAILED');
    const previous=first?[]:state.items;
    if(previous.length&&page.items.length&&BigInt(previous.at(-1).productId)>=BigInt(page.items[0].productId))throw failure('FIELD_CATALOG_FAILED');
    const items=Object.freeze([...previous,...page.items]);
    if(first)seenTokens=new Set();if(page.nextToken!==null)seenTokens.add(page.nextToken);
    nextToken=page.nextToken;started=true;if(first)namesReadAt=now();
    publish({status:nextToken===null?'ready':'partial',items,error:'',complete:nextToken===null,...(first?{names:Object.freeze({})}:{})});check();
   }catch{
    check();publish({status:'error',error:'FIELD_CATALOG_FAILED',complete:false});throw failure('FIELD_CATALOG_FAILED');
   }
  }).finally(()=>{flight=null;});
  publish({status:'loading',error:'',complete:false});return flight;
 }
 // Translated product names change without the product's masterRevision (on purpose: a recorded reading must not turn dirty).
 // A quiet re-read of the whole catalog keeps only names whose namesRevision differs from the item held, as an overlay
 // (state.names[productId]); the items themselves (and their identity, which a pick relies on) never change here. Nothing is
 // published when no name changed; a failure changes nothing and is not reported (display only).
 async function refreshNames(){
  if(!active||flight||!started||state.status!=='ready'||now()-namesReadAt<NAMES_REFRESH_MS)return false;
  namesReadAt=now();
  try{
   const seen=new Set(),fresh={};let afterToken=null;
   for(let pages=0;pages<100;pages++){
    const page=decodeFieldCatalogReply({wireVersion:'field-catalog/1',kind:'catalog',result:await client.readCatalog({afterToken,limit:100})});check();
    for(const item of page.items)fresh[item.productId]=item;
    if(page.nextToken===null)break;if(seen.has(page.nextToken))return false;seen.add(page.nextToken);afterToken=page.nextToken;
   }
   const names={};
   for(const held of state.items){
    const now=fresh[held.productId];if(!now||(now.namesRevision??null)===(held.namesRevision??null))continue;
    names[held.productId]=Object.freeze({nameEn:now.nameEn??null,nameVi:now.nameVi??null,nameZh:now.nameZh??null,namesRevision:now.namesRevision??null});
   }
   if(JSON.stringify(names)===JSON.stringify(state.names))return false;
   publish({names:Object.freeze(names)});return true;
  }catch{return false;}
 }
 return {
  loadFirst:()=>load(true),loadMore:()=>load(false),refreshNames,getSnapshot:()=>state,
  subscribe(listener){if(typeof listener!=='function')throw failure('FIELD_LISTENER_INVALID');listeners.add(listener);return()=>listeners.delete(listener);},
  invalidate(){active=false;publish({status:'idle',items:Object.freeze([]),error:'',complete:false});},
 };
}
