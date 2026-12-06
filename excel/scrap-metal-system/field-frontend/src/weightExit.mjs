import {putVisitDraftReading} from './visitRecords.mjs';
// Demo-local publication of raw only. No finish, numeric conversion, backend
// request, credentials, lease or persistence. Owner controls the page transition.
export function checkpointWeightExit({visit,draft,actor,allocateId,canCheckpoint}) {
 try {
  if(canCheckpoint!==true||!visit||visit.archived)throw new Error('入力内容を保持しています。現在の明細を確認してください。');
  if(!draft||['item','weight','deduction'].some(k=>typeof draft[k]!=='string'))throw new Error('原入力を確認してください。');
  const presentId=draft.readingId;
  if(presentId!==undefined&&(typeof presentId!=='string'||!presentId))throw new Error('明細の識別を確認してください。');
  if(presentId===undefined&&draft.item===''&&draft.weight===''&&draft.deduction==='')return {ok:true,visit,draft};
  const id=presentId??allocateId();
  if(presentId===undefined&&visit.fieldDraftReadings?.some(row=>row.id===id))throw new Error('明細の識別が重複しています。');
  const next=putVisitDraftReading(visit,id,{name:draft.item,weight:draft.weight,deduction:draft.deduction},actor);
  return {ok:true,visit:next,draft:{...draft,readingId:id},visibleId:id};
 }catch(error){return {ok:false,visit,draft,error:error.message};}
}
