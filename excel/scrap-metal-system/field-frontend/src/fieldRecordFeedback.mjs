// Display proof belongs to the clicked reading, never to an initial snapshot or
// a later child. The binding's true result follows verification and local settle.
export function createFieldRecordFeedback({session,connection,parent,onRecorded}){
 let active=true,generation=0;const seen=new WeakSet(),owner={};
 const matchesWork=event=>{
  const qualification=session.getSnapshot(),work=parent.getSnapshot();
  return active&&event.owner===owner&&event.generation===generation&&qualification.status==='paired'&&!qualification.error&&
   connection.getController()===parent&&work.workId===event.workId&&work.view?.workId===event.workId&&
   work.view.atCursor?.epoch===event.epoch&&['ready','loading'].includes(work.status)&&
   work.view.kernel.result.state.lifecycle==='open';
 };
 const capture=(target,reading)=>{
  const work=parent.getSnapshot(),raw=reading.getSnapshot();
  const event={workId:work.workId,epoch:work.view?.atCursor?.epoch,lineId:raw.lineId,readingId:raw.readingId,reading,generation,owner};
  return matchesWork(event)&&work.status==='ready'&&connection.getReadingController()===reading&&
   target?.workId===event.workId&&target.lineId===event.lineId&&target.readingId===event.readingId&&
   !!event.lineId&&!!event.readingId&&Number.isSafeInteger(event.epoch)&&raw.canRecord===true&&
   raw.correcting!==true&&raw.status!=='recorded'&&!reading.hasPending()?event:null;
 };
 const recorded=event=>{
  if(!matchesWork(event)||connection.getReadingController()!==event.reading)return false;
  const raw=event.reading.getSnapshot(),work=parent.getSnapshot();
  const source=work.view.readingSources?.find(row=>row.lineId===event.lineId&&row.readingId===event.readingId);
  return work.status==='ready'&&raw.lineId===event.lineId&&raw.readingId===event.readingId&&
   raw.status==='recorded'&&!event.reading.hasPending()&&source?.sourceStatus==='AUTHORITATIVE'&&
   source.recordedSource?.sourceEpoch===event.epoch&&source.recordedSource.sourceLineId===event.lineId;
 };
 return {
  matchesWork,
  activate(){active=true;},
  dispose(){active=false;generation++;},
  async run(target,reading,operation){
   const captured=capture(target,reading),ok=await operation();
   if(ok===true&&captured&&recorded(captured)&&!seen.has(reading)){
    seen.add(reading);onRecorded(captured);
   }
   return ok;
  },
 };
}
