import { liveCopy } from './FieldLiveCopy.mjs';
import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {useBrowserOffline} from './browserOffline.mjs';
import {FieldLiveCompact} from './FieldLiveCompact.jsx';
import {createFieldLiveBindings} from './fieldLiveBindings.mjs';
import {createFieldRecordFeedback} from './fieldRecordFeedback.mjs';
import {liveNotice,pageAfterQuery,projectLiveReadings,liveReadingKey} from './fieldLivePresentation.mjs';
import {readRowOrder,writeRowOrder} from './fieldRowOrder.mjs';
import {createReadingRemovalEvent,eligibleRemoval} from './fieldReadingRemoval.mjs';
import {summarizeRecordedRows,writeCardSummary,writeInProgress} from './fieldCardSummary.mjs';
import {rememberSuccessfulItemSelection} from './fieldItemUsage.mjs';
import {createFieldSendPreparation} from './fieldSendPreparation.mjs';
import './FieldWorkflowFifth.css';
const emptyCatalog=Object.freeze({status:'idle',items:[],complete:false,error:null});
// While the connection is gone the one offline line speaks for the lost answer: the unknown-result toast (with its manual 結果を確認)
// would only fail now, and its row would turn red over a value that is safe in the journal. Everything else still shows.
const offlineQuiet=(offline,notice)=>offline&&['readingUnknown','pending'].includes(notice?.kind)?null:notice;
const recordedCopy={ja:'記録しました',zh:'已记录',en:'Recorded',vi:'Đã ghi nhận'};

// Composition only: the original connection retains qualifications, children,
// requests, leases and raw queues. The 2.7 packet owns page design.
export function FieldLiveConnected({session,parent,connection,work,reading,raw,drafts,removal,removalState,submitState,catalog,locale,onLocale,readingCopy,pageState,onHome,showIds=false,autoOpenSend=false,onAutoSendDone,autoCatalogFor=null,onPlate,resendNeeded=false}){
 const catalogState=useSyncExternalStore(listener=>catalog?.subscribe(listener)||(()=>{}),
  ()=>catalog?.getSnapshot()||emptyCatalog,()=>catalog?.getSnapshot()||emptyCatalog);
 // The host may own the page: this view is unmounted while the work re-reads, and a local state would drop the screen back to detail.
 const localPage=useState('detail'),[page,setPage]=pageState||localPage,[inputTarget,setInputTarget]=useState('weight');
 const [failure,setFailure]=useState(null),[removing,setRemoving]=useState(false),[removeAsk,setRemoveAsk]=useState(null);
 const [recordNotice,setRecordNotice]=useState(null);
 const [preparingSend,setPreparingSend]=useState(false);
 const recordFeedback=useMemo(()=>createFieldRecordFeedback({session,connection,parent,onRecorded:setRecordNotice}),[session,connection,parent]);
 useEffect(()=>{recordFeedback.activate();return ()=>recordFeedback.dispose();},[recordFeedback]);
 useEffect(()=>{if(!recordNotice)return;const timer=setTimeout(()=>setRecordNotice(null),1400);return ()=>clearTimeout(timer);},[recordNotice]);
 // A pending deletion question is answered "no" if this screen goes away.
 const askRef=useRef(null);askRef.current=removeAsk;
 useEffect(()=>()=>{askRef.current?.resolve(false);},[]);
 const identity={workId:work.workId,...work.view.kernel.result.summary};
 const owningWork=connection.getController()===parent&&parent.getSnapshot()===work;
 const owningDrafts=owningWork&&connection.getReadingDrafts()===drafts?drafts:[];
 const localDrafts=owningDrafts.map(row=>({...row,workId:work.workId}));
 // Keep the order this terminal shows its own rows in (creation order), so a reload shows it at once.
 const numberedKeys=JSON.stringify([...localDrafts].filter(d=>d.state.lineId&&d.state.readingId).sort((a,b)=>a.number-b.number)
  .map(d=>liveReadingKey({workId:work.workId,lineId:d.state.lineId,readingId:d.state.readingId})));
 const [savedOrder,setSavedOrder]=useState(()=>readRowOrder(work.workId));
 useEffect(()=>{setSavedOrder(readRowOrder(work.workId));},[work.workId]);
 useEffect(()=>{const keys=JSON.parse(numberedKeys);if(!keys.length)return;writeRowOrder(work.workId,keys);setSavedOrder(readRowOrder(work.workId));},[work.workId,numberedKeys]);
 const rows=projectLiveReadings({work,catalogItems:catalogState.items,catalogNames:catalogState.names,localDrafts,savedOrder});
 // Translated names change without the products' masterRevision: re-read them quietly when the detail opens (display only;
 // a recorded reading never turns dirty and nothing is sent again).
 useEffect(()=>{if(catalogState.status==='ready')bindings.actions.catalogRead?.('refreshNames');},[work.workId,catalogState.status==='ready']);
 // Remember (display only) what this terminal has recorded, for the home card; only from a ready work with its verified view.
 const cardCargo=work.workId&&work.view?.workId===work.workId&&work.status==='ready'?JSON.stringify(summarizeRecordedRows(rows)):null;
 useEffect(()=>{if(cardCargo!==null)writeCardSummary(work.workId,JSON.parse(cardCargo));},[work.workId,cardCargo]);
 const cardInProgress=work.workId&&work.view?.workId===work.workId&&work.status==='ready'?rows.some(row=>!row.recorded):null;
 useEffect(()=>{if(cardInProgress!==null)writeInProgress(work.workId,cardInProgress);},[work.workId,cardInProgress]);
 // The office changed the item's master data: the cached catalog is stale, so it is read again before the person tries once more.
 const report=(code,options)=>{setFailure({parent,workId:work.workId,reading:options?.work?null:reading,code});if(code==='FIELD_MASTER_CHANGED')bindings.actions.catalogRead?.('loadFirst');};
 const bindings=createFieldLiveBindings({session,connection,parent,reading,removal,catalog,onFailure:report});
 const preparation=useMemo(()=>createFieldSendPreparation({session,connection,parent,catalog,onFailure:(...args)=>report(...args)}),[session,connection,parent,catalog,work.workId]);
 const capabilities={...bindings.capabilities,prepareSend:!preparingSend&&preparation.canPrepare(),
  ...(preparingSend?{input:false,deduction:false,tare:false,dustRate:false,record:false,next:false,selectProduct:false,beginWeightOnly:false,sendOffice:false}: {})};
 // The entry table is the first screen of a new work (rows empty, tap a row to pick the item): no automatic jump to a picker.
 // The item names on the rows (and the carried item) need the catalog: read its first page as soon as the work is on screen.
 useEffect(()=>{if(catalogState.status==='idle'&&catalogState.items.length===0)bindings.actions.catalogRead?.('loadFirst');},[catalogState.status,catalogState.items.length,work.workId]);
 const settled=owningDrafts.every(row=>!row.controller.hasPending())&&!reading.hasPending()&&!removal?.hasPending();
 const open=owningWork&&work.status==='ready'&&work.view.kernel.result.state.lifecycle==='open';
 const canRemove=(lineId,readingId)=>{
  const current=connection.getReadingController(),currentRaw=current?.getSnapshot();
  return connection.getController()===parent&&parent.getSnapshot().workId===work.workId&&
   session.getSnapshot().status==='paired'&&!session.getSnapshot().error&&!removal?.hasPending()&&
   connection.getReadingDrafts().every(row=>!row.controller.hasPending()&&(row.state.lineId===null||row.state.status==='recorded'))&&
   !current?.hasPending()&&(!currentRaw?.lineId||currentRaw.status==='recorded')&&
   typeof connection.removeReading==='function'&&eligibleRemoval(parent.getSnapshot(),lineId,readingId);
 };
 const removalCallbacks=useRef();removalCallbacks.current={canRemove,report,parent,connection,workId:work.workId};
 const removalEvent=useMemo(()=>createReadingRemovalEvent({
  getScope:()=>[removalCallbacks.current.connection.getController(),removalCallbacks.current.parent.getSnapshot().workId],
  canRemove:(...args)=>removalCallbacks.current.canRemove(...args),confirmRemoval:()=>new Promise(resolve=>setRemoveAsk({resolve})),
  onRemoveReading:(...args)=>removalCallbacks.current.connection.removeReading(...args),
  onFailure:()=>{const c=removalCallbacks.current;if(c.connection.getController()===c.parent&&c.parent.getSnapshot().workId===c.workId)c.report('FIELD_READING_UNAVAILABLE');},onBusy:setRemoving,
 }),[]);
 const rowCapabilities=Object.fromEntries(rows.map(row=>[row.key,{correct:row.recorded&&bindings.canCorrect(row.scope),
  select:open&&settled&&typeof connection.selectReading==='function'&&owningDrafts.some(local=>local.state.lineId===row.scope.lineId&&local.state.readingId===row.scope.readingId),
  remove:!removing&&canRemove(row.scope.lineId,row.scope.readingId)}]));
 const navigationFlight=useRef(null);
 const currentScope=()=>session.getSnapshot().status==='paired'&&!session.getSnapshot().error&&
  connection.getController()===parent&&parent.getSnapshot().workId===work.workId;
 // Resolves true once the current reading holds the picked item locally (or with the pick's own outcome, whichever comes first).
 // fresh (a new row): the held item must be on a reading other than the one current before the start (前と同じ already holds that item).
 const pickedLocally=(settled,product,fresh=null)=>new Promise(resolve=>{
  let done=false,timer=null;
  const finish=value=>{if(done)return;done=true;clearInterval(timer);resolve(value);};
  const holds=()=>{const now=connection.getReadingController()?.getSnapshot();return !!now&&now.draft?.itemId===product.productId&&now.draft?.unitCode===product.unitCode&&(!fresh||fresh(now));};
  // A locally accepted pick may settle false after the weight page is open.
  // Keep that input and any specific refusal already reported by the binding.
  const failedPick=()=>{if(currentScope())setFailure(previous=>previous?.parent===parent&&previous.workId===work.workId?previous:
   {parent,workId:work.workId,reading:null,code:'FIELD_READING_UNAVAILABLE'});};
  Promise.resolve(settled).then(ok=>{if(ok===false)failedPick();finish(ok);},error=>{
   failedPick();if(!done){done=true;clearInterval(timer);resolve(Promise.reject(error));}
  });
  const until=Date.now()+15000;timer=setInterval(()=>{if(holds())finish(true);else if(Date.now()>until)clearInterval(timer);},30);
  if(holds())finish(true);
 });
 const moveAfter=async(operation,next)=>{
  if(navigationFlight.current||!currentScope())return false;
  const token={};navigationFlight.current=token;setFailure(null);
  try{if(await operation()&&currentScope()){setPage(next);return true;}return false;}
  finally{if(navigationFlight.current===token)navigationFlight.current=null;}
 };
 // After 送出 a new reading needs its item first: ask for it on the catalog page instead of opening a blank weight page.
 const startNext=target=>{
  if(bindings.needsItem()){if(currentScope()){setFailure(null);setPage('catalog');}return false;}
  return moveAfter(()=>bindings.actions.nextReading(target),'weight');
 };
 const navigate=next=>{
  if(!currentScope()||!['detail','weight','catalog','plate'].includes(next))return;
  if(next==='weight'&&!raw.lineId)return startNext({workId:work.workId});
  setPage(next);
 };
 // 結果を確認 / 同じ内容で送り直す from the bar: when the lost answer turns out to be the record, go back to the detail page.
 const settleThenMove=run=>async scope=>{const ok=await run(scope);const next=currentScope()?pageAfterQuery(reading.getSnapshot()):null;if(next)setPage(next);return ok;};
 // 続きを入力: once the restored draft is editable again, go to the weight page (one tap, not two).
 const resumeThenMove=run=>async scope=>{const ok=await run(scope);if(ok&&currentScope()&&raw.lineId)setPage('weight');return ok;};
 // Update the detail only after the exact send has been confirmed and locally settled. Unknown,
 // rejected or stale callbacks stay on the current work with their recovery action.
 const sentThenDetail=run=>async scope=>{
  const ok=await run(scope);
  if(ok&&currentScope()&&connection.getSubmitController?.()?.getSnapshot().status==='sent')setPage('detail');
  return ok;
 };
 const status={...bindings.actions.status,
  ...(bindings.actions.status.querySubmit?{querySubmit:{...bindings.actions.status.querySubmit,run:sentThenDetail(bindings.actions.status.querySubmit.run)}}:{}),
  ...(bindings.actions.status.resumeReading?{resumeReading:{...bindings.actions.status.resumeReading,run:resumeThenMove(bindings.actions.status.resumeReading.run)}}:{}),
  ...(bindings.actions.status.queryReading?{queryReading:{...bindings.actions.status.queryReading,run:settleThenMove(bindings.actions.status.queryReading.run)}}:{}),
  ...(bindings.actions.status.replayReading?{replayReading:{...bindings.actions.status.replayReading,run:settleThenMove(bindings.actions.status.replayReading.run)}}:{})};
 const actions={...bindings.actions,status,navigate,home:typeof onHome==='function'?()=>{if(currentScope())onHome();}:undefined,
  openPlate:typeof onPlate==='function'?()=>{if(currentScope())onPlate();}:undefined,target:field=>{if(field==='weight'||field==='deductionWeight'||['tareWeight','dustRate'].includes(field)&&capabilities.fullMeasurement)setInputTarget(field);},
  ...(bindings.actions.sendToOffice?{sendToOffice:sentThenDetail(bindings.actions.sendToOffice)}:{}),
  prepareSend:async target=>{
   if(navigationFlight.current||!currentScope())return false;
   const token={};navigationFlight.current=token;setPreparingSend(true);
   try{return await preparation.prepare(target)&&currentScope();}
   finally{if(navigationFlight.current===token)navigationFlight.current=null;setPreparingSend(false);}
  },
  beginWeightOnly:target=>moveAfter(()=>bindings.actions.beginWeightOnly(target),'detail'),
  rawInput:(...args)=>{setFailure(null);return bindings.actions.rawInput(...args);},
  selectProduct:(target,product)=>moveAfter(()=>{
   const result=bindings.actions.selectProduct(target,product);
   // A first selection may assign IDs or replace a recorded child immediately.
   // Capture that actual target before awaiting; unknown may only accept local intent.
   const selected=connection.getReadingController(),identity=selected?.getSnapshot();
   const settled=rememberSuccessfulItemSelection(result,product.productId,()=>{
    const now=selected?.getSnapshot();
    return currentScope()&&connection.getReadingController()===selected&&!!identity?.lineId&&!!identity.readingId&&
     now.lineId===identity.lineId&&now.readingId===identity.readingId&&now.status==='ready'&&
     now.pendingCount===0&&!selected.hasPending()&&now.draft.itemId===product.productId&&now.draft.unitCode===product.unitCode;
   });
   // The pick's promise settles only when the whole reading queue drains, and every key typed meanwhile joins that queue.
   // Waiting for it kept the page on 品目 (and the 6 s optimistic fallback then laid the item sheet back over the keys).
   // Open the weight page as soon as the current reading holds this item locally; a later refusal is still reported.
   return pickedLocally(settled,product);
  },'detail'),
  nextReading:startNext,
  // New row from the detail: back on the detail as soon as the new reading holds the chosen item locally (as for a pick).
  startWithProduct:(target,product)=>moveAfter(()=>{
   const beforeId=connection.getReadingController()?.getSnapshot().readingId??null;
   return pickedLocally(bindings.actions.startWithProduct(target,product),product,now=>!!now.readingId&&now.readingId!==beforeId);
  },'detail'),
  selectReading:target=>{setRecordNotice(null);return moveAfter(()=>bindings.actions.selectReading(target),'detail');},
  correctReading:target=>{setRecordNotice(null);return moveAfter(()=>bindings.actions.beginCorrection(target),'detail');},
  cancelCorrection:target=>moveAfter(()=>bindings.actions.cancelCorrection(target),'detail'),
  recordReading:target=>moveAfter(()=>recordFeedback.run(target,reading,()=>bindings.actions.recordReading(target)),'detail'),
  recordAndNext:target=>moveAfter(async()=>{
   if(reading.getSnapshot().correcting===true)return bindings.actions.recordAndNext(target);
   // Report the confirmed old reading before the next draft starts. A refusal
   // of that next draft keeps its original failure message and false result.
   if(!await recordFeedback.run(target,reading,()=>bindings.actions.recordReading(target)))return false;
   return bindings.actions.nextReading({workId:target.workId});
  },'weight'),
  newWork:target=>bindings.actions.newWork(target),
  removeReading:target=>{
   if(target.workId!==work.workId)return;
   return removalEvent(target.lineId,target.readingId);
  }};
 // The connection is gone: the browser says so, or the background reads of the held view keep failing (the work controller keeps
 // that verified view on screen and marks readFailed). The page and rows stay; every write is frozen (fieldOfflineFreeze.mjs).
 const browserOffline=useBrowserOffline();
 const offline=browserOffline||work.readFailed===true;
 // Back online: settle a send whose answer was lost, by itself (DT3 2026-10-12: nothing was resent until 結果を確認 was tapped).
 // The same recovery the toast offers, in its order: ask the server with the original key; only when it cannot tell, send the
 // very same original again (same requestId and bytes: the server applies it at most once). The keys typed meanwhile are queued
 // behind that original in the controller's journal and follow it. Never a new write; a failure just waits for the next try.
 // The same holds for a settled answer whose follow-up read failed: re-read (read only), then the queued keys go.
 const unknownLine=raw.lineId&&(raw.status==='unknown'||raw.status==='blocked'&&raw.error==='FIELD_READING_SNAPSHOT_FAILED')?`${raw.lineId}/${raw.readingId}/${raw.status}`:null;
 const recoverRef=useRef(null);recoverRef.current={reading,currentScope,connection};
 useEffect(()=>{
  if(!unknownLine)return undefined;
  let stopped=false,flight=false;
  const attempt=async()=>{
   const {reading:target,currentScope:inScope,connection:conn}=recoverRef.current;
   const now=target.getSnapshot(),unread=now.status==='blocked'&&now.error==='FIELD_READING_SNAPSHOT_FAILED';
   if(stopped||flight||!inScope()||conn.getReadingController()!==target||now.status!=='unknown'&&!unread)return;
   if(typeof navigator!=='undefined'&&navigator.onLine===false)return;
   flight=true;
   try{
    if(unread){if(typeof target.refresh==='function')await target.refresh();}
    else if(conn.canReplayReading?.(target)===true)await conn.replayReading(target);
    else if(typeof target.queryPending==='function')await target.queryPending();
   }
   catch{/* still cannot tell (or still offline): the next try asks again */}
   finally{flight=false;}
  };
  const timer=setInterval(attempt,2000);
  const onOnline=()=>{attempt();};
  if(typeof window!=='undefined')window.addEventListener('online',onOnline);
  return ()=>{stopped=true;clearInterval(timer);if(typeof window!=='undefined')window.removeEventListener('online',onOnline);};
 },[unknownLine,reading]);
 // A work-level failure (reading null) outlives the draft it came from; a reading-level one belongs to that controller only.
 const currentFailure=failure?.parent===parent&&failure.workId===work.workId&&(failure.reading===null||failure.reading===reading);
 // A server refusal of the first reading after 送出 (e.g. the work moved) is told apart from a local failure.
 const refused=currentFailure&&typeof failure.code==='string'&&!failure.code.startsWith('FIELD_READING_')&&!failure.code.startsWith('FIELD_REMOVAL_');
 const inputError=currentFailure?(failure.code==='FIELD_READING_UNIT_CONFLICT'?readingCopy.conflict:refused?(liveCopy[locale]||liveCopy.ja)[failure.code==='FIELD_MASTER_CHANGED'?'masterChanged':'reopenFailed']:readingCopy.failed):'';
 const visibleRecordNotice=recordNotice&&recordFeedback.matchesWork(recordNotice);
 return <><FieldLiveCompact layout="t4" {...{page,locale,onLocale,identity,rows,reading:raw,catalog:catalogState,capabilities,rowCapabilities,actions,inputError,showIds,autoOpenSend,onAutoSendDone,removeConfirm:removeAsk?{onConfirm:()=>{removeAsk.resolve(true);setRemoveAsk(null);},onCancel:()=>{removeAsk.resolve(false);setRemoveAsk(null);}}:null,sent:connection.isWorkSent?.(work.workId)===true}}
  // An ACK read closes the write capability temporarily, not the chosen kg
  // input field. The original capability/action guards still own all writes.
  inputTarget={inputTarget!=='weight'&&raw.draft?.unitCode!=='kg'&&!(capabilities.fullMeasurement&&!raw.draft?.itemId&&raw.draft?.unitCode==='')?'weight':inputTarget}
  entryToken={reading} entryWorkToken={parent}
  entryScopeValid={currentScope()&&connection.getReadingController()===reading&&['ready','loading'].includes(work.status)&&work.view?.kernel.result.state.lifecycle==='open'&&!removal?.hasPending()}
  notice={offlineQuiet(offline,liveNotice({session:session.getSnapshot(),work,reading:raw,removal:removalState,durable:connection.isDurable?.()===true,resumable:connection.canResumeReading?.(reading)===true,
   replay:{reading:connection.canReplayReading?.(reading)===true,create:connection.canReplayCreate?.()===true},submit:submitState}))} offline={offline} resendNeeded={resendNeeded}/>
  <span role="status" aria-live="polite" aria-atomic="true"
   data-field-record-feedback={visibleRecordNotice?'true':undefined} data-reading-id={visibleRecordNotice?recordNotice.readingId:undefined}
   style={{position:'fixed',top:8,left:'25%',transform:'translateX(-50%)',zIndex:60,pointerEvents:'none',padding:visibleRecordNotice?'6px 14px':0,borderRadius:12,background:'#ecfdf5',color:'#166534',fontSize:16,fontWeight:700}}>
   {visibleRecordNotice?(recordedCopy[locale]||recordedCopy.ja):''}
  </span></>;
}
