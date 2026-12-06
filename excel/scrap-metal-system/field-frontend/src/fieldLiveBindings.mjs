// The compact view is not an authority or a request owner. These closures retain
// the existing connection/controller identities and recheck them on every event.
export function createFieldLiveBindings({session,connection,parent,reading=null,removal=null,catalog=null,onFailure=()=>{}}){
 const workId=parent.getSnapshot().workId??null;
 const captured=reading?.getSnapshot();
 const lineId=captured?.lineId??null,readingId=captured?.readingId??null,itemId=captured?.draft?.itemId||null;
 const sameParent=()=>{
  const s=session.getSnapshot();
  return s.status==='paired'&&!s.error&&connection.getController()===parent&&
   (parent.getSnapshot().workId??null)===workId;
 };
 const sameChild=()=>sameParent()&&!!reading&&connection.getReadingController()===reading&&
  (reading.getSnapshot().lineId??null)===lineId&&(reading.getSnapshot().readingId??null)===readingId;
 const scopeMatches=scope=>!!scope&&scope.workId===workId&&
  (scope.lineId??null)===lineId&&(scope.readingId??null)===readingId;
 const removalBusy=()=>!!connection.getRemovalController?.()?.hasPending();
 const drafts=()=>connection.getReadingDrafts?.()||[];
 const open=()=>{
  if(!sameParent())return false;
  const s=parent.getSnapshot();
  return s.status==='ready'&&s.view?.workId===workId&&s.view.kernel.result.state.lifecycle==='open';
 };
 const otherBusy=()=>drafts().some(row=>row.controller!==reading&&row.controller.hasPending());
 const settled=()=>drafts().every(row=>!row.controller.hasPending())&&!reading?.hasPending();
 const unfinished=()=>drafts().some(row=>row.state.lineId!==null&&(row.state.status!=='recorded'||row.controller.hasPending()))||
  !!reading&&reading.getSnapshot().lineId!==null&&(reading.getSnapshot().status!=='recorded'||reading.hasPending());
 const editable=()=>open()&&sameChild()&&lineId!==null&&!removalBusy()&&!otherBusy()&&
  reading.getSnapshot().canEdit===true&&!['recorded','recording','blocked','inactive'].includes(reading.getSnapshot().status);
 const mayStart=()=>open()&&sameChild()&&!removalBusy()&&!unfinished()&&settled()&&typeof connection.startReading==='function';
 const mayNext=()=>open()&&sameChild()&&!removalBusy()&&settled()&&typeof connection.startAdditionalReading==='function'&&
  (lineId===null||editable()||reading.getSnapshot().status==='recorded');
 const mayRecord=()=>editable()&&reading.getSnapshot().canRecord===true&&reading.getSnapshot().status!=='unknown'&&settled();
 const mayNew=()=>open()&&!removalBusy()&&!unfinished()&&settled()&&typeof parent.newWork==='function';
 // A catalog with pages still to come is usable for the items already loaded (the real list is longer than one page).
 const validCatalog=()=>sameParent()&&!!catalog&&connection.getCatalogController()===catalog&&['ready','partial'].includes(catalog.getSnapshot().status)&&!catalog.getSnapshot().error;
 const fullContract=()=>validCatalog()&&catalog.getSnapshot().items.some(p=>Object.hasOwn(p,'defaultDustRateRaw'));
 const weightUnit=()=>reading.getSnapshot().draft.unitCode==='kg'||fullContract()&&!reading.getSnapshot().draft.itemId&&reading.getSnapshot().draft.unitCode==='';
 const code=error=>['FIELD_READING_UNIT_CONFLICT','FIELD_READING_INPUT_INVALID'].includes(error?.code)?error.code:'FIELD_READING_UNAVAILABLE';
 const invoke=async(check,operation,after=check,failureCheck=check)=>{
  if(!check())return false;
  try{await operation();return after();}
  catch(error){if(failureCheck())onFailure(code(error));return false;}
 };
 // After 送出 the server takes a new reading only together with its item (reopenFieldPartOnNewGoods): the last item is carried when its
 // live catalog row is at hand; otherwise the page must ask for the item first (needsItem).
 const fieldComplete=()=>parent.getSnapshot().view?.fieldState?.fieldPart?.status==='complete';
 // The item to carry: this reading's, else the last recorded reading's (the current draft is blank after a refused first write).
 const carriedId=()=>itemId??[...drafts()].reverse().find(r=>r.state.status==='recorded'&&r.state.draft?.itemId)?.state.draft.itemId??null;
 const carriedItem=()=>{const id=carriedId();return validCatalog()&&id?catalog?.getSnapshot().items.find(p=>p.productId===id)??null:null;};
 let transitionFlight=false;
 const startConfirmed=async(method,product,allowed)=>{
  if(transitionFlight||!allowed())return false;
  transitionFlight=true;let started=null;
  try{
   const pending=connection[method](product,reading);
   const target=started=connection.getReadingController(),scope=target?.getSnapshot();
   await pending;
   const now=target?.getSnapshot();
   return open()&&connection.getReadingController()===target&&!!scope?.lineId&&!!scope.readingId&&
    now.lineId===scope.lineId&&now.readingId===scope.readingId&&now.status==='ready'&&!target.hasPending();
  }catch(error){
   // A first write the server refused (reopen after 送出: MASTER_CHANGED, VERSION_CONFLICT…) retires its draft, so the child is gone:
   // the refusal is still reported, with the server's reason, so the page can say what to do.
   if(started?.getSnapshot().createRejected===true&&typeof error?.code==='string'&&error.code.startsWith('FIELD_'))onFailure(error.code,{work:true});
   else if(sameChild())onFailure(code(error));
   return false;}
  finally{transitionFlight=false;}
 };
 const input=(scope,field,value)=>invoke(()=>scopeMatches(scope)&&editable()&&
  (field==='weight'||field==='deductionWeight'&&weightUnit()||['tareWeight','dustRate'].includes(field)&&fullContract()&&weightUnit())&&typeof value==='string',
  ()=>reading.setInput(field,value));
 const queryReading=scope=>invoke(()=>scopeMatches(scope)&&sameChild()&&reading.getSnapshot().status==='unknown'&&typeof reading.queryPending==='function',()=>reading.queryPending(),sameChild);
 const queryCreate=scope=>invoke(()=>scope?.workId===workId&&sameParent()&&parent.getSnapshot().status==='create-unknown'&&typeof parent.queryCreate==='function',()=>parent.queryCreate(),sameParent);
 const removalScope=removal?{...removal.getSnapshot()}:null;
 const sameRemoval=scope=>sameParent()&&!!removal&&connection.getRemovalController()===removal&&
  scope?.workId===workId&&scope.lineId===removalScope.lineId&&scope.readingId===removalScope.readingId&&
  removal.getSnapshot().lineId===removalScope.lineId&&removal.getSnapshot().readingId===removalScope.readingId;
 const refreshReading=scope=>invoke(()=>scopeMatches(scope)&&sameChild()&&reading.getSnapshot().status==='blocked'&&reading.getSnapshot().error==='FIELD_READING_SNAPSHOT_FAILED'&&typeof reading.refresh==='function',()=>reading.refresh(),sameChild);
 const submit=()=>connection.getSubmitController?.()||null;
 const maySend=()=>sameParent()&&open()&&connection.canSendToOffice?.()===true;
 const mayQuerySubmit=()=>sameParent()&&['unknown','blocked'].includes(submit()?.getSnapshot().status)&&typeof submit()?.queryPending==='function';
 const querySubmit=scope=>invoke(()=>scope?.workId===workId&&mayQuerySubmit(),()=>submit().queryPending(),sameParent);
 const status={
  // Re-read the work now (not only after a read error): the office may have changed the slip since the field last looked.
  rereadWork:{enabled:sameParent()&&parent.getSnapshot().status==='ready',run:scope=>invoke(()=>scope?.workId===workId&&sameParent(),async()=>{await parent.refresh();removal?.dismiss?.();},sameParent)},
  querySubmit:{enabled:mayQuerySubmit(),run:querySubmit},
  queryReading:{enabled:sameChild()&&captured?.status==='unknown',run:queryReading},
  resumeReading:{enabled:sameChild()&&connection.canResumeReading?.(reading)===true,
   run:scope=>invoke(()=>scopeMatches(scope)&&sameChild()&&connection.canResumeReading?.(reading)===true,()=>connection.resumeReading(reading),()=>sameChild()&&reading.getSnapshot().canEdit===true)},
  replayReading:{enabled:sameChild()&&connection.canReplayReading?.(reading)===true,run:scope=>invoke(()=>scopeMatches(scope)&&sameChild()&&connection.canReplayReading?.(reading)===true,()=>connection.replayReading(reading),sameChild)},
  replayCreate:{enabled:sameParent()&&connection.canReplayCreate?.()===true,run:scope=>invoke(()=>scope?.workId===workId&&sameParent()&&connection.canReplayCreate?.()===true,()=>connection.replayCreate(),sameParent)},
  queryCreate:{enabled:sameParent()&&parent.getSnapshot().status==='create-unknown',run:queryCreate},
  abandonReading:{enabled:sameChild()&&connection.canAbandonReading?.(reading)===true,
   run:scope=>invoke(()=>scopeMatches(scope)&&sameChild()&&connection.canAbandonReading?.(reading)===true,
    ()=>connection.abandonUnresolved(reading),()=>sameParent(),sameParent)},
  abandonCreate:{enabled:sameParent()&&connection.canAbandonCreate?.()===true,
   run:scope=>invoke(()=>scope?.workId===workId&&sameParent()&&connection.canAbandonCreate?.()===true,
    ()=>connection.abandonCreate(),()=>sameParent(),sameParent)},
  queryRemoval:{enabled:!!removal&&removalScope.status==='unknown',run:scope=>invoke(()=>sameRemoval(scope)&&removal.getSnapshot().status==='unknown',()=>removal.queryPending(),()=>sameRemoval(scope))},
  refreshReading:{enabled:sameChild()&&captured?.status==='blocked'&&captured.error==='FIELD_READING_SNAPSHOT_FAILED',run:refreshReading},
  refreshRemoval:{enabled:!!removal&&removalScope.status==='blocked',run:scope=>invoke(()=>sameRemoval(scope)&&removal.getSnapshot().status==='blocked',()=>removal.refresh(),()=>sameRemoval(scope))},
  refreshWork:{enabled:sameParent()&&parent.getSnapshot().status==='error'&&workId!==null,run:scope=>invoke(()=>scope?.workId===workId&&sameParent()&&parent.getSnapshot().status==='error',()=>parent.refresh(),sameParent)},
 };
 const rowOf=scope=>drafts().find(row=>row.state.lineId===scope?.lineId&&row.state.readingId===scope?.readingId);
 // A recorded reading this terminal wrote, on a line the office has not adopted (the connection decides), with nothing pending.
 const correctable=scope=>{const row=rowOf(scope);return scope?.workId===workId&&open()&&!!row&&row.state.status==='recorded'&&!removalBusy()&&settled()&&
  typeof connection.beginCorrection==='function'&&connection.canCorrect?.(row.controller)===true;};
 return {
  needsItem:()=>fieldComplete()&&!carriedItem(),
  canCorrect:correctable,
  get capabilities(){return {input:editable(),fullMeasurement:fullContract(),deduction:editable()&&weightUnit(),tare:editable()&&fullContract()&&weightUnit(),dustRate:editable()&&fullContract()&&weightUnit(),
   record:mayRecord(),next:mayNext(),beginWeightOnly:mayNext()&&!fieldComplete(),sendOffice:maySend(),newWork:mayNew(),selectProduct:(editable()&&typeof connection.selectReadingProduct==='function')||mayStart(),correct:false};},
  actions:{status,rawInput:input,
   // Weight-first entry uses the same neutral append and its original lease/journal.
   // A sent work still requires its item on reopen; the new backend contract owns that change.
   beginWeightOnly:scope=>startConfirmed('startAdditionalReading',null,()=>scope?.workId===workId&&mayNext()&&!fieldComplete()),
   selectProduct:(scope,product)=>{
    const known=()=>scopeMatches(scope)&&validCatalog()&&catalog.getSnapshot().items.includes(product);
    if(editable())return invoke(()=>known()&&editable()&&typeof connection.selectReadingProduct==='function',
     ()=>connection.selectReadingProduct(product,reading),sameChild);
    return startConfirmed('startReading',product,()=>known()&&mayStart());
   },
   // In correction mode the one confirmation sends the correction (lease + correctReading), never a second completeReading.
   recordReading:scope=>invoke(()=>scopeMatches(scope)&&mayRecord(),()=>reading.getSnapshot().correcting===true?reading.submitCorrection():reading.completeReading(),()=>sameChild()&&reading.getSnapshot().status==='recorded'&&!reading.hasPending()),
   // One tap for the common rhythm: record this reading, then open the next one (nothing starts if the record did not go through).
   recordAndNext:async scope=>{
    const recorded=await invoke(()=>scopeMatches(scope)&&mayRecord(),()=>reading.completeReading(),()=>sameChild()&&reading.getSnapshot().status==='recorded'&&!reading.hasPending());
    if(!recorded)return false;
    // The same item is carried to the next reading (pre-selected, one tap to change) when its live catalog row is at hand.
    const carried=catalog?.getSnapshot().items.find(p=>p.productId===itemId)??null;
    return startConfirmed('startAdditionalReading',validCatalog()?carried:null,()=>scope?.workId===workId&&mayNext());
   },
   // 送出: the connection decides again at click time; a refused send never reaches it.
   ...(typeof connection.sendToOffice==='function'?{sendToOffice:scope=>invoke(()=>scope?.workId===workId&&maySend(),()=>connection.sendToOffice(),()=>sameParent()&&submit()?.getSnapshot().status==='sent')}:{}),
   beginCorrection:scope=>{
    const row=rowOf(scope);
    return invoke(()=>correctable(scope),()=>connection.beginCorrection(row.controller,reading),
     ()=>sameParent()&&connection.getReadingController()===row.controller&&row.controller.getSnapshot().correcting===true);
   },
   cancelCorrection:scope=>invoke(()=>scopeMatches(scope)&&sameChild()&&reading.getSnapshot().correcting===true&&typeof reading.cancelCorrection==='function',
    ()=>reading.cancelCorrection(),sameChild),
   // 次の称量 from the detail carries the last recorded item like 記録して次の称量 does (one tap 品目を変える if it differs).
   nextReading:scope=>startConfirmed('startAdditionalReading',carriedItem(),()=>scope?.workId===workId&&mayNext()),
   // An empty row tapped on the detail: the new reading starts with the item chosen on the sheet (nothing is carried), also after 送出.
   startWithProduct:(scope,product)=>startConfirmed('startAdditionalReading',product,
    ()=>scope?.workId===workId&&validCatalog()&&catalog.getSnapshot().items.includes(product)&&!!product.unitCode&&mayNext()),
   newWork:scope=>invoke(()=>scope?.workId===workId&&mayNew(),()=>parent.newWork(),()=>session.getSnapshot().status==='paired'&&connection.getController()===parent),
   selectReading:scope=>{
    const row=drafts().find(row=>row.state.lineId===scope?.lineId&&row.state.readingId===scope?.readingId);
    return invoke(()=>scope?.workId===workId&&open()&&sameChild()&&!!row&&!removalBusy()&&settled()&&
     typeof connection.selectReading==='function',()=>connection.selectReading(row.controller,reading),
     ()=>sameParent()&&connection.getReadingController()===row?.controller&&
      row.controller.getSnapshot().lineId===scope.lineId&&row.controller.getSnapshot().readingId===scope.readingId&&
      !row.controller.hasPending()&&!['unknown','blocked','inactive','recording'].includes(row.controller.getSnapshot().status));
   },
   acknowledgeReview:scope=>{
    const row=drafts().find(row=>row.state.lineId===scope?.lineId&&row.state.readingId===scope?.readingId);
    return invoke(()=>scope?.workId===workId&&sameParent()&&!!row&&row.needsReview===true&&typeof connection.acknowledgeReview==='function',
     ()=>connection.acknowledgeReview(row.controller),()=>sameParent(),sameParent);
   },
   catalogRead:method=>invoke(()=>sameParent()&&!!catalog&&connection.getCatalogController()===catalog&&
    ['loadFirst','loadMore','refreshNames'].includes(method)&&typeof catalog[method]==='function'&&catalog.getSnapshot().status!=='loading',()=>catalog[method](),sameParent),
  },
 };
}
