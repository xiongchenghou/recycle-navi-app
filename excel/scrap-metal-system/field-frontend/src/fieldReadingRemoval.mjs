// Pure guards for deleting a recorded reading from the live screen (the page asks in-page; this decides whether and runs it once).
// Local event guard only. Parent controller must revalidate server authority and the exact reading.
export function createReadingRemovalEvent({canRemove,confirmRemoval,onRemoveReading,onFailure,onBusy,getScope=()=>null}){
 let flight=false;
 return async(lineId,readingId,message)=>{
  if(flight||!canRemove(lineId,readingId))return;
  const scope=getScope();flight=true;onBusy(true);
  try{
   if(await confirmRemoval(message)!==true)return;
   const now=getScope();
   const sameScope=Array.isArray(scope)&&Array.isArray(now)?scope.length===2&&now.length===2&&scope[0]===now[0]&&scope[1]===now[1]:scope===now;
   if(!sameScope||!canRemove(lineId,readingId))return;
   await onRemoveReading(lineId,readingId);
  }catch{onFailure();}finally{flight=false;onBusy(false);}
 };
}
export function eligibleRemoval(state,lineId,readingId){
 const view=state.view,k=view?.kernel.result;
 if(state.status!=='ready'||k?.state.lifecycle!=='open'||k.summary.lifecycle!=='open')return false;
 const source=view.readingSources.find(row=>row.lineId===lineId&&row.readingId===readingId);
 const line=view.fieldState.sourceStates.find(row=>row.lineId===lineId);
 const recorded=k.state.lines[lineId]?.readings[readingId]?.recorded;
 return source?.sourceStatus==='AUTHORITATIVE'&&source.recordedSource?.source==='small'&&recorded?.source==='small'&&
   line?.coreGate==='UNADOPTED'&&line.pendingContext===null;
}
// Staff are asked in plain words; the identifiers stay out of the sentence (they remain in the request and the audit trail).
