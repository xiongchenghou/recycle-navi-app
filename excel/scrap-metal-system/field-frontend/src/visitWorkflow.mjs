import { hasPlateNumber } from './plateRules.mjs';
import { hasSlipLines } from './bigScale.mjs';
export function fieldLocked(visit,role) { return role==='field'&&Boolean(visit.officeStarted); }
// What a role may still change on a visit: fieldLocked (office took over, field view), editBlocked (+ formal
// slips / split closed / done), vehicleLocked (B12: vehicle details stay open until a number exists).
// Used for the active visit and for a return point (H2-Quick) alike.
export function visitLocks(visit,role,{slips=false,closed=false}={}) {
  const locked=fieldLocked(visit,role);
  const editBlocked=Boolean(locked||closed||slips||visit.status==='現場完了');
  return {fieldLocked:locked,editBlocked,vehicleLocked:Boolean(locked||(editBlocked&&hasPlateNumber(visit.plate)))};
}
export function transitionVisit(visit,event,{role,formalBlocked=false,actor}={}) {
  if(visit.archived||formalBlocked||visit.status==='現場完了')throw new Error('正式単・完了状態を確認してください。この操作はできません。');
  let patch;
  if(event==='start'){
    if(role!=='office'||!['内場待ち','現場作業中'].includes(visit.status)||visit.officeStarted)throw new Error('内場待ちの来場を内場で選んでください。');
    patch={officeStarted:true,status:'内場待ち',hasBeenSubmitted:true};
  }else if(event==='return'){
    if(role!=='office'||!visit.officeStarted)throw new Error('対応中の来場だけ修正へ戻せます。');
    patch={officeStarted:false,status:'要修正'};
  }else if(event==='withdraw'){
    if(!['field','office'].includes(role)||visit.status!=='内場待ち'||visit.officeStarted)throw new Error('内場が未対応の来場だけ、提出を取り下げられます。');
    patch={officeStarted:false,status:'現場作業中'};
  }else if(event==='submit'){
    if(!['field','office'].includes(role)||visit.officeStarted||!['現場作業中','要修正'].includes(visit.status))throw new Error('この来場は送信できません。内場の対応状態を確認してください。');
    // 明細 = small items + assigned 大秤 loads (bigScale.mjs hasSlipLines — the same count as 入力中 · N 品目).
    if(!hasSlipLines(visit))throw new Error('品目と重量を1件以上記録してください。');
    if(visit.fieldDraftReadings?.length)throw new Error('未入力の明細があります。品目と重量を確認してください。');
    patch={officeStarted:false,status:'内場待ち',hasBeenSubmitted:true};
  }else throw new Error('不明な操作です。');
  return {...visit,...patch,workflowHistory:[...(visit.workflowHistory||[]),{event,actor,time:new Date().toLocaleString('ja-JP')}]};
}
