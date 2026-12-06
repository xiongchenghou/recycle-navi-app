import { decodeFieldWorkListReply } from './fieldWorkListReply.mjs';

// Explicit, qualified, memory-only discovery. A page never grants editing authority
// or replaces the current work; multiple pages are not one database snapshot.
const failure=code=>Object.assign(new Error(code),{code});
function compare(a,b){
 if(a.callDate!==b.callDate)return a.callDate<b.callDate?-1:1;
 if(a.callNumber!==b.callNumber)return a.callNumber<b.callNumber?-1:1;
 return a.workId<b.workId?-1:a.workId>b.workId?1:0;
}
export function createFieldWorkListReceiver({client}){
 if(!client||typeof client.readWorks!=='function')throw failure('FIELD_WORK_LIST_CLIENT_INVALID');
 let state=Object.freeze({status:'idle',items:Object.freeze([]),complete:false,error:null});
 let active=true,flight=null,started=false,nextToken=null,seenTokens=new Set();const listeners=new Set();
 function publish(patch){state=Object.freeze({...state,...patch});for(const f of [...listeners]){try{f();}catch{/* Accepted page cannot be undone by a consumer. */}}}
 function check(){if(!active)throw failure('FIELD_WORK_LIST_INACTIVE');}
 function load(first){
  if(!active)return Promise.reject(failure('FIELD_WORK_LIST_INACTIVE'));
  if(flight)return flight;
  if(!first&&(!started||nextToken===null))return Promise.reject(failure('FIELD_WORK_LIST_PAGE_UNAVAILABLE'));
  const afterToken=first?null:nextToken;
  flight=Promise.resolve().then(async()=>{
   try{
    check();const result=await client.readWorks({afterToken,limit:100});check();
    const page=decodeFieldWorkListReply({wireVersion:'sw-wire/1',kind:'list',result});
    if(page.nextToken!==null&&!first&&seenTokens.has(page.nextToken))throw failure('FIELD_WORK_LIST_FAILED');
    const previous=first?[]:state.items,ids=new Set(previous.map(r=>r.workId));
    if(previous.length&&page.items.length&&compare(previous.at(-1),page.items[0])>=0)throw failure('FIELD_WORK_LIST_FAILED');
    if(page.items.some(r=>ids.has(r.workId)))throw failure('FIELD_WORK_LIST_FAILED');
    const items=Object.freeze([...previous,...page.items]);
    if(first)seenTokens=new Set();if(page.nextToken!==null)seenTokens.add(page.nextToken);
    nextToken=page.nextToken;started=true;
    // The flight is over before the page is published: a listener that asks for the next page from inside the publish (the home does)
    // must start a new request, not get this finished one back and read only the first 100 works.
    flight=null;publish({status:nextToken===null?'ready':'partial',items,error:null,complete:nextToken===null});check();
   }catch{
    check();flight=null;publish({status:'error',error:Object.freeze({code:'FIELD_WORK_LIST_FAILED'}),complete:false});throw failure('FIELD_WORK_LIST_FAILED');
   }
  }).finally(()=>{flight=null;});
  publish({status:'loading',error:null,complete:false});return flight;
 }
 // The home's background re-read (the work-read rhythm): the first page again, quietly. A work ended elsewhere (PC / administrator,
 // lifecycle final) is no longer listed by the server, so its card leaves. Nothing is published unless the list changed (the cards'
 // own status / eligibility reads key on the items), and a failed re-read keeps the list on screen without an error (the person's
 // own 再取得 still shows its failure). It never runs over a person's load.
 function refresh(){
  if(!active)return Promise.reject(failure('FIELD_WORK_LIST_INACTIVE'));
  // null = skipped, no request made (another read in flight / not loaded / not ready): it says nothing about the backend.
  // false = the server answered with the same list; true = it answered with a changed list (published).
  if(flight||!started||state.status!=='ready')return Promise.resolve(null);
  const read=Promise.resolve().then(async()=>{
   check();const result=await client.readWorks({afterToken:null,limit:100});check();
   const page=decodeFieldWorkListReply({wireVersion:'sw-wire/1',kind:'list',result});
   if(flight!==read)return false;
   flight=null;
   if(page.nextToken===null&&JSON.stringify(page.items)===JSON.stringify(state.items))return false;
   seenTokens=new Set();if(page.nextToken!==null)seenTokens.add(page.nextToken);nextToken=page.nextToken;
   publish({status:nextToken===null?'ready':'partial',items:Object.freeze([...page.items]),error:null,complete:nextToken===null});return true;
  }).finally(()=>{if(flight===read)flight=null;});
  flight=read;return read;
 }
 return {loadFirst:()=>load(true),loadMore:()=>load(false),refresh,getSnapshot:()=>state,
  subscribe(listener){if(typeof listener!=='function')throw failure('FIELD_LISTENER_INVALID');listeners.add(listener);return()=>listeners.delete(listener);},
  invalidate(){active=false;publish({status:'idle',items:Object.freeze([]),error:null,complete:false});},
 };
}
