import { fieldLocked } from './visitWorkflow.mjs';
import { demoMassBound } from './demoMassAllocation.mjs';
import { projectFieldReadings } from './fieldReadingOrder.mjs';

// This is the local demo notebook, not an authoritative FIELD/producer removal.
// Display names and ordinals never address an individual reading.
export function removableVisitReading(visit, intent, context = {}) {
  if(!visit || context.role!=='field' || context.activeId!==visit.id || intent?.visitId!==visit.id || typeof intent.readingId!=='string' || !intent.readingId)
    throw new Error('明細の識別を確認してください。');
  if(context.offline || context.conflict || context.formalBlocked || visit.archived || fieldLocked(visit,context.role) || visit.status==='現場完了')
    throw new Error('現在の来場状態では、この計量を削除できません。');
  const id=intent.readingId, entries=projectFieldReadings(visit).filter(entry=>entry.id===id);
  const sources=(visit.fieldReadingSources||[]).filter(source=>source.id===id);
  if(entries.length!==1 || entries[0].kind!=='recorded' || sources.length!==1 || (visit.removedItems||[]).some(record=>record.item.readingIds?.includes(id)) || (visit.removedFieldDraftReadings||[]).some(record=>record.id===id))
    throw new Error('元の計量が見つからないか、識別が重複しています。');
  const entry=entries[0],row=entry.row;
  if(!row.readingIds || row.readingIds.length!==row.weights.length || (row.deductions&&row.deductions.length!==row.weights.length) || (row.recorders&&row.recorders.length!==row.weights.length))
    throw new Error('明細の識別を確認してください。');
  if(demoMassBound(visit,id))throw new Error('控除・分出と関連する計量は削除できません。履歴を確認してください。');
  return entry;
}
export function canRemoveVisitReading(visit,intent,context) {
  try{removableVisitReading(visit,intent,context);return true;}catch{return false;}
}
function removeSingleVisitReading(visit, actor, {intent,expectedVisit,context}) {
  const {row,index,itemIndex}=removableVisitReading(visit,intent,context);
  if(JSON.stringify(visit)!==expectedVisit)throw new Error('記録が更新されました。現在の明細を確認してください。');
  if(typeof actor!=='string'||!actor.trim())throw new Error('記録者を確認してください。');
  const keep=values=>values.filter((_,i)=>i!==index);
  const item={...row,weights:[row.weights[index]],readingIds:[intent.readingId],recorders:[row.recorders?.[index]||row.by],...(row.deductions?{deductions:[row.deductions[index]]}:{})};
  const remaining={...row,weights:keep(row.weights),readingIds:keep(row.readingIds),...(row.recorders?{recorders:keep(row.recorders)}:{}),...(row.deductions?{deductions:keep(row.deductions)}:{})};
  return {...visit,items:visit.items.flatMap((value,i)=>i===itemIndex?(remaining.weights.length?[remaining]:[]):[value]),
    changedAfterHandoff:visit.hasBeenSubmitted||visit.status==='内場待ち'||visit.changedAfterHandoff,
    removedItems:[...(visit.removedItems||[]),{item,actor,time:new Date().toLocaleString('ja-JP')}]};
}
export function removeVisitItem(visit, name, expectedItems, actor, selection) {
  if(selection!==undefined)return removeSingleVisitReading(visit,actor,selection);
  if(visit.archived)throw new Error('この来場は作業一覧から外されています。');
  if(JSON.stringify(visit.items)!==expectedItems)throw new Error('記録が更新されました。現在の明細を確認してください。');
  const item=visit.items.find(row=>row.name===name);
  if(!item)throw new Error('対象の品目が見つかりません。');
  return {...visit,items:visit.items.filter(row=>row.name!==name),changedAfterHandoff:visit.hasBeenSubmitted||visit.status==='内場待ち'||visit.changedAfterHandoff,
    removedItems:[...(visit.removedItems||[]),{item:{...item,weights:[...item.weights],...(item.deductions ? {deductions:[...item.deductions]} : {}),recorders:item.weights.map((_,i)=>item.recorders?.[i]||item.by)},actor,time:new Date().toLocaleString('ja-JP')}]};
}
