import {createFieldLiveBindings} from './fieldLiveBindings.mjs';

// One explicit UI intent over the existing reading controllers. It creates no
// request IDs, retries, business state or journal; each controller owns its record.
// The actual send remains a separate, human-confirmed existing action.
export function createFieldSendPreparation({session,connection,parent,catalog=null,onFailure=()=>{}}){
 const workId=parent.getSnapshot().workId;
 let flight=false;
 const current=()=>session.getSnapshot().status==='paired'&&!session.getSnapshot().error&&connection.getController()===parent&&
  parent.getSnapshot().workId===workId&&parent.getSnapshot().status==='ready'&&parent.getSnapshot().view?.kernel.result.state.lifecycle==='open';
 const rows=()=>connection.getReadingDrafts?.()||[];
 const canPrepare=()=>current()&&!connection.getRemovalController?.()?.hasPending()&&rows().every(row=>!row.needsReview&&!row.controller.hasPending()&&
  (row.state.lineId===null||row.state.status==='recorded'||row.state.status==='ready'&&row.state.canRecord===true));
 const fingerprint=state=>JSON.stringify([state.lineId,state.readingId,state.draft]);
 return {canPrepare:()=>!flight&&canPrepare(),async prepare(scope){
  if(flight||scope?.workId!==workId||!canPrepare())return false;
  flight=true;
  const originals=rows().filter(row=>row.state.lineId!==null&&row.state.status!=='recorded')
   .map(row=>({controller:row.controller,raw:fingerprint(row.state)}));
  try{
   for(const original of originals){
    if(!current()||!canPrepare()||!rows().some(row=>row.controller===original.controller)||fingerprint(original.controller.getSnapshot())!==original.raw)return false;
    const target=original.controller,selected=connection.getReadingController();
    if(selected!==target)await connection.selectReading(target,selected);
    if(!current()||connection.getReadingController()!==target||fingerprint(target.getSnapshot())!==original.raw)return false;
    const state=target.getSnapshot(),bindings=createFieldLiveBindings({session,connection,parent,reading:target,catalog,onFailure:code=>onFailure(code,{work:true})});
    if(!await bindings.actions.recordReading({workId,lineId:state.lineId,readingId:state.readingId}))return false;
   }
   return current()&&connection.canSendToOffice?.()===true;
  }catch{if(current())onFailure('FIELD_READING_UNAVAILABLE',{work:true});return false;}
  finally{flight=false;}
 }};
}
