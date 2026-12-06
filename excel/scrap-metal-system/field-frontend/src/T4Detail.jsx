import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {fastPress} from './fastPress.mjs';
import {evaluateDetailExpression,missingDetailFields,detailRowNet,detailNetTotal,placeDetailPop} from './t4DetailHelpers.mjs';
import {readingDisplay,readingMeasurement} from './fieldReadingSummary.mjs';
import {filterCatalogItems,categoryOf} from './fieldCatalogFilter.mjs';
import {homeLoadAction} from './fieldHomeLoad.mjs';
import {AbandonDialog} from './AbandonDialog.jsx';
import {bumpItemUsage,recentItems} from './fieldItemUsage.mjs';
import {T4Root,T4Lang,T4Seg,T4Dialog,T4Refresh,T4UpdateBand,t4Text,t4Hint} from './T4Parts.jsx';
import {regionLabel,kanaLabel,productLabel,withNames} from './fieldDataI18n.mjs';
import {fieldUpdateStore} from './fieldNewVersion.mjs';

// 明細 (v19 #detail): # | 品名 | 総重 | 皮重 | 雑質 % → 扣 kg | 扣重 | 純重 | ×, the keypad that opens beside the tapped
// cell, the item picker, 送信. The reading controllers, journal, leases and send stay where they were (FieldLiveConnected
// and its bindings); this file draws the draft and routes each tap to the same guarded actions.
//
// useT4DetailEntry is the local-first entry logic of the T4 entry table it replaces (reviewed and kept as it was):
// a typed value is shown at once and handed to the reading controller when it can take it (never dropped while an ACK
// read closes the input gate, never handed to a different reading); recording, 送信 and leaving wait for it.

const leaveDraftCopy={ja:'未記録の入力を保持しています',zh:'未记录的输入已保留',en:'Unrecorded input kept',vi:'Giữ dữ liệu chưa ghi'};
// The connection is gone (reads fail or the browser is offline): the page and its rows stay, but the field stops writing — every
// key, item, row, plate and 送信 is grey and a value typed but not yet handed over is dropped. That car is made by the office
// (大王 2026-10-19「断网了，外场就放弃了…直接让内场负责全单」; replaces DT3 2026-10-12「入力はこの端末に残り、自動で送ります」).
// A request already sent before the cut still settles by its own key (the same request, at most once), nothing typed after it.
// A sent visit whose plate was corrected: the server put its field part back to weighing, so it has to be sent again.
const RESEND_TEXT='車牌を直しました。内場へもう一度「送信」してください。';
const OFFLINE_TEXT='通信が切れています。この車は内場で伝票を作ります（口頭で伝えてください）';
const weightLimitCopy={
 ja:{limit:'上限超過：99999.9',retry:'⌫ / クリアで修正'},
 zh:{limit:'超过上限 99999.9',retry:'⌫ / 清空后重输'},
 en:{limit:'Over max 99999.9',retry:'⌫ / Clear to edit'},
 vi:{limit:'Vượt mức 99999.9',retry:'⌫ / Xóa để sửa'},
};
// Presentation only: preserve the original decimal draft and its precision.
const displayWeight=value=>typeof value==='string'&&value.startsWith('.')?`0${value}`:value;
// The draft prints 扣 kg with two decimals and 純重 with one. Both values are exact decimals here, so this only
// pads with zeros (雑質 kg is already rounded to 0.01; a 純重 with two decimals keeps them).
const pad=(decimal,places)=>{if(typeof decimal!=='string'||!/^-?\d+(\.\d+)?$/.test(decimal))return decimal;const [w,f='']=decimal.split('.');return f.length>=places?decimal:`${w}.${f.padEnd(places,'0')}`;};

export function useT4DetailEntry({page,locale,t,identity,sent,rows,rowCapabilities,reading,raw,catalog,capabilities,actions,
  input,inputTarget,entryToken,entryWorkToken,entryScopeValid,canInput,value,mayRecord,hasSendable,currentRow,weightEnabled,setSendOpen,offline=false}){
 const [searchOpen,setSearchOpen]=useState(false);
 const [popup,setPopup]=useState(null),[attention,setAttention]=useState(null),[flash,setFlash]=useState(null),[extraRows,setExtraRows]=useState(0),[sentItemHint,setSentItemHint]=useState(false);
 const popupRef=useRef(null),popupCloseTimer=useRef(null);popupRef.current=popup;
 useEffect(()=>()=>clearTimeout(popupCloseTimer.current),[]);
 useEffect(()=>{setPopup(null);setAttention(null);setExtraRows(0);},[identity.workId]);
 useEffect(()=>setSentItemHint(false),[identity.workId,sent,page]);
 useEffect(()=>{if(!flash)return;const id=setTimeout(()=>setFlash(null),600);return()=>clearTimeout(id);},[flash]);
 const [weightLimitReached,setWeightLimitReached]=useState(false),[prepareBusy,setPrepareBusy]=useState(false);
 const prepareFlight=useRef(false);
 const limitCopy=weightLimitCopy[locale]||weightLimitCopy.ja;
 // Local-first entry: while the reading is still syncing (item just picked, lease/line requests in flight) the keys are never dropped and
 // the screen answers at once; the typed value is handed to the controller as soon as it can take it. Nothing here touches the network.
 const [buf,setBuf]=useState(null),[queued,setQueued]=useState(null),[opt,setOpt]=useState(null),[newRow,setNewRow]=useState(false);
 const bufOwner=useRef(null);
 const restoreBufferTarget=useRef(null);
 const entryOwner={entryToken,entryWorkToken,workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId,field:inputTarget};
 const ownsEntry=owner=>!!owner&&Object.keys(entryOwner).every(key=>owner[key]===entryOwner[key]);
 const bufferCurrent=buf===null||ownsEntry(bufOwner.current);
 const sameBufferRow=scope=>!!bufOwner.current&&['workId','lineId','readingId'].every(key=>scope[key]===bufOwner.current[key]);
 const [leavePending,setLeavePending]=useState(false);
 const leaveFlight=useRef(false);
 const leaveRevision=useRef(0);
 const inputFlight=useRef(null);
 const pendingEntry=(reading?.pendingCount||0)>0||['creating','syncing'].includes(reading?.status);
 // Keys keep going into the draft while a send's answer is unknown (the connection is gone): the controller journals each value
 // and the original is settled by its own key once the connection is back (DT3 2026-10-12: typing 41.5 offline left 4 kg).
 // A correction stays local-only and is not taken while unknown.
 const entryLive=['ready','syncing'].includes(reading?.status)||reading?.status==='unknown'&&!reading?.correcting;
 // The sheet closes at once when an item is tapped; the pick runs behind it (several round trips) while the row already shows the item.
 const optimistic=!!opt&&page==='catalog';
 const inWeight=page==='weight'||optimistic||!!reading?.lineId&&reading?.status!=='recorded';
 useEffect(()=>{setLeavePending(false);return ()=>{leaveRevision.current++;};},[page,entryToken,entryWorkToken]);
 useEffect(()=>{setWeightLimitReached(false);},[identity.workId,reading?.lineId,reading?.readingId,inWeight]);
 // The optimistic marker only covers the sheet closing on the catalog page. Leaving that page (to the detail or weight page) ends it:
 // kept on the detail page, it hid the next deliberate 品名 tap's sheet for up to 6 s and then laid it back by itself (DT3 2026-10-13).
 useEffect(()=>{if(opt&&page!=='catalog')setOpt(null);},[opt,page]);
 useEffect(()=>{if(newRow&&page!=='catalog')setNewRow(false);},[newRow,page]);
 useEffect(()=>{if(!opt)return undefined;const id=setTimeout(()=>setOpt(null),6000);return ()=>clearTimeout(id);},[opt]);
 // Keep the same draft buffer when switching between weight and detail.
 // The typed value lives here first (instant, never stale, never dropped); it is handed to the controller whenever the controller can take it
 // and is dropped once the controller shows the same value.
 const [tick,setTick]=useState(0),handed=useRef({value:null,at:0});
 useEffect(()=>{if(buf===null){handed.current={value:null,at:0};return undefined;}
  // A replacement controller/reading must never receive the previous draft.
  // Keep that buffer until its original owner is selected again.
  if(!bufferCurrent||!entryScopeValid||!entryLive)return undefined;
  if(buf===value){handed.current={value:null,at:0};setBuf(null);return undefined;}
  // Hand each typed value over ONCE, from a fresh task (never from inside the controller's own notification: it is still finishing the
  // previous answer then and would queue the value without sending it); hand over again only if it still has not shown up after a while.
  const stale=Date.now()-handed.current.at>1500;
  let handoff=null;
  if(canInput&&!pendingEntry&&(handed.current.value!==buf||stale)){handed.current={value:buf,at:Date.now()};handoff=setTimeout(()=>send(buf),0);}
  const id=setTimeout(()=>setTick(n=>n+1),400);return ()=>{clearTimeout(id);if(handoff!==null)clearTimeout(handoff);};},[buf,bufferCurrent,entryScopeValid,entryToken,entryWorkToken,reading?.lineId,reading?.readingId,inputTarget,reading?.status,canInput,pendingEntry,value,tick]);
 // A key press: show it at once and, when the controller can take it right now, hand it over in the same click (like a person typing);
 // otherwise it waits in the buffer above and is handed over as soon as the controller is ready.
 const send=v=>{
  const promise=Promise.resolve().then(()=>input(v)).then(ok=>{const m=document.querySelector('[data-entry-table]');if(m)m.dataset.lastInput=`${v}:${ok}`;return ok;}).catch(()=>false);
  inputFlight.current={value:v,entryToken,entryWorkToken,promise};return promise;
 };
 const typeNow=next=>{if(offline)return;const correcting=reading?.correcting===true;
  // Capture each permitted key in the existing raw queue before a rejection can
  // close its input gate. Corrections still stay in that controller's local draft.
  const free=canInput;if(!bufferCurrent||correcting&&!canInput)return;leaveRevision.current++;setLeavePending(false);setWeightLimitReached(false);bufOwner.current=entryOwner;setBuf(next);if(free){handed.current={value:next,at:Date.now()};send(next);}};
 useEffect(()=>{if(!queued)return;
  if(queued.newRow){if(weightEnabled){actions.startWithProduct?.(queued.scope,queued.product);setQueued(null);}return;}
  if(capabilities.selectProduct===true){actions.selectProduct?.(queued.scope,queued.product);setQueued(null);}},[queued,capabilities.selectProduct,weightEnabled]);
 const current=currentRow||(inWeight?[...rows].reverse().find(row=>!row.recorded)||null:null);
 const unit=raw.unitCode||(capabilities.fullMeasurement?'kg':t.missingUnit);
 const placeholders=Math.max(0,Math.max(7+extraRows,rows.length+1)-rows.length);
 // Any empty row, at any time, opens the item sheet for a NEW row: the row is created only with the item chosen there (like PC 開単,
 // where an empty row stays empty until its 品名 is picked). Nothing is carried from the row above: 前と同じ on the sheet is the one-tap copy.
 // (Carrying the last item put the previous row's name into the next row by itself, and closing the sheet left it there — 大王 2026-10-13.)
 // If the controller cannot take it this very moment (a request settling) the tap is remembered and runs as soon as it can.
 const [wantRow,setWantRow]=useState(false);
 const openNewRow=()=>{setOpt(null);setNewRow(true);actions.navigate?.('catalog');};
 const startRow=async()=>{
  if(offline)return;
  setSentItemHint(false);
  if(!await flushEntry())return;
  if(rows.length>0&&weightEnabled&&typeof actions.startWithProduct==='function'){openNewRow();return;}
  if(rows.length===0&&capabilities.selectProduct===true){setNewRow(false);setOpt(null);actions.navigate?.('catalog');return;}
  setWantRow(true);
 };
 // A remembered tap runs as soon as the controller can take it (for a work with rows: when the next reading may start), at most a few seconds.
 useEffect(()=>{
  if(!wantRow)return undefined;
  if(rows.length>0?weightEnabled&&typeof actions.startWithProduct==='function':capabilities.selectProduct===true){setWantRow(false);if(rows.length>0)openNewRow();else{setNewRow(false);setOpt(null);actions.navigate?.('catalog');}return undefined;}
  const id=setTimeout(()=>setWantRow(false),5000);return ()=>clearTimeout(id);
 },[wantRow,weightEnabled,rows.length,capabilities.selectProduct]);
 const clearAttention=(key,field)=>{if(attention?.key===key&&attention.field===field)setAttention(null);};
 const selectRow=async row=>{
  if(!bufferCurrent){
   // Explicitly return to the retained draft's original row. Selection is
   // allowed here; flushing to the currently selected different row is not.
   const cap=rowCapabilities[row.key]||{},owner=bufOwner.current;
   if(row.recorded||!sameBufferRow(row.scope)||cap.select!==true)return false;
   const request={owner,authorized:false};restoreBufferTarget.current=request;
   const ok=await actions.selectReading?.(row.scope);
   if(!ok||restoreBufferTarget.current!==request||bufOwner.current!==owner){if(restoreBufferTarget.current===request)restoreBufferTarget.current=null;return false;}
   request.authorized=true;actions.target?.(owner.field);setTick(n=>n+1);return true;
  }
  if(!await flushEntry())return false;
  const cap=rowCapabilities[row.key]||{};
  if(current&&row.key===current.key&&(!row.recorded||reading?.correcting))return true;
  if(row.recorded)return cap.correct===true&&await actions.correctReading?.(row.scope);
  return cap.select===true&&await actions.selectReading?.(row.scope);
 };
 const pickFor=row=>async()=>{
  clearAttention(row.key,'itemId');
  if(await selectRow(row)){setPopup(null);setOpt(null);setNewRow(false);actions.navigate?.('catalog');}
 };
 const weightFor=(row,field='weight')=>async event=>{
  const anchor=event.currentTarget,rect=anchor.getBoundingClientRect();clearAttention(row.key,field);
  if(!await selectRow(row))return;
  actions.target?.(field);
  const d=readingDisplay(row),initial=buf!==null&&sameBufferRow(row.scope)&&bufOwner.current.field===field?buf:field==='weight'?(d.gross||''):(row.recorded?{deductionWeight:row.original?.deduction,tareWeight:row.original?.tare,dustRate:row.original?.dustRate}[field]:row.raw?.[field])||'';
  setPopup({anchor,rect,field,rowKey:row.key,expression:initial,closing:false,error:false});
 };
 const openBlankWeight=async(event,field='weight')=>{
  if(offline)return;
  const anchor=event.currentTarget,rect=anchor.getBoundingClientRect();
  // Batch 1 cannot reopen a sent work without an item. Guide the explicit item
  // tap without fabricating a draft, navigating or issuing a business request.
  if(sent){setSentItemHint(true);setAttention(null);return;}
  if(typeof actions.beginWeightOnly!=='function'||!await flushEntry())return;
  const ok=await actions.beginWeightOnly({workId:identity.workId});
  if(ok){actions.target?.(field);setPopup({anchor,rect,field,rowKey:null,expression:'',closing:false,error:false});}
 };
 const overlay=page==='catalog'&&!opt;
 const typedValue=bufferCurrent&&buf!==null?buf:value;
 // What is on screen must be what gets recorded: while a typed value has not reached the controller yet, recording and 確定 wait.
 const typedSynced=bufferCurrent&&(buf===null||buf===value);
 const flushEntry=async()=>{
  if(typedSynced)return true;
  if(!bufferCurrent||!entryScopeValid||!canInput||!entryLive)return false;
  const draft=buf,ok=await send(draft);
  if(ok)setBuf(old=>old===draft?null:old);
  return ok;
 };
 // Remember a tap, not a business request. The existing lease/journal/record
 // guards still decide when recording is allowed; unknown results never retry.
 const visibleDraft={...raw,[inputTarget]:typedValue};
 // The expression is a screen preview until Enter commits a decimal through
 // the existing action. Keep it out of recording, send readiness and the wire.
 const popupResult=popup?evaluateDetailExpression(popup.expression):null;
 const expressionPreview=!!popup&&ownsEntry(popup.owner)&&entryScopeValid&&bufferCurrent&&
  entryLive&&popup.rowKey===current?.key&&popup.field===inputTarget&&
  /[+-]/.test(popup.expression)&&popupResult?.ok&&Number(popupResult.value)>=0&&Number(popupResult.value)<=(popup.field==='dustRate'?100:99999.9);
 const presentedDraft=expressionPreview?{...visibleDraft,[popup.field]:popupResult.value}:visibleDraft;
 const recordKey=JSON.stringify({workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId,inputTarget,...visibleDraft});
 const recordLatest=useRef(null);
 recordLatest.current={key:recordKey,entryToken,entryWorkToken,entryScopeValid,typedSynced,actions,
  scope:{workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId}};
 const returnHome=async()=>{
  const flight=inputFlight.current;
  const waiting=typedSynced&&pendingEntry&&['creating','syncing'].includes(reading?.status)&&
   flight?.value===value&&flight.entryToken===entryToken&&flight.entryWorkToken===entryWorkToken;
  if(!typedSynced||waiting){
   setLeavePending(true);
   if(leaveFlight.current){if(typedSynced)actions.home?.();return;}
   if(!bufferCurrent||!entryScopeValid||!canInput||!entryLive)return;
   // The controller already journals queued raw input while an original is in
   // flight. Transfer this last local value before the table can unmount; an
   // unknown/rejected original retains its existing recovery and record gate.
   const leaving=recordLatest.current,revision=leaveRevision.current;leaveFlight.current=true;
   handed.current={value:buf,at:Date.now()};
   try{
    const ok=await (waiting?flight.promise:send(buf)),now=recordLatest.current;
    if(ok&&leaveRevision.current===revision&&now.key===leaving.key&&now.entryToken===leaving.entryToken&&now.entryWorkToken===leaving.entryWorkToken&&now.entryScopeValid&&now.typedSynced)now.actions.home?.();
   }catch{/* The guarded input publishes its failure; retain this screen. */}
   finally{leaveFlight.current=false;}
   return;
  }
  actions.home?.();
 };
 const currentIndex=current?rows.findIndex(row=>row.key===current.key):-1;
 const lastWithItem=(newRow?[...rows]:rows.slice(0,currentIndex>=0?currentIndex:rows.length)).reverse().find(row=>row.productId);
 const previousProduct=lastWithItem?catalog.items.find(p=>p.productId===lastWithItem.productId&&p.unitCode)||null:null;
 const usable=(row,kind)=>{if(offline)return false;const cap=rowCapabilities[row.key]||{};if(current&&row.key===current.key&&reading?.correcting)return capabilities.input===true&&reading.canEdit===true&&reading.status==='ready';if(row.recorded)return cap.correct===true;if(current&&row.key===current.key)return true;return cap.select===true;};
 // 確定: a filled but not yet recorded row (item + weight > 0) is recorded first; only when that succeeds does the question open.
 const pendingFilled=inWeight&&mayRecord&&!reading?.correcting&&typedSynced;
 const missing=missingDetailFields(rows,current?.key,visibleDraft);
 const measurementFields=['tareWeight','dustRate','deductionWeight'];
 const correctionMeasurement=reading?.correcting?missing.find(issue=>issue.key===current?.key&&measurementFields.includes(issue.field)):null;
 const measurementHint=!popup&&(correctionMeasurement||(measurementFields.includes(attention?.field)?attention:null));
 const missingHint=attention&&!measurementFields.includes(attention.field)?attention:null;
 const canConfirm=(hasSendable||pendingFilled||rows.some(row=>!!row.productId||!!row.raw?.weight))&&missing.length===0;
 const canPrepare=capabilities.prepareSend===true&&typeof actions.prepareSend==='function';
 const confirmAll=async()=>{
  if(missing.length){setAttention(missing[0]);return;}
  if(prepareFlight.current||!canConfirm||!canPrepare&&capabilities.sendOffice!==true)return;
  const origin=recordLatest.current;prepareFlight.current=true;setPrepareBusy(true);
  try{
   if(!await flushEntry())return;
   if(canPrepare){if(!await actions.prepareSend?.({workId:identity.workId}))return;}
   else if(pendingFilled){if(!await actions.recordReading?.({workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId}))return;}
   const now=recordLatest.current;
   if(now.entryWorkToken===origin.entryWorkToken&&now.scope.workId===origin.scope.workId)setSendOpen(true);
  }finally{prepareFlight.current=false;setPrepareBusy(false);}
 };

 // A normal ACK read temporarily closes the trusted input action. Keep the
 // same, still-valid draft's local keypad usable until that action returns;
 // typeNow/send below never writes while canInput is false. Recovery, a closed
 // scope and correction barriers still disable digits (Escape can always exit).
 const canBuffer=!offline&&bufferCurrent&&entryLive&&
  (canInput||reading?.canEdit===true&&!reading?.correcting&&
   (inputTarget==='weight'||(raw.unitCode==='kg'||capabilities.fullMeasurement&&!raw.itemId&&raw.unitCode==='')&&(inputTarget==='deductionWeight'||capabilities.fullMeasurement&&['tareWeight','dustRate'].includes(inputTarget))));
 useLayoutEffect(()=>{
  const request=restoreBufferTarget.current;
  if(request?.authorized&&request.owner===bufOwner.current&&sameBufferRow(entryOwner)&&
   request.owner.field===inputTarget&&entryScopeValid&&canInput&&reading?.status==='ready'&&!pendingEntry){
   bufOwner.current=entryOwner;restoreBufferTarget.current=null;setTick(n=>n+1);
  }
 },[entryToken,entryWorkToken,reading?.lineId,reading?.readingId,reading?.status,inputTarget,entryScopeValid,canInput,pendingEntry,tick]);
 useLayoutEffect(()=>{
  if(popup&&!popup.owner&&entryScopeValid&&(popup.rowKey===null||popup.rowKey===current?.key)&&popup.field===inputTarget)
   setPopup(p=>p&&!p.owner?{...p,owner:entryOwner}:p);
 },[popup,entryScopeValid,entryToken,entryWorkToken,reading?.lineId,reading?.readingId,inputTarget,current?.key]);
 const popupEnabled=!!popup&&ownsEntry(popup.owner)&&canBuffer&&entryScopeValid&&(popup.rowKey===null||popup.rowKey===current?.key)&&popup.field===inputTarget;
 const closePopup=()=>{setPopup(p=>p?{...p,closing:true}:null);clearTimeout(popupCloseTimer.current);popupCloseTimer.current=setTimeout(()=>setPopup(null),180);};
 const popupValue=next=>{
  setPopup(p=>p?{...p,expression:next,error:false}:null);
  const decimal=evaluateDetailExpression(next);
  if(decimal.ok&&!/[+-]/.test(next)&&popupEnabled){if(Number(decimal.value)>(popup.field==='dustRate'?100:99999.9)){if(popup.field==='dustRate')setPopup(p=>p?{...p,error:true}:null);else setWeightLimitReached(true);return;}typeNow(decimal.value);}
 };
 // 「車番・車牌」 / the plate chip (補改, T4 §4.1): the open keypad is committed and the typed value handed over first (the draft's
 // openPlate commits its pop), then the plate page opens in correction mode. A value that cannot be handed over keeps the page.
 const openPlate=async()=>{
  if(typeof actions.openPlate!=='function')return;
  if(popupRef.current&&!popupRef.current.closing)commitPopupRef.current?.();
  if(!await flushEntry())return;
  actions.openPlate();
 };
 const commitPopupRef=useRef(null);
 const commitPopup=expression=>{
  const p=popupRef.current;if(!p||p.closing)return;
  const result=evaluateDetailExpression(typeof expression==='string'?expression:p.expression);
  if(!result.ok||Number(result.value)<0||Number(result.value)>(p.field==='dustRate'?100:99999.9)||!popupEnabled){setPopup(v=>v?{...v,error:true}:null);return;}
  typeNow(result.value);setFlash({key:current?.key,field:p.field});closePopup();
 };
 commitPopupRef.current=commitPopup;
 // Cut off: drop what is open and what was typed but not handed over (a grey cell must not keep a value that would be sent later).
 // Back online the row shows the server's value again.
 useEffect(()=>{
  if(!offline)return;
  setBuf(null);bufOwner.current=null;handed.current={value:null,at:0};setPopup(null);setSearchOpen(false);setQueued(null);setWantRow(false);setOpt(null);setNewRow(false);setLeavePending(false);
  if(page==='catalog')actions.navigate?.(reading?.lineId&&reading?.status!=='recorded'?'weight':'detail');
 },[offline]);

 return {searchOpen,setSearchOpen,popup,attention,flash,extraRows,setExtraRows,sentItemHint,weightLimitReached,prepareBusy,limitCopy,buf,opt,setOpt,setQueued,newRow,
  optimistic,inWeight,bufferCurrent,current,unit,placeholders,startRow,pickFor,weightFor,openBlankWeight,overlay,typedValue,typedSynced,presentedDraft,
  popupResult,expressionPreview,returnHome,previousProduct,usable,missing,measurementHint,missingHint,canConfirm,canPrepare,confirmAll,popupEnabled,
  closePopup,popupValue,commitPopup,leavePending,openPlate};
}

// The draft's keypad: label + current value (+ = result) above a PC-numpad grid, next to the tapped cell.
// Keys accumulate locally first (a native key and the next touch can arrive before React paints the previous digit);
// the parent decides what reaches the reading controller. Physical keys: digits . + − Enter Backspace Delete Escape.
const POP_LABEL={weight:'総重 kg',tareWeight:'皮重 kg',dustRate:'雑質 %',deductionWeight:'扣重 kg'};
export function T4Keypad({popup,T,t,enabled,onValue,onCommit,onCancel}){
 const box=useRef(null),[place,setPlace]=useState(null),replaceFirst=useRef(true);
 const expression=popup.expression,result=evaluateDetailExpression(expression);
 const expressionRef=useRef(expression);expressionRef.current=expression;
 const emit=next=>{expressionRef.current=next;onValue(next);};
 useLayoutEffect(()=>{
  const measure=()=>{const anchor=popup.anchor?.isConnected?popup.anchor.getBoundingClientRect():popup.rect;if(!anchor||!box.current)return;
   setPlace(placeDetailPop(anchor,box.current.offsetHeight||470,{width:window.innerWidth,height:window.innerHeight}));};
  measure();window.addEventListener('resize',measure);
  return()=>window.removeEventListener('resize',measure);
 },[popup.anchor,popup.rect]);
 const key=k=>{
  // Closing never needs an input lease or a business command; the buffered raw input and its recovery stay.
  if(k==='Escape'){onCancel();return;}
  if(!enabled||popup.closing)return;
  if(k==='Enter'){onCommit(expressionRef.current);return;}
  if(k==='Delete'){replaceFirst.current=false;emit('');return;}
  const current=expressionRef.current;
  if(k==='Backspace'){replaceFirst.current=false;emit(current.slice(0,-1));return;}
  let next=current;
  if(k==='+'||k==='-'){if(!current)return;next=/[+-]$/.test(current)?current.slice(0,-1)+k:current+k;}
  else if(k==='.'){const term=current.split(/[+-]/).at(-1);if(term.includes('.'))return;next=(replaceFirst.current?'':current)+(replaceFirst.current||!term?'0.':'.');}
  else if(/^\d$/.test(k))next=(replaceFirst.current?'':current)+k;else return;
  replaceFirst.current=false;emit(next);
 };
 const latest=useRef();latest.current=key;
 useEffect(()=>{const press=e=>{if(e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return;if(/^[0-9.+-]$/.test(e.key)||['Enter','Backspace','Delete','Escape'].includes(e.key)){e.preventDefault();latest.current(e.key);}};
  document.addEventListener('keydown',press);return()=>document.removeEventListener('keydown',press);},[]);
 const btn=(k,label,className,style)=><button type="button" key={k} className={className} style={style} data-key={k} disabled={k!=='Escape'&&(!enabled||popup.closing)}
  aria-label={k==='Delete'?T('クリア'):k==='Backspace'?(t.t4Backspace||'⌫'):undefined} {...fastPress(()=>key(k))}>{label}</button>;
 return <>
  <div id="t4-scrim" className="t4-on" aria-hidden="true" onPointerDown={e=>{e.preventDefault();if(enabled&&!popup.closing)onCommit(expressionRef.current);else onCancel();}}/>
  <div ref={box} id="t4-pop" className={popup.closing?'t4-out':'t4-on'} data-floating-keypad="true" data-field={popup.field} role="dialog" aria-label={T(POP_LABEL[popup.field])}
   style={place?{display:'block',left:place.left,top:place.top,'--ox':`${place.ox}px`,'--oy':`${place.oy}px`}:{display:'block',visibility:'hidden'}}>
   <div className="t4-popt"><span className="t4-lab" id="t4-plab">{T(POP_LABEL[popup.field])}</span><span className={`t4-val${expression===''?' t4-ph':''}${popup.error?' t4-err':''}`} id="t4-pval" data-keypad-expression="true">{expression===''?'0':expression}</span><span className="t4-res" id="t4-pres" data-keypad-result={/[+-]/.test(expression)&&result.ok?'true':undefined}>{/[+-]/.test(expression)&&result.ok?`= ${result.value}`:''}</span></div>
   {popup.error&&<p className="t4-sr" role="alert">{t.t4InvalidExpression||t.invalidInput}</p>}
   <div className="t4-pad" id="t4-pad">
    {btn('Delete',T('クリア'),'t4-fn')}{btn('Backspace','⌫','t4-fn')}<span/>{btn('-','−','t4-op')}
    {['7','8','9'].map(k=>btn(k,k))}{btn('+','＋','t4-op',{gridRow:'2/4',gridColumn:4})}
    {['4','5','6','1','2','3'].map(k=>btn(k,k))}{btn('Enter',<>Enter<br/><small style={{fontSize:14,fontWeight:700}}>{T('入力')}</small></>,'t4-ent',{gridRow:'4/6',gridColumn:4})}
    {btn('0','0',undefined,{gridColumn:'1/3'})}{btn('.','.')}
   </div>
  </div>
 </>;
}

// Item picker (the draft's .picker): 前と同じ · 検索 · 閉じる, this terminal's recent items as one row, then the draft's six
// category columns. Reads the loaded catalog only.
// The draft's six category colours (repeated past six); this terminal's recent column uses the one blue.
const PICK_COLORS=['#5b6b7f','#c1632b','#6e8aa6','#4f8f8b','#8a6bb1','#7d7d7d'];
function T4Picker({state,locale='ja',t,T,capabilities,actions,scope,previousProduct,onClose,searchOpen,setSearchOpen,onQueue,onChosen,newRow=false}){
 const [query,setQuery]=useState(''),input=useRef(null);
 useLayoutEffect(()=>{if(searchOpen)input.current?.focus({preventScroll:true});},[searchOpen]);
 const failed=state.status==='error',loading=state.status==='loading',load=homeLoadAction(state);
 useEffect(()=>{if(load&&typeof actions.catalogRead==='function')actions.catalogRead(load);},[load,state.items.length]);
 // Opening the picker also picks up translated names changed since the catalog was read (namesRevision; display only).
 useEffect(()=>{if(state.status==='ready')actions.catalogRead?.('refreshNames');},[]);
 const note=failed||(!state.complete&&!loading&&state.status!=='partial');
 // A new row (empty row tapped) is created with the chosen item; otherwise the pick sets the current row's item.
 const ready=(newRow?capabilities.next===true&&typeof actions.startWithProduct==='function':capabilities.selectProduct===true)&&!failed&&!loading;
 const choose=product=>{if(!product.unitCode||failed||loading)return;onChosen?.(product);
  if(ready){bumpItemUsage(product.productId);if(newRow)actions.startWithProduct(scope,product);else actions.selectProduct?.(scope,product);}
  else if(typeof onQueue==='function'){bumpItemUsage(product.productId);onQueue({scope,product,newRow});}};
 const tile=(product,kind)=><button type="button" key={`${kind}-${product.productId}`} className="t4-tile" data-product-id={product.productId} data-pick={kind} disabled={failed||loading||!product.unitCode} onClick={()=>choose(product)}>{productLabel(locale,withNames(product,state.names))||t.nameMissing}{product.unitCode!=='kg'&&<small> {product.unitCode||t.missingUnit}</small>}</button>;
 const visible=filterCatalogItems(state.items,null,query),recent=recentItems(visible);
 const groups=[...new Map(visible.map(p=>[categoryOf(p),p.category])).entries()];
 return <div className="t4-picker t4-on" role="dialog" aria-modal="true" aria-label={t.catalogTitle} data-item-picker="">
  <div className="t4-top">
   {previousProduct?<button type="button" className="t4-same" data-product-id={previousProduct.productId} data-pick="prev" onClick={()=>choose(previousProduct)}>{T('前と同じ')}　{productLabel(locale,withNames(previousProduct,state.names))||t.nameMissing}</button>
    :<div className="t4-same t4-same-none">{t.catalogTitle}</div>}
   <button type="button" className="t4-s" data-open-search="true" aria-pressed={searchOpen} onClick={()=>setSearchOpen(v=>!v)}>{T('検索')}</button>
   <button type="button" className="t4-s" data-picker-close="" onClick={onClose}>{T('閉じる')}</button>
  </div>
  {searchOpen&&<input ref={input} className="t4-search t4-picksearch" type="text" data-catalog-search="true" value={query} placeholder={t.catalogSearch} aria-label={t.catalogSearch} onChange={e=>setQuery(e.target.value)}/>}
  {note&&<p className="t4-picknote">{failed?t.catalogFailed:t.catalogPartial}<button type="button" disabled={loading} onClick={()=>!loading&&actions.catalogRead?.(failed||state.status==='idle'?'loadFirst':'loadMore')}>{failed?t.catalogReload:state.status==='idle'?t.catalogRead:t.catalogMore}</button></p>}
  {state.items.length>0&&visible.length===0&&<p className="t4-picknote" role="status">{t.catalogNoMatch}</p>}
  {/* This terminal's recent items (approved feature): one row above the categories, sliding sideways when it is full. */}
  {recent.length>0&&<div className="t4-recent" data-recent-items="true" aria-label={t.recentItems}><span className="t4-recent-h">{t.recentItems}</span>{recent.map(p=>tile(p,'recent'))}</div>}
  {/* The draft's six category columns (a seventh category starts a second row of columns). */}
  <div className="t4-board">
   {groups.map(([id,name],index)=><div className="t4-col" key={id}><h4 style={{background:PICK_COLORS[index%PICK_COLORS.length]}}>{name??t.catalogUncategorized}</h4>{visible.filter(p=>categoryOf(p)===id).map(p=>tile(p,'list'))}</div>)}
  </div>
 </div>;
}

// Shrink only the cell whose text does not fit (min 13px), never truncate: the draft's fitCells.
function fitCells(root){
 if(!root)return;const range=document.createRange();
 for(const td of root.querySelectorAll('td.t4-cell,td.t4-calc')){
  td.style.fontSize='';if(td.querySelector('.t4-callout'))continue;
  const cs=getComputedStyle(td),avail=td.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight);let size=parseFloat(cs.fontSize);
  range.selectNodeContents(td);while(range.getBoundingClientRect().width>avail+0.5&&size>13){size-=1;td.style.fontSize=`${size}px`;}
 }
}
const cellKeys=handler=>({role:'button',tabIndex:0,onKeyDown:e=>{if((e.key==='Enter'||e.key===' ')&&e.target===e.currentTarget){e.preventDefault();handler(e);}}});

export function T4Detail(props){
 const {page,locale,t,identity,notice,sent,rows,rowCapabilities,reading,raw,catalog,capabilities,actions,inputError,removeConfirm,sendOpen,setSendOpen,onLocale}=props;
 const e=useT4DetailEntry(props),T=text=>t4Text(locale,text);
 // 🔄: the work's existing re-read (rereadWork); the page stays. 更新 stays grey while a typed value is not yet handed over.
 const rereadWork=()=>{const a=actions.status?.rereadWork;if(a?.enabled===true&&typeof a.run==='function')a.run({workId:identity.workId});};
 const entryUnsaved=!e.typedSynced||!!e.popup;
 useEffect(()=>{fieldUpdateStore.setBlocked('entry',entryUnsaved);},[entryUnsaved]);
 useEffect(()=>()=>fieldUpdateStore.setBlocked('entry',false),[]);
 const {popup,attention,flash,current,presentedDraft,expressionPreview,popupResult,inWeight,optimistic,opt,unit,usable}=e;
 const tbody=useRef(null);
 // Re-fit only when the cells' text or the width changed (the table re-renders on every key).
 const fitted=useRef('');
 useLayoutEffect(()=>{const body=tbody.current;if(!body)return;const key=`${window.innerWidth}|${body.textContent}`;if(key===fitted.current)return;fitted.current=key;fitCells(body);});
 useEffect(()=>{const again=()=>{fitted.current='';fitCells(tbody.current);};window.addEventListener('resize',again);return()=>window.removeEventListener('resize',again);},[]);
 // Draft footer numbers: rows with a gross weight, rows missing an item / a weight.
 const begunRows=rows.filter(row=>row.productId||row.raw?.weight||row.recorded);
 const noName=e.missing.filter(m=>m.field==='itemId').length,noWeight=e.missing.filter(m=>m.field==='weight').length;
 const filledCount=rows.filter((row,i)=>{const isCur=current&&row.key===current.key&&inWeight;const g=isCur?presentedDraft.weight:readingDisplay(row).gross;return Number(g)>0;}).length;
 const total=detailNetTotal(rows,current?.key,presentedDraft);
 // Data in the screen's language (display only; fieldDataI18n.mjs): plate region / kana and product names.
 const plate=identity.plate||{},plateText=[regionLabel(locale,plate.region),plate.class,kanaLabel(locale,plate.kana)].filter(Boolean).join(' ');
 const plateOk=!!plate.region&&!!plate.class&&!!plate.kana;
 const plateOn=!props.offline&&typeof actions.openPlate==='function';
 const attnFor=(key,field)=>attention?.key===key&&attention.field===field;
 const td=(classes)=>classes.filter(Boolean).join(' ');
 const hint=e.leavePending?{text:leaveDraftCopy[locale]||leaveDraftCopy.ja,warn:true}
  :e.weightLimitReached?{text:<>{e.limitCopy.limit}<br/>{e.limitCopy.retry}</>,warn:true}
  :e.sentItemHint?{text:t.t4SentPickItem,warn:true}
  :e.measurementHint?{text:`${t.reading} ${e.measurementHint.ordinal} · ${t.t4CheckMeasurement}`,warn:true}
  :e.missingHint?{text:t4Hint(locale,'fix',noName,noWeight,e.missingHint.field==='itemId'?'n':'g'),warn:true}
  :filledCount||noName||noWeight?{text:filledCount?t4Hint(locale,'rows',filledCount)+(noName||noWeight?t4Hint(locale,'gaps',noName,noWeight):''):t4Hint(locale,'empty'),warn:!filledCount||noName>0||noWeight>0}
  :{text:t4Hint(locale,'empty'),warn:true};
 const sendDisabled=props.offline||sent||e.prepareBusy||e.missing.length===0&&(!e.canPrepare&&capabilities.sendOffice!==true||!e.canConfirm)||!begunRows.length&&!rows.length;
 // The catalog is still arriving (or has more pages to come): a row whose item it does not hold yet shows a neutral grey bar,
 // never 「品目名を表示できません」, which is said only once the whole catalog is there (or it failed) and the item is not in it.
 const catalogSettled=catalog?.complete===true||catalog?.status==='error';
 const realRows=rows.map((row,i)=>{
  const cap=rowCapabilities[row.key]||{},d=readingDisplay(row),isCur=!!current&&row.key===current.key&&inWeight;
  // A recorded row being corrected shows the item picked for the correction (its dust rate already does), not the recorded one
  // until 修正を送る (DT3 2026-10-13: ピカ銅 stayed on the row with 鉄くず's 5 %).
  const correctedItem=isCur&&reading?.correcting&&presentedDraft?.itemId&&presentedDraft.itemId!==row.productId?catalog?.items?.find(p=>p.productId===presentedDraft.itemId)||null:null;
  const currentDraft=isCur?presentedDraft:null,name=(isCur&&optimistic&&opt?.name)||(correctedItem&&productLabel(locale,withNames(correctedItem,catalog?.names)))||(d.name?productLabel(locale,{name:d.name,...(row.names||{})}):null)||(!row.productId||!catalogSettled?null:t.nameMissing);
  const namePending=!name&&!!row.productId&&!catalogSettled;
  const shownWeight=isCur?presentedDraft.weight:d.gross,shownDeduction=isCur?presentedDraft.deductionWeight:(row.recorded?row.original?.deduction:row.raw?.deductionWeight),shownUnit=isCur?unit:(d.unit||t.missingUnit),net=detailRowNet(row,currentDraft);
  const previewField=isCur&&expressionPreview?popup.field:null;
  const measurement=readingMeasurement(row,currentDraft),extraRaw=currentDraft||(row.recorded?{tareWeight:row.original?.tare,dustRate:row.original?.dustRate}:row.raw||{});
  const knownExtra=capabilities.fullMeasurement||row.original?.measurementVersion===2||Object.hasOwn(row.raw||{},'tareWeight')||Object.hasOwn(row.raw||{},'dustRate');
  const kg=shownUnit==='kg',canStartCorrection=row.recorded&&cap.correct===true;
  const has=!!shownWeight,missingItem=has&&!row.productId,missingWeight=!!row.productId&&!(Number(shownWeight)>0);
  const flashed=flash?.key===row.key,active=field=>popup&&!popup.closing&&popup.rowKey===row.key&&popup.field===field;
  const enabled={weight:usable(row,'weight'),tareWeight:kg&&capabilities.fullMeasurement&&(canStartCorrection||capabilities.tare===true)&&usable(row,'weight'),
   dustRate:kg&&capabilities.fullMeasurement&&(canStartCorrection||capabilities.dustRate===true)&&usable(row,'weight'),deductionWeight:kg&&(canStartCorrection||capabilities.deduction===true)&&usable(row,'weight')};
  const shown={weight:shownWeight,tareWeight:extraRaw.tareWeight,dustRate:extraRaw.dustRate,deductionWeight:shownDeduction};
  const cell=(field,data,u,callout)=>{
   const preview=previewField===field,val=preview?popup.expression:displayWeight(shown[field]);
   const unknown=field!=='weight'&&(!kg||(['tareWeight','dustRate'].includes(field)&&!knownExtra));
   const go=e.weightFor(row,field),on=enabled[field];
   return <td {...{[data]:'true'}} className={td(['t4-cell',preview&&'t4-hasx',active(field)&&'t4-act',field==='weight'&&missingWeight&&'t4-noname',attnFor(row.key,field)&&'t4-attn',flashed&&flash.field===field&&'t4-flash'])}
    data-missing={field==='weight'&&missingWeight?'true':undefined} data-attention={attnFor(row.key,field)?'true':undefined} data-keypad-active={active(field)?'true':undefined} data-expression-preview={preview?'true':undefined}
    aria-disabled={on?undefined:'true'} aria-label={`${T(POP_LABEL[field])} · ${t.reading} ${i+1}`} {...cellKeys(go)} onClick={on?go:undefined}>
    {callout&&attnFor(row.key,field)&&<span className="t4-callout">{T(callout)}</span>}
    {unknown?'—':val&&(field==='weight'||preview||Number(val)!==0)?val:<span className="t4-hint0">0</span>}<span className="t4-u">{field==='weight'?shownUnit:u}</span>
    {preview&&<span className="t4-res">= {popupResult.value} {u}</span>}</td>;
  };
  return <tr key={row.key} data-current={isCur?'true':undefined} data-recorded={row.recorded?'true':undefined} data-line-id={row.scope.lineId} data-reading-id={row.scope.readingId}
   data-failed={isCur&&(inputError||notice?.tone==='warning'&&['readingUnknown','readingUnverified','invalidInput','sequenceConflict'].includes(notice?.kind))?'true':undefined}>
   <td className="t4-no">{i+1}</td>
   <td data-et-name="true" className={td(['t4-cell t4-item',missingItem&&'t4-noname',attnFor(row.key,'itemId')&&'t4-attn'])} data-missing={missingItem?'true':undefined} data-attention={attnFor(row.key,'itemId')?'true':undefined}
    aria-disabled={usable(row,'name')?undefined:'true'} aria-label={`${t.reading} ${i+1} · ${name||(namePending?'…':T('品名未入力'))}`} {...cellKeys(e.pickFor(row))} onClick={usable(row,'name')?e.pickFor(row):undefined}>
    {attnFor(row.key,'itemId')&&<span className="t4-callout">{T('ここをタップして品名を選ぶ')}</span>}
    {namePending?<span className="t4-namewait" data-name-pending="true" aria-busy="true"/>:name?name:has?<span className="t4-nn">{T('品名未入力')}</span>:<span className="t4-ph"/>}</td>
   {cell('weight','data-et-weight','kg','ここをタップして重量を入れる')}
   {cell('tareWeight','data-et-tare','kg')}
   {cell('dustRate','data-et-garbage-rate','%')}
   <td className="t4-calc" data-et-garbage-weight="true"><span className="t4-arr">→</span>{!kg||!knownExtra?'—':has&&measurement?pad(measurement.dustDecimal,2):<span className="t4-hint0">0</span>}<span className="t4-u">kg</span></td>
   {cell('deductionWeight','data-et-deduction','kg')}
   <td className={td(['t4-calc t4-net',flashed&&'t4-flash'])} data-et-net="true">{has&&net!==null?<>{pad(net,1)}<span className="t4-u">{shownUnit}</span></>:<span className="t4-hint0">—</span>}</td>
   <td className="t4-del">{cap.remove===true&&<button type="button" data-row-remove="" aria-label={`${t.remove} · ${t.reading} ${i+1}`} onClick={()=>actions.removeReading?.(row.scope)}>×</button>}</td>
  </tr>;
 });
 const placeholders=Array.from({length:e.placeholders},(_,k)=>{
  const n=rows.length+k+1;
  if(k>0)return <tr key={`blank-${k}`} className="t4-blank" data-empty-row="true"><td className="t4-no">{n}</td><td className="t4-u2"/><td className="t4-u2">kg</td><td className="t4-u2">kg</td><td className="t4-u2">%</td><td className="t4-u2">kg</td><td className="t4-u2">kg</td><td className="t4-u2">kg</td><td className="t4-del"/></tr>;
  const blankActive=field=>popup&&!popup.closing&&popup.rowKey===null&&popup.field===field&&!current;
  const weightOn=!props.offline&&(sent||typeof actions.beginWeightOnly==='function'),extraOn=!props.offline&&capabilities.fullMeasurement===true;
  const open=field=>event=>e.openBlankWeight(event,field);
  const blank=(field,data,u,on)=><td {...{[data]:'true'}} className={td(['t4-cell',blankActive(field)&&'t4-act'])} data-add-weight={field==='weight'?'true':undefined} aria-disabled={on?undefined:'true'} aria-label={T(POP_LABEL[field])} {...cellKeys(open(field))} onClick={on?open(field):undefined}><span className="t4-hint0">0</span><span className="t4-u">{u}</span></td>;
  return <tr key="next" data-empty-row="true" data-next-empty="true">
   <td className="t4-no">{n}</td>
   <td data-et-name="true" className={td(['t4-cell t4-item',e.sentItemHint&&'t4-attn'])} data-attention={e.sentItemHint?'true':undefined} aria-disabled={props.offline?'true':undefined} aria-label={T('品目をえらぶ')} {...cellKeys(e.startRow)} onClick={props.offline?undefined:e.startRow}><span className="t4-ph">{T('品目をえらぶ')}</span></td>
   {blank('weight','data-et-weight','kg',weightOn)}{blank('tareWeight','data-et-tare','kg',extraOn)}{blank('dustRate','data-et-garbage-rate','%',extraOn)}
   <td className="t4-calc" data-et-garbage-weight="true"><span className="t4-arr">→</span><span className="t4-hint0">0</span><span className="t4-u">kg</span></td>
   {blank('deductionWeight','data-et-deduction','kg',extraOn)}
   <td className="t4-calc t4-net" data-et-net="true"><span className="t4-hint0">—</span></td><td className="t4-del"/>
  </tr>;
 });
 const notices=<>
  {notice&&<T4Notice notice={notice} locale={locale} t={t} actions={actions.status}/>}
  {inputError&&<p className="t4-toast" role="alert">{inputError}</p>}
  {props.resendNeeded&&!sent&&<p className="t4-toast" data-resend-needed="true" role="status">{T(RESEND_TEXT)}</p>}
  {!e.bufferCurrent&&<p className="t4-toast" data-previous-entry="true" role="status">{t.t4PreviousEntry} <b>{e.buf}</b></p>}
  {!capabilities.fullMeasurement&&<p className="t4-toast" data-weight-fields-unavailable="true">{t.t4ExtraWeightsUnavailable}</p>}
  {rows.filter(row=>row.needsReview).map(row=><p key={row.key} className="t4-toast" data-needs-review="true">{t.reading} {row.ordinal} · {t.needsReviewBadge}<button type="button" data-review-ack="true" disabled={props.offline} onClick={()=>actions.acknowledgeReview?.(row.scope)}>{t.reviewAck}</button></p>)}
  {inWeight&&reading?.correcting&&<p className="t4-toast" data-correction="">{t.sendCorrection}?<button type="button" data-cancel-correction="true" disabled={props.offline} onClick={()=>actions.cancelCorrection?.({workId:identity.workId,lineId:reading.lineId,readingId:reading.readingId})}>{t.cancelCorrection}</button><button type="button" data-send-correction="" disabled={props.offline||!props.mayRecord||!e.typedSynced} onClick={()=>props.mayRecord&&e.typedSynced&&actions.recordReading?.({workId:identity.workId,lineId:reading.lineId,readingId:reading.readingId})}>{t.sendCorrection}</button></p>}
 </>;
 const overlays=<>
  <div className="t4-toasts">{notices}</div>
  {popup&&<T4Keypad popup={popup} T={T} t={t} enabled={e.popupEnabled} onValue={e.popupValue} onCommit={e.commitPopup} onCancel={e.closePopup}/>}
  {e.overlay&&<T4Picker state={catalog} t={t} T={T} capabilities={capabilities} actions={actions} newRow={e.newRow} scope={e.newRow?{workId:identity.workId}:{workId:identity.workId,lineId:reading?.lineId,readingId:reading?.readingId}} previousProduct={e.previousProduct}
   locale={locale} onChosen={p=>e.setOpt({name:productLabel(locale,withNames(p,catalog.names))||''})} searchOpen={e.searchOpen} setSearchOpen={e.setSearchOpen}
   onQueue={q=>{e.setQueued(q);actions.navigate?.(reading?.lineId&&reading?.status!=='recorded'?'weight':'detail');}}
   onClose={()=>actions.navigate?.(reading?.lineId&&reading?.status!=='recorded'?'weight':'detail')}/>}
  {removeConfirm&&<T4Dialog title={t.removeTitle} body={t.removeBody} data={{'data-remove-dialog':'true'}} cancel={{label:t.removeBack,onClick:removeConfirm.onCancel,data:{'data-remove-cancel':'true'}}} confirm={{label:t.removeDo,onClick:removeConfirm.onConfirm,data:{'data-remove-confirm':'true'}}}/>}
  {sendOpen&&<T4Dialog title={t.sendTitle} body={t.sendBody} danger={false} data={{'data-send-dialog':'plain'}} cancel={{label:t.sendBack,onClick:()=>setSendOpen(false),data:{'data-send-cancel':'true'}}} confirm={{label:t.sendDo,data:{'data-send-confirm':'true'},onClick:()=>{setSendOpen(false);actions.sendToOffice?.({workId:identity.workId});}}}/>}
 </>;
 return <T4Root locale={locale} screen="detail" overlays={overlays}>
  <section className="t4-screen t4-on" id="t4-detail" data-entry-table="true" data-t4-detail="true" data-page={page} data-in-weight={inWeight?'true':'false'} data-reading-status={reading?.status} data-pending={reading?.pendingCount||0}
   data-can-record={String(reading?.canRecord===true)} data-correcting={String(reading?.correcting===true)} data-raw-weight={raw.weight} data-raw-item={raw.itemId} data-buf={e.buf===null?undefined:e.buf} data-can-input={String(props.canInput)}>
   <div className="t4-topbar"><button type="button" className="t4-backhome" data-back-home="true" onClick={typeof actions.home==='function'?e.returnHome:undefined}>{T('‹ 来場一覧')}</button>
    <T4Seg on="detail" plateOk={plateOk} detailOk={begunRows.length>0} T={T} onPlate={plateOn?e.openPlate:undefined}/>
    <button type="button" className="t4-platechip" id="t4-platechip" data-plate-number="true" data-plate-detail="true" data-plate-detail-empty={plateText?'false':'true'} data-plate-amend={plateOn?'true':undefined} disabled={!plateOn} onClick={plateOn?e.openPlate:undefined}><span className="t4-no">{plate.number??'—'}</span>{plateText?<span className="t4-det">{plateText}</span>:<span className="t4-need">{T('車牌詳細 未入力')}</span>}<span className="t4-pen">{T(plateText?'直す':'補う ＋')}</span></button>
    <div className="t4-grow"/><T4Refresh T={T} onRefresh={rereadWork}/><T4Lang locale={locale} onLocale={onLocale}/></div>
   <T4UpdateBand T={T}/>
   {props.offline&&<p className="t4-offline" role="status" aria-live="polite" data-offline-notice="true">{T(OFFLINE_TEXT)}</p>}
   <div className={`t4-band${sent?' t4-on':''}`} id="t4-band" data-detail-sent={sent?'true':undefined}>{T('✓ 内場へ送信しました。品目を足したり直したりしたら、もう一度「送信」を押してください。')}</div>
   <div className="t4-tablewrap"><table><colgroup><col style={{width:34}}/><col style={{width:'16.5%'}}/><col style={{width:'13.5%'}}/><col style={{width:'12%'}}/><col style={{width:'6%'}}/><col style={{width:'13.5%'}}/><col style={{width:'11%'}}/><col style={{width:'13.5%'}}/><col style={{width:52}}/></colgroup>
    <thead><tr><th>#</th><th className="t4-l">{T('品名')}</th><th>{T('総重 ')}<small>kg</small></th><th>{T('皮重 ')}<small>kg</small></th><th colSpan={2}>{T('雑質 % → 扣 ')}<small>kg</small></th><th>{T('扣重 ')}<small>kg</small></th><th>{T('純重 ')}<small>kg</small></th><th/></tr></thead>
    <tbody id="t4-rows" ref={tbody} data-et-rows="true">{realRows}{placeholders}</tbody></table>
    <button type="button" className="t4-addrow" id="t4-addrow" data-add-row="" disabled={props.offline} onClick={()=>e.setExtraRows(n=>n+1)}>{T('＋ 行を追加')}</button></div>
   <div className="t4-foot"><button type="button" className="t4-left" data-return-arrivals="true" onClick={typeof actions.home==='function'?e.returnHome:undefined}>{T('← 来場一覧')}</button>
    <div className={`t4-mid${hint.warn?' t4-warn':''}`} id="t4-detHint" data-send-reason={!e.canConfirm?'true':undefined} data-leave-draft={e.leavePending?'true':undefined} data-weight-limit={e.weightLimitReached?'true':undefined}
     data-after-send-item-hint={e.sentItemHint?'true':undefined} data-check-measurement={e.measurementHint?'true':undefined} role={e.measurementHint||e.missingHint||e.weightLimitReached||e.leavePending||e.sentItemHint?'status':undefined}>{hint.text}</div>
    <div className="t4-ftot"><small>{T('純重合計')}</small><b><span id="t4-total" data-live-totals="table">{pad(total,1)}</span><i>kg</i></b></div>
    {typeof actions.sendToOffice==='function'&&<button type="button" className={`t4-go${sent?' t4-done':''}`} id="t4-sendbtn" data-send-office="true" data-office-sent={String(sent)} disabled={sendDisabled} onClick={e.confirmAll}>
     {e.prepareBusy?t.pending:sent?<>{T('送信済み ✓')}<small>{T('直したら もう一度送信')}</small></>:<>{T('送信')}<small>{T('内場へ')}</small></>}</button>}
   </div>
  </section>
 </T4Root>;
}

// Status, unknown-result and resend notices (product states the draft has no picture for), as a toast.
function T4Notice({notice,locale,t,actions={}}){
 const action=notice.action&&actions[notice.action],actionEnabled=action?.enabled===true&&typeof action.run==='function';
 const pending=!['ready','readonly','restoredReadonly','qualification','resumeDraft'].includes(notice.kind);
 const abandon=notice.abandon&&actions[notice.abandon];
 const replay=notice.replay&&actions[notice.replay],replayOn=replay?.enabled===true&&typeof replay.run==='function';
 const body=replayOn&&t[`${notice.kind}Replay`]?<>{t[`${notice.kind}Replay`]} {t.replayNoDuplicate}</>:t[notice.kind];
 if(notice.kind==='ready'||notice.kind==='draftDurable'||notice.kind==='pending'&&notice.activity==='input'||!body)return null;
 return <div className="t4-toast" data-tone={notice.tone} data-kind={notice.kind} aria-live="polite">
  <span>{body}{notice.reason&&<span> {notice.reason}</span>}{pending&&<details><summary>{t.details}</summary><span>{t.noReload}</span>{notice.kind==='readingUnknown'&&<span> {t.localQueue}</span>}</details>}</span>
  {replayOn&&<button type="button" data-replay={notice.replay} onClick={()=>replay.run(notice.scope)}>{t[notice.replay]}</button>}
  {notice.action&&<button type="button" data-query={notice.action} disabled={!actionEnabled} onClick={()=>actionEnabled&&action.run(notice.scope)}>{t[notice.action]}</button>}
  {abandon?.enabled===true&&typeof abandon.run==='function'&&<AbandonDialog copy={t} kind={notice.abandon} onAbandon={()=>abandon.run(notice.scope)}/>}
 </div>;
}
