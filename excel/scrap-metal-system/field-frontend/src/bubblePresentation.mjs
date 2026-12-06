import { unitOf } from './catalog.mjs';
import { detailBlock, formatNetKg } from './bigScaleView.mjs';
import { formatAmount } from './visitRecords.mjs';

export function bubblePresentation(visit,field) {
  if(visit.status==='要修正')return {motion:'',label:'要修正 · 内場から'};
  if(visit.status!=='内場待ち')return {motion:'',label:''};
  if(visit.officeStarted)return {motion:field?'pulse-working':'',label:field?'内場対応中 · 閲覧のみ':'対応中'};
  return {motion:field?'':'pulse-pending',label:field?'内場受付待ち':'未対応 · 受付待ち'};
}
export function mayRemoveBubble(visit,role,formalBlocked) {
  if(visit.archived||formalBlocked||visit.officeStarted)return false;
  if(!visit.hasBeenSubmitted&&visit.status==='現場作業中')return true;
  return role==='office'&&visit.status==='内場待ち';
}

// A compact, display-only cargo preview. Keep one row visible and open the existing detail page for
// the rest. Reuse the detail's truck-scale breakdown; never treat a loaded weighing as net weight.
// Deliberately copy only name/quantity/unit — no customer, recorder, price or money fields.
export function truckCargo(visit,field) {
  if(visit.connected){const local=Array.isArray(visit.localCargo)?visit.localCargo:[];return local.length?{row:local[0],more:local.length-1}:{row:null,more:0,hidden:true};}
  const rows=(visit.items||[]).map(item=>({name:item.name,value:item.weights.reduce((sum,value)=>sum+Number(value),0),unit:unitOf(item.name)}));
  if(field&&visit.bigScale) {
    const block=detailBlock(visit.bigScale);
    rows.push(...block.rows.map(load=>({name:load.status==='item'?load.item:load.status==='garbage'?'ゴミ':'品目 未定',value:load.kg,unit:'kg',truckScale:true})));
    if(!rows.length)rows.push({name:'総重量',value:block.gross,unit:'kg',truckScale:true});
  }
  return {row:rows[0]||null,more:Math.max(0,rows.length-1)};
}

export function truckQuantity(row,connected=false) {
  if(row.truckScale)return formatNetKg(row.value);
  if(connected){
    const value=row.value;
    const valid=typeof value==='number'?Number.isFinite(value):typeof value==='string'&&/^-?\d+(?:\.\d+)?$/.test(value)&&Number.isFinite(Number(value));
    return valid?String(value):'—';
  }
  return formatAmount(row.value,row.unit);
}
