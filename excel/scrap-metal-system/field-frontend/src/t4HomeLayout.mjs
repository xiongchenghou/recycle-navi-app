// T4 home (v19 #home) layout and truck words, as pure functions.
export const CAR_W=200,CAR_H=150,GAP_X=40,GAP_Y=36,DRAG_START=6;
// The draft's default slot for the i-th car in a zone of the given width.
export function t4SlotPosition(index,zoneWidth){
 const cols=Math.max(1,Math.floor((zoneWidth-24+GAP_X)/(CAR_W+GAP_X)));
 return {x:24+(index%cols)*(CAR_W+GAP_X),y:24+Math.floor(index/cols)*(CAR_H+GAP_Y)};
}
// 現場作業中 (green) / 入力中 (blue) / 送信済み (grey). A card whose state is not yet verified, or that the office is
// handling, is shown grey with its own words; it never claims to be sent or being entered.
export function t4TruckState(visit){
 if(visit.evidenceStatus||visit.officeStarted)return {state:'sent',label:visit.fieldStageLabel,ja:null};
 if(visit.status==='内場待ち')return {state:'sent',ja:'送信済み'};
 if(visit.inProgress||visit.localCargo?.length)return {state:'busy',ja:'入力中'};
 return {state:'work',ja:'現場作業中'};
}
export function t4TruckCargo(visit){
 const cargo=Array.isArray(visit.localCargo)?visit.localCargo:[];
 if(!cargo.length)return '';
 if(!cargo.every(row=>row.unit==='kg'&&Number.isFinite(Number(row.value))))return `${cargo.length} 品目`;
 const total=Math.round(cargo.reduce((sum,row)=>sum+Number(row.value),0)*1000)/1000;
 // At least one decimal, as the draft prints it; a total with more decimals keeps them.
 return `${cargo.length} 品目 · ${(String(total).split('.')[1]||'').length<=1?total.toFixed(1):String(total)} kg`;
}

