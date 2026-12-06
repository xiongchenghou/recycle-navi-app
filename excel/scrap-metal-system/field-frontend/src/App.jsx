import { LocaleProvider, useT } from './Locale.jsx';
import { JapanesePlate } from './JapanesePlate.jsx';
import { callLabel, japanDate, reserveCallNumber } from './visitCallNumber.mjs';
import { mayRemoveBubble } from './bubblePresentation.mjs';
import { useEffect, useState } from 'react';
import { BubbleArrivals } from './BubbleArrivals.jsx';
import { TouchField } from './TouchScreens.jsx';
import { checkpointWeightExit } from './weightExit.mjs';
import { checkpointNotebookEditors, getDemoNotebookRuntime, notebookReturnPoint } from './demoNotebookRuntime.mjs';
import { DemoNotebookStatus, RECOVERY_READ_ONLY_REASON } from './DemoNotebookStatus.jsx';
import { DemoOffice as TouchOffice, CompletedVisits } from './DemoOffice.jsx';
import { formatPlateNumber } from './plateNumber.mjs';
import { unitOf } from './catalog.mjs';
import { VehicleEntry } from './VehicleEntry.jsx';
import { OfficeRecordEntry } from './OfficeRecordEntry.jsx';
import { BoardTransferDialog } from './BoardTransferDialog.jsx';
import { transferVisit } from './boardTransfer.mjs';
import { Navigation } from './Navigation.jsx';
import { NoVisits } from './BubbleBoard.jsx';
import { withFeatureFields } from './vehicleFeatures.mjs';
import { isNoVehicle, normalizePlateNumber, printBlockReason } from './plateRules.mjs';
import { addSupplementSlip, allocateItems, closeBlockReason, confirmPrinted, markNotPrinted, markPrintUnknown, payGroup, removeSupplementSlip, slipPrintBlockReason } from './slipRules.mjs';
import { fieldLocked, transitionVisit, visitLocks } from './visitWorkflow.mjs';
import { correctVisitReading } from './correctReading.mjs';
import { applyDemoMassEntry, demoMassBound, demoMassAmounts } from './demoMassAllocation.mjs';
import { removeVisitItem, removableVisitReading, canRemoveVisitReading } from './removeItem.mjs';
import { appendVisitReading, putVisitDraftReading, finishVisitDraftReading, discardVisitDraftReading, formatAmount, READ_ONLY_REASON, recordError } from './visitRecords.mjs';
import { AlertDialog } from './ui/AlertDialog.jsx';
import { VisitChip } from './ui/VisitChip.jsx';
import { LanguageButton } from './ui/LanguageButton.jsx';
import { OfflineBanner } from './ui/OfflineBanner.jsx';
import { OverlayContext } from './ui/QuickReturn.jsx';
import { CheckIcon, CloseIcon, TrashIcon } from './ui/icons.jsx';
import { quickCreatePending, settleCandidateMark } from './plateHistory.mjs';
import { captureReturnPoint, describeReturnPoint, hasVisitInput, pausedBubble, restoreReturnPoint, resumeTarget, returnPointVisit, vehicleEntryQuick } from './returnPoint.mjs';

const initial = [
  { id:'VISIT-001', plate:{region:'相模',kind:'300',kana:'あ',number:'8359'}, feature:'白いトラック・入口側', status:'現場作業中', items:[{name:'アルミサッシ',weights:[12.5,13],by:'外場・田中'},{name:'モーターA',weights:[18],by:'外場・田中'}] },
  { id:'VISIT-002', plate:{region:'相模',kind:'400',kana:'そ',number:'887'}, feature:'赤い軽トラック・奥側', status:'内場待ち', hasBeenSubmitted:true, items:[{name:'銅A',weights:[12],by:'内場・佐藤'}] },
  { id:'VISIT-003', plate:{region:'',kind:'',kana:'',number:'5678'}, feature:'白いトラック・出口側', status:'現場作業中', items:[] }
].map((visit,index)=>withFeatureFields({...visit,callNumber:index+1,callDate:japanDate()}));
export function App() {
  const notebook=getDemoNotebookRuntime({schema:'demo-field-notebook/1',visits:initial,activeId:'VISIT-001',drafts:{},plateHistory:initial.map(b=>({...b.plate})),returnPoint:null,guardedVisitIds:[]});
  const readOnlyReason=notebook.recoveryReadOnly?RECOVERY_READ_ONLY_REASON:READ_ONLY_REASON;
  const restoredGuard=id=>notebook.recoveryReadOnly||notebook.restoredGuardIds.includes(id);
  const [menuRequest,setMenuRequest]=useState(0);
  const [role,setRole]=useState('field'),[bubbles,setBubbles]=useState(()=>notebook.boot.memory.visits),[activeId,setActiveId]=useState(()=>notebook.boot.memory.activeId);
  const [actionError,setActionError]=useState(''),[listRevision,setListRevision]=useState(0);
  const [deleting,setDeleting]=useState(null),[deleteError,setDeleteError]=useState('');
  const [boardTransfer,setBoardTransfer]=useState(null),[boardTransferError,setBoardTransferError]=useState('');
  const [plateHistory,setPlateHistory]=useState(()=>notebook.boot.memory.plateHistory);
  const [drafts,setDrafts]=useState(()=>notebook.boot.memory.drafts);
  const item=drafts[activeId]?.item||'',weight=drafts[activeId]?.weight||'',deduction=drafts[activeId]?.deduction||'';
  const setDraftField=(field,value)=>{
    if(editBlocked)return false;
    if(field==='inputTarget'){
      setDrafts(previous=>({...previous,[activeId]:{...previous[activeId],inputTarget:typeof value==='function'?value(previous[activeId]?.inputTarget||'weight'):value}}));return true;
    }
    const next={item,weight,deduction,...drafts[activeId],[field]:typeof value==='function'?value(drafts[activeId]?.[field]||''):value};
    if(role==='field'&&['item','weight','deduction'].includes(field)){
      const result=checkpointWeightExit({visit:active,draft:next,actor,allocateId:()=>crypto.randomUUID(),canCheckpoint:!fieldReadOnly});
      if(!result.ok)return tell(result.error);
      if(result.visit!==active)change(()=>result.visit);
      setDrafts(previous=>({...previous,[activeId]:result.draft}));
    }else setDrafts(previous=>({...previous,[activeId]:{...previous[activeId],[field]:typeof value==='function'?value(previous[activeId]?.[field]||''):value}}));
    return true;
  };
  const setItem=value=>setDraftField('item',value);
  const setWeight=value=>setDraftField('weight',value);
  const setDeduction=value=>setDraftField('deduction',value);
  const inputTarget=drafts[activeId]?.inputTarget||'weight';
  const setInputTarget=value=>setDraftField('inputTarget',value);
  const [modal,setModal]=useState(''),[draft,setDraft]=useState(()=>notebook.boot.memory.visits.find(b=>b.id===notebook.boot.memory.activeId)?.plate||{region:'',kind:'',kana:'',number:''}),[feature,setFeature]=useState({featureTags:{},featureNote:''});
  const [scenarios,setScenarios]=useState(false),[offline,setOffline]=useState(false),[conflict,setConflict]=useState(false),[printFail,setPrintFail]=useState(false);
  const [adopted,setAdopted]=useState({}),[confirmedBy,setConfirmedBy]=useState({}),[slipsBy,setSlipsBy]=useState({}),[closedBy,setClosedBy]=useState({});
  const [flowBy,setFlowBy]=useState({}),[officeOpenRequest,setOfficeOpenRequest]=useState(0);
  const [,setLog]=useState(['現場で VISIT-001 を作成','原始計量 3 回を記録']);
  const active=bubbles.find(b=>b.id===activeId)||bubbles.find(b=>!b.archived)||bubbles[0]||{plate:{region:'',kind:'',kana:'',number:''},status:'現場作業中',items:[]};
  const workingBubbles=bubbles.filter(b=>!b.archived);
  // F2/F13: each slip carries its name (nameKey), whether it is a same-name supplement, and its ≤7 items.
  const defaultSlips=[{id:'SLIP-01',label:'個人名義',nameKey:'デモ顧客 A',supplement:false,itemNames:[],printed:false,paid:false}];
  const itemNames=active.items.map(row=>row.name);
  const confirmed=Boolean(confirmedBy[activeId]),slips=allocateItems(itemNames,slipsBy[activeId]||defaultSlips),closed=Boolean(closedBy[activeId]);
  const setConfirmed=(value)=>setConfirmedBy(v=>({...v,[activeId]:value}));
  const setClosed=(value)=>setClosedBy(v=>({...v,[activeId]:value}));
  const setSlips=(update)=>setSlipsBy(v=>({...v,[activeId]:typeof update==='function'?update(allocateItems(itemNames,v[activeId]||defaultSlips)):update}));
  const tell=message=>{setActionError(message);return false;};
  useEffect(()=>{setActionError('');},[activeId,modal,role]);
  const note=(s)=>setLog(v=>[s,...v].slice(0,7));
  const change=(fn)=>setBubbles(v=>v.map(b=>b.id===activeId&&!restoredGuard(b.id)?fn(b):b));
  const [plateEntryField,setPlateEntryField]=useState('details'),[plateFrom,setPlateFrom]=useState('home');
  const plateModal=(field='details',fromPage='home')=>{if(notebook.recoveryReadOnly)return tell(RECOVERY_READ_ONLY_REASON);setVehicleResume(null);setPlateFrom(fromPage);if(vehicleLocked)return tell(fieldReadOnly?'内場対応中です。車両情報は閲覧のみです。':'正式単の処理中です。');setPlateEntryField(['region','kind','kana','number'].includes(field)?field:'details');setDraft({...active.plate});const {featureTags={},featureNote=''}=withFeatureFields(active);setFeature({featureTags,featureNote});setModal('plate');};
  // Intake and vehicle saves require a number, including 0. Historical empty plates stay readable.
  // `quick` (H2-Quick, INTEGRATION §6.1 #2): created on the way back to an interrupted visit, so the candidate
  // check is skipped — the visit is marked candidatesPending (when candidates exist) and stays out of the plate
  // history until that check is done in its vehicle details.
  const createVisit=(plate,vehicle,{quick=false,decision=null}={})=>{if(notebook.recoveryReadOnly)return tell(RECOVERY_READ_ONLY_REASON);let number;try{number=normalizePlateNumber(plate.number,{required:true})}catch(error){return tell(error.message)}if(offline)return tell('通信断：入力を保持しました。接続回復後に確認してください。');if(conflict)return tell('別の端末の更新を確認してください。入力は保持しています。');const saved={...plate,number},features={featureTags:{...(vehicle?.featureTags||{})},featureNote:vehicle?.featureNote||''};let numbering;try{numbering=reserveCallNumber(bubbles,localStorage)}catch(error){return tell(`番号を発行できません。入力は保持しています。${error.message}`)}const id=`VISIT-${numbering.callDate}-${numbering.callNumber}`;const real=Boolean(number&&!isNoVehicle(saved));const pending=quickCreatePending({quick,number:plate.number,history:plateHistory,decision});setBubbles(v=>[...v,{id,...numbering,plate:saved,...features,status:'現場作業中',items:[],...(pending?{candidatesPending:true}:{})}]);if(!quick)setActiveId(id);note(`${id} を車号 ${number} で作成`);if(real&&!pending)setPlateHistory(history=>[...history,saved]);return true;};
  const savePlate=(plate,vehicle)=>{if(notebook.recoveryReadOnly)return tell(RECOVERY_READ_ONLY_REASON);setActionError('');if(modal==='new-vehicle'){if(!createVisit(plate,vehicle))return;setModal('');if(role==='field'&&pausedVisit)setResume({board:true});return;}if(vehicleLocked)return tell(fieldReadOnly?'内場対応中です。車両情報は閲覧のみです。':'正式単の処理中です。車両情報は変更できません。');let number;try{number=normalizePlateNumber(plate.number,{required:true})}catch(error){return tell(error.message)}if(offline)return tell('通信断：入力を保持しました。接続回復後に確認してください。');if(conflict)return tell('別の端末の更新を確認してください。入力は保持しています。');const saved={...plate,number},features={featureTags:{...(vehicle?.featureTags||{})},featureNote:vehicle?.featureNote||''};
    // VehicleEntry only calls save once a pending (field) candidate check is done (or there are no candidates).
    change(b=>{const next=settleCandidateMark({...b,plate:saved,...features},role);delete next.feature;return next;});note(`${active.id} の車両情報を更新`);if(number&&!isNoVehicle(saved))setPlateHistory(history=>[...history,saved]);setModal('');};
  // H2-Quick: one return point at a time; the latest ＋ 新しい来場 replaces it (Task 16 ruling, see report).
  const [returnPoint,setReturnPoint]=useState(()=>notebook.boot.memory.returnPoint),[resume,setResume]=useState(null),[vehicleResume,setVehicleResume]=useState(null);
  const pausedVisit=returnPointVisit(returnPoint,bubbles);
  // Where the pill lands right now (resumeTarget: taken over / sent / locked → the visit detail) and whether
  // the bubble itself reads 作業途中 and returns on tap (pausedBubble).
  const pausedLocks=pausedVisit&&visitLocks(pausedVisit,'field',{slips:Boolean(slipsBy[pausedVisit.id]||restoredGuard(pausedVisit.id)),closed:Boolean(closedBy[pausedVisit.id])});
  const target=resumeTarget(returnPoint,pausedVisit,pausedLocks||{});
  const quickNew=place=>{if(notebook.recoveryReadOnly)return tell(RECOVERY_READ_ONLY_REASON);setReturnPoint(captureReturnPoint(active,place));setVehicleResume(null);create();};
  const goBack=()=>{
    setReturnPoint(null);
    if(!target)return;
    const {visitId,page,editing,vehicle}=target;
    setRole('field');setActiveId(visitId);setResume({board:false,page,editing});
    if(vehicle){setDraft(vehicle.plate);setFeature(vehicle.vehicle);setPlateEntryField(vehicle.field||'details');setPlateFrom(page);setVehicleResume(vehicle);setModal('plate');}else setModal('');
  };
  // Return pill on the new visit's plate page: create it first when anything was typed (INTEGRATION §6.1 #2);
  // a candidate already chosen / skipped on that page counts as checked.
  const returnFromNew=(plate,vehicle,decision)=>{setActionError('');if(hasVisitInput(plate,vehicle)&&!createVisit(plate,vehicle,{quick:true,decision}))return;goBack();};
  const back=target&&{visitId:target.visitId,callNumber:target.callNumber,pausedId:pausedBubble(returnPoint,pausedVisit,pausedLocks),...describeReturnPoint(target,pausedVisit,drafts[target.visitId]),go:goBack};
  // Return pill, ＋, candidate check and resumed vehicle page: field only (vehicleEntryQuick).
  const vehicleQuick=vehicleEntryQuick({modal,role,back,candidatesPending:active?.candidatesPending});
  const closeVehicle=()=>{setModal('');setVehicleResume(null);if(modal==='new-vehicle'&&role==='field'&&pausedVisit)setResume({board:true});};
  const create=()=>{if(notebook.recoveryReadOnly)return tell(RECOVERY_READ_ONLY_REASON);setDraft({region:'',kind:'',kana:'',number:''});setFeature({featureTags:{},featureNote:''});setModal('new-vehicle');};
  const actor=role==='office'?'内場・佐藤':'外場・田中';
  // B12: nothing can have been printed without a number, so vehicle details stay open until one exists
  // (the 車号を入れる exit next to a blocked print must work while slips are being prepared). Rule: visitLocks.
  const visitLock=visitLocks(active,role,{slips:Boolean(slipsBy[activeId]||restoredGuard(activeId)),closed});
  const fieldReadOnly=notebook.recoveryReadOnly||visitLock.fieldLocked,editBlocked=notebook.recoveryReadOnly||visitLock.editBlocked,vehicleLocked=notebook.recoveryReadOnly||visitLock.vehicleLocked;
  const workflow=event=>{
    if(notebook.recoveryReadOnly)return tell(RECOVERY_READ_ONLY_REASON);
    setActionError('');
    if(offline||conflict){if(event==='submit')setActionError('通信・更新状態を確認してください。入力内容は保持しています。');else tell('通信・更新状態を確認してください。');return false;}
    try{const next=transitionVisit(active,event,{role,actor,formalBlocked:Boolean(confirmed||closed||slipsBy[activeId]||restoredGuard(activeId))});change(()=>next);
      if(event==='return'){setFlowBy(v=>({...v,[activeId]:{}}));setAdopted(v=>Object.fromEntries(Object.entries(v).filter(([key])=>!key.startsWith(`${activeId}-`))));}
      return true;
    }catch(error){if(event==='submit')setActionError(error.message);else tell(error.message);return false;}
  };
  const openDraftReading=id=>{
    const row=active.fieldDraftReadings?.find(value=>value.id===id);
    if(!row||editBlocked)return false;
    setDrafts(previous=>({...previous,[activeId]:{item:row.name,weight:row.weight,deduction:row.deduction,readingId:id,inputTarget:'weight'}}));return true;
  };
  // Publish raw locally before leaving the weight page, without recording it.
  const preserveCurrentReading=()=>{
    const draft={...drafts[activeId],item,weight,deduction};
    const result=checkpointWeightExit({visit:active,draft,actor,allocateId:()=>crypto.randomUUID(),canCheckpoint:!editBlocked&&!fieldReadOnly});
    if(result.ok){
      if(result.visit!==active)change(()=>result.visit);
      if(result.draft!==draft)setDrafts(previous=>({...previous,[activeId]:result.draft}));
    }
    return result;
  };
  // A new card preserves unfinished raw text; it never completes or replaces it.
  const startNewReading=()=>{
    const error=recordError({offline,conflict,editBlocked});
    if(error)return {ok:false,error:fieldReadOnly?readOnlyReason:error};
    try{
      if(item!==''||weight!==''||deduction!==''){
        const id=drafts[activeId]?.readingId||crypto.randomUUID();
        const next=putVisitDraftReading(active,id,{name:item,weight,deduction},actor);
        change(()=>next);
      }
      setDrafts(previous=>({...previous,[activeId]:{item:'',weight:'',deduction:'',inputTarget:'weight'}}));
      return {ok:true};
    }catch(error){return {ok:false,error:error.message};}
  };
  const record=(input)=>{
    const error=recordError({offline,conflict,editBlocked});
    if(error)return {ok:false,error:fieldReadOnly?readOnlyReason:error};
    try {
      if(role==='field'){
        const raw={name:input?.name??item,weight:input?.weight??weight,deduction:input?.deduction??deduction};
        if(!raw.name&&!raw.weight&&!raw.deduction)return {ok:false,error:'品目または重量を入力してください。'};
        if(input?.name&&unitOf(input.name)!=='kg'&&raw.deduction!==''&&Number(raw.deduction)!==0)return {ok:false,error:'数量品目には重量控除を入力できません。'};
        const id=drafts[activeId]?.readingId||crypto.randomUUID();
        let next=putVisitDraftReading(active,id,raw,actor);
        if(raw.name&&raw.weight!==''){
          try{next=finishVisitDraftReading(next,id,actor);}catch(error){
            change(()=>next);setDrafts(previous=>({...previous,[activeId]:{...previous[activeId],item:raw.name,weight:raw.weight,deduction:raw.deduction,readingId:id}}));
            return {ok:false,error:error.message};
          }
        }
        change(()=>next);
        setDrafts(previous=>({...previous,[activeId]:{item:'',weight:'',deduction:'',inputTarget:'weight'}}));
        return {ok:true,incomplete:!raw.name||raw.weight===''};
      }
      const next=appendVisitReading(active,item,weight,actor,deduction);
      change(()=>next);note(`${active.id}：${item} ${weight} ${unitOf(item)} を${actor}が記録`);
      setItem('');setWeight('');setDeduction('');setInputTarget('weight');setModal('');return {ok:true};
    }catch(error){return {ok:false,error:error.message};}
  };
  const canRemoveBubble=b=>mayRemoveBubble(b,role,Boolean(confirmedBy[b.id]||slipsBy[b.id]||closedBy[b.id]||restoredGuard(b.id)));
  const askRemoveBubble=b=>{setDeleteError('');setDeleting({type:'visit',id:b.id,label:`${callLabel(b)} · ${formatPlateNumber(b.plate.number)}`,expectedItems:JSON.stringify(b.items)});};
  const askRemoveItem=row=>{if(row.readingIds?.some(id=>demoMassBound(active,id)))return tell('控除・分出と関連する計量は削除できません。履歴を確認してください。');setDeleteError('');setDeleting({type:'item',id:activeId,label:row.name,count:row.weights.length,total:row.weights.reduce((sum,value)=>sum+Number(value),0),expectedItems:JSON.stringify(active.items)});};
  const askRemoveDraft=row=>{setDeleteError('');setDeleting({type:'draft',id:activeId,readingId:row.id,label:row.name||'品目未選択',rawWeight:row.weight,expectedDrafts:JSON.stringify(active.fieldDraftReadings)});};
  const readingRemovalContext=id=>({role,activeId,offline,conflict,formalBlocked:Boolean(confirmedBy[id]||slipsBy[id]||closedBy[id]||restoredGuard(id))});
  const canRequestReadingRemoval=intent=>canRemoveVisitReading(bubbles.find(visit=>visit.id===intent?.visitId),intent,readingRemovalContext(intent?.visitId));
  const requestReadingRemoval=intent=>{
    try{
      const visit=bubbles.find(value=>value.id===intent?.visitId),entry=removableVisitReading(visit,intent,readingRemovalContext(intent?.visitId));
      setDeleteError('');setDeleting({type:'reading',id:visit.id,intent:{...intent},role,label:entry.row.name,ordinal:entry.ordinal,amounts:demoMassAmounts(visit,entry.row,entry.index),expectedVisit:JSON.stringify(visit)});
    }catch(error){tell(error.message);}
  };
  const confirmRemove=()=>{
    const target=bubbles.find(b=>b.id===deleting.id);
    const error=recordError({offline,conflict,editBlocked:!target||Boolean(fieldLocked(target,role)||slipsBy[deleting.id]||closedBy[deleting.id]||restoredGuard(deleting.id)||target.status==='現場完了')});
    if(error)return setDeleteError(error);
    if(deleting.type==='visit'){
      if(!canRemoveBubble(target))return setDeleteError('提出済み・手続き開始済みの来場は取り消せません。');
      if(JSON.stringify(target.items)!==deleting.expectedItems)return setDeleteError('明細が更新されました。確認し直してください。');
      setBubbles(v=>v.map(b=>b.id===target.id?{...b,archived:true,archivedBy:actor,archivedAt:new Date().toLocaleString('ja-JP')}:b));
      setReturnPoint(point=>point?.visitId===target.id?null:point);
      if(activeId===target.id)setActiveId(workingBubbles.find(b=>b.id!==target.id)?.id||'');
      setListRevision(v=>v+1);
    }else if(deleting.type==='draft'){
      try{const next=discardVisitDraftReading(target,deleting.readingId,deleting.expectedDrafts,actor);setBubbles(values=>values.map(visit=>visit.id===target.id?next:visit));
        if(drafts[target.id]?.readingId===deleting.readingId)setDrafts(previous=>({...previous,[target.id]:{item:'',weight:'',deduction:'',inputTarget:'weight'}}));
      }catch(error){return setDeleteError(error.message);}
    }else if(deleting.type==='reading'){
      try{
        if(role!==deleting.role)throw new Error('操作画面が切り替わりました。確認し直してください。');
        const next=removeVisitItem(target,deleting.label,JSON.stringify(target.items),actor,{intent:deleting.intent,expectedVisit:deleting.expectedVisit,context:readingRemovalContext(deleting.id)});
        setBubbles(values=>values.map(visit=>visit.id===target.id?next:visit));
      }catch(error){return setDeleteError(error.message);}
    }else{
      if(target.items.find(row=>row.name===deleting.label)?.readingIds?.some(id=>demoMassBound(target,id)))return setDeleteError('控除・分出と関連する計量は削除できません。履歴を確認してください。');
      try{const next=removeVisitItem(target,deleting.label,deleting.expectedItems,actor);setBubbles(v=>v.map(b=>b.id===target.id?next:b));setAdopted(values=>{const copy={...values};delete copy[`${target.id}-${deleting.label}`];return copy});}catch(error){return setDeleteError(error.message);}
    }
    setDeleting(null);
  };
  const handoff=()=>workflow('submit');
  const transferContext=id=>({role,actor,offline,conflict,formalBlocked:Boolean(confirmedBy[id]||closedBy[id]||slipsBy[id]||restoredGuard(id))});
  const requestTransfer=(id,destination)=>{
    const visit=bubbles.find(b=>b.id===id);if(!visit)return;
    setActionError('');
    try{transferVisit(visit,destination,transferContext(id));}catch(error){tell(error.message);return;}
    setBoardTransfer({visit,destination,role,expected:JSON.stringify(visit)});setBoardTransferError('');
  };
  const confirmBoardTransfer=()=>{
    const {visit,destination,expected}=boardTransfer;
    try{
      if(boardTransfer.role!==role)throw new Error('操作画面が切り替わりました。確認し直してください。');
      const current=bubbles.find(b=>b.id===visit.id);
      const next=transferVisit(current,destination,{...transferContext(visit.id),expected});
      setBubbles(values=>values.map(b=>b.id===visit.id?next:b));
      setBoardTransfer(null);setBoardTransferError('');
    }catch(error){setBoardTransferError(error.message);}
  };
  // B12: printing is the only step that needs the number. F8: with the demo print failure on, the
  // result is unknown until a person confirms the paper (or says it did not come out).
  const print=(id)=>{setActionError('');if(offline||conflict||!confirmed)return tell('通信状態と顧客確認を確認してください。');const blockedReason=printBlockReason(active);if(blockedReason)return tell(blockedReason);const target=slips.find(s=>s.id===id);const emptyReason=target&&slipPrintBlockReason(target);if(emptyReason)return tell(emptyReason);setSlips(v=>v.map(s=>s.id===id?(printFail?markPrintUnknown(s):{...s,printed:true,printUnknown:false}):s));note(printFail?`${id} の印刷結果が不明（確認待ち）`:`${id} の印刷成功を演示`);};
  const confirmPrint=(id)=>{setActionError('');if(offline||conflict)return tell('通信状態を確認してください。');setSlips(v=>v.map(s=>s.id===id&&s.printUnknown?confirmPrinted(s,actor,new Date().toLocaleString('ja-JP')):s));note(`${id} の紙を${actor}が確認`);};
  const notPrinted=(id)=>{setActionError('');if(offline||conflict)return tell('通信状態を確認してください。');setSlips(v=>v.map(s=>s.id===id&&s.printUnknown?markNotPrinted(s):s));note(`${id} は紙が出ていない（再印刷待ち）`);};
  // F13: one payment per group (same-name supplements with their first slip), recorded on every slip.
  const pay=(ids)=>{setActionError('');if(offline||conflict)return tell('通信状態を確認してください。');try{setSlips(payGroup(slips,ids));}catch(error){return tell(error.message);}note(`${ids.join('＋')} の付款を演示`);};
  // F2/F7: an empty 追加単 that has not been printed can be taken back (removeSupplementSlip refuses anything else).
  const removeSlip=(id)=>{setActionError('');if(offline||conflict)return tell('通信状態を確認してください。');try{setSlips(removeSupplementSlip(slips,id));}catch(error){return tell(error.message);}note(`${id}：追加単を取り消し（演示）`);};
  const done=closed&&slips.every(s=>s.printed);
  const correctReading=(edit)=>{
    const error=recordError({offline,conflict,editBlocked});
    if(error)return {ok:false,error:fieldReadOnly?readOnlyReason:error};
    const source=active.items.find(row=>row.name===edit.sourceName);
    if(demoMassBound(active,source?.readingIds?.[edit.index]))return {ok:false,error:'割り当て済みの原実称・品目はこの入口では変更できません。控除・分出の項目を選んで修正してください。'};
    try {const next=correctVisitReading(active,edit,actor);change(()=>next);note(`${activeId}：${edit.sourceName} ${edit.originalWeight} ${unitOf(edit.sourceName)} → ${edit.name} ${edit.weight} ${unitOf(edit.name)} に修正`);return {ok:true};}catch(error){return {ok:false,error:error.message};}
  };
  const saveMassEntry=input=>{
    const error=recordError({offline,conflict,editBlocked});
    if(error)return {ok:false,error};
    try{const next=applyDemoMassEntry(active,input);change(()=>next);note(`${activeId}：控除・分出を記録（本機デモ）`);return {ok:true};}catch(error){return {ok:false,error:error.message};}
  };
  useEffect(()=>{
    if(notebook.recoveryReadOnly)return;
    // Missing financial demo state must never downgrade or unlock a restored visit.
    if(!restoredGuard(activeId)&&(done||active.status==='現場完了')&&active.status!==(done?'現場完了':'内場待ち')){
      setBubbles(v=>v.map(b=>b.id===activeId?{...b,status:done?'現場完了':'内場待ち',completedDate:done?(b.completedDate||new Date().toLocaleDateString('sv-SE')):undefined}:b));return;
    }
    try{
      const checked=checkpointNotebookEditors({visits:bubbles,drafts,actor,allocateId:()=>crypto.randomUUID(),canCheckpoint:visit=>role==='field'&&Boolean(visit)&&!visitLocks(visit,role,{slips:Boolean(slipsBy[visit.id]||restoredGuard(visit.id)),closed:Boolean(closedBy[visit.id])}).editBlocked});
      if(checked.visits!==bubbles||checked.drafts!==drafts){setBubbles(checked.visits);setDrafts(checked.drafts);return;}
      const guardedVisitIds=bubbles.filter(b=>restoredGuard(b.id)||confirmedBy[b.id]||slipsBy[b.id]||closedBy[b.id]||b.status==='現場完了').map(b=>b.id);
      const snapshot={schema:'demo-field-notebook/1',visits:bubbles,activeId,drafts,plateHistory,returnPoint:notebookReturnPoint(returnPoint),guardedVisitIds};
      void notebook.persist(snapshot).then(()=>setLog(v=>[...v]));
    }catch(error){notebook.status={kind:'error',reason:error.message};setLog(v=>[...v]);}
  },[activeId,done,bubbles,drafts,plateHistory,returnPoint,confirmedBy,slipsBy,closedBy,role]);
  // I2: pages under the vehicle entry reappear when it closes (useSettledPress treats that as appearing).
  return <LocaleProvider role={role}><OverlayContext.Provider value={modal==='plate'||modal==='new-vehicle'}><BubbleArrivals visits={bubbles}><div className={`app compact-shell role-${role}`}>
    <DemoNotebookStatus status={notebook.status}/>
    {modal==='completed'&&<CompletedVisits role={role} bubbles={bubbles} close={()=>setModal('')} openOffice={id=>{setOfficeOpenRequest(v=>v+1);setActiveId(id);setRole('office');setModal('')}}/>}
    <Navigation openRequest={menuRequest} role={role} setRole={setRole} openPage={setModal} openSettings={()=>setScenarios(!scenarios)}/>
    {scenarios&&<DemoPanels role={role} setRole={setRole} close={()=>setScenarios(false)} offline={offline} setOffline={setOffline} conflict={conflict} setConflict={setConflict} printFail={printFail} setPrintFail={setPrintFail}/>}
    {/* Field and office screens place the banner under their own toolbar (C-SB). */}
    {offline&&!workingBubbles.length&&<OfflineBanner/>}
    {!workingBubbles.length&&role!=='field'?<NoVisits create={create}/>:role==='field'
? <TouchField recovery={{count:bubbles.filter(visit=>visit.archived).length,enabled:false}} blockedReason={notebook.recoveryReadOnly?RECOVERY_READ_ONLY_REASON:undefined} requestReadingRemoval={requestReadingRemoval} canRequestReadingRemoval={canRequestReadingRemoval} openNavigation={()=>setMenuRequest(value=>value+1)} saveMassEntry={saveMassEntry} preserveCurrentReading={preserveCurrentReading} startNewReading={startNewReading} inputTarget={inputTarget} setInputTarget={setInputTarget} deduction={deduction} setDeduction={setDeduction} openDraftReading={openDraftReading} discardDraft={askRemoveDraft} quickNew={quickNew} resume={resume} resumed={()=>setResume(null)} quickReturn={back||undefined} actionError={actionError} requestTransfer={requestTransfer} key={listRevision} canRemoveBubble={canRemoveBubble} removeBubble={askRemoveBubble} removeItem={askRemoveItem} active={active} bubbles={workingBubbles} activeId={activeId} select={setActiveId} create={create} editPlate={plateModal} item={item} setItem={setItem} weight={weight} setWeight={setWeight} record={record} handoff={handoff} done={done} offline={offline} conflict={conflict} correctReading={correctReading} editBlocked={editBlocked} fieldReadOnly={fieldReadOnly}/>
      : restoredGuard(activeId)?<RestoredGuardNotice reason={notebook.recoveryReadOnly?RECOVERY_READ_ONLY_REASON:undefined} back={()=>setRole("field")}/>: <TouchOffice actionError={actionError} requestTransfer={requestTransfer} key={listRevision} startOffice={()=>workflow('start')} returnToField={()=>workflow('return')} canReturn={!confirmed&&!closed&&!slipsBy[activeId]} canRemoveBubble={canRemoveBubble} removeBubble={askRemoveBubble} removeItem={askRemoveItem} openRequest={officeOpenRequest} flow={flowBy[activeId]||{}} setFlow={flow=>setFlowBy(v=>({...v,[activeId]:flow}))} blocked={offline||conflict} active={active} bubbles={bubbles} activeId={activeId} select={setActiveId} create={create} openEntry={()=>setModal('record-entry')} editPlate={plateModal} correctReading={correctReading} editBlocked={editBlocked} adopted={adopted} setAdopted={setAdopted} confirmed={confirmed} startConfirm={()=>{setConfirmed(true);note(`${active.id}：内場から顧客確認を開始（演示）`)}} slips={slips} addSlip={()=>{if(!confirmed)return tell('先に顧客確認を開始してください。');setSlips(v=>addSupplementSlip(v));setClosed(false);note(`${active.id}：追加単を作成（目標フロー）`)}} closeSplit={()=>{const reason=closeBlockReason(itemNames,slips);if(reason)return tell(reason);setClosed(true);note(`${active.id}：分単を終了（演示）`)}} closed={closed} print={print} removeSlip={removeSlip} confirmPrint={confirmPrint} notPrinted={notPrinted} printBlocked={printBlockReason(active)} vehicleLocked={vehicleLocked} pay={pay} done={done} offline={offline} actor={actor}/>}
    {deleting&&<DeleteDialog deleting={deleting} visit={bubbles.find(b=>b.id===deleting.id)} error={deleteError} close={()=>setDeleting(null)} confirm={confirmRemove}/>}
    {boardTransfer&&<BoardTransferDialog pending={boardTransfer} error={boardTransferError} close={()=>setBoardTransfer(null)} confirm={confirmBoardTransfer}/>}
    {(modal==='plate'||modal==='new-vehicle')&&<VehicleEntry key={`${modal}-${activeId}`} error={actionError} history={plateHistory} initialPlate={draft} initialFeature={feature} initialField={modal==='plate'?plateEntryField:'details'} isNew={modal==='new-vehicle'} bubbles={bubbles} activeId={activeId} close={closeVehicle} save={savePlate}
      returnTo={vehicleQuick.returnTo} onReturn={returnFromNew} resume={vehicleQuick.resume?vehicleResume:undefined} pendingCheck={vehicleQuick.pendingCheck} quickNew={vehicleQuick.quickNew?snapshot=>quickNew({page:plateFrom,vehicle:snapshot}):undefined}/>}
    {modal==='record-entry'&&<OfficeRecordEntry key={activeId} visit={active} item={item} setItem={setItem} weight={weight} setWeight={setWeight} close={()=>setModal('')} actor={actor} blocked={editBlocked} save={record}/>}
  </div></BubbleArrivals></OverlayContext.Provider></LocaleProvider>;
}

function RestoredGuardNotice({back,reason}) {
  const t=useT();
  return <section className="demo-notebook-guard" role="alert"><p>{t(reason||'復元した内場処理中の来場は閲覧のみです。取引状態は復元していません。')}</p><button type="button" onClick={back}>{t('外場画面を確認')}</button></section>;
}

// C-S6 (cancel a visit) / C-S7 (delete an item): centred alert, cancel first, inline error, input kept.
function DeleteDialog({deleting,visit,error,close,confirm}) {
  const t=useT();
  const isVisit=deleting.type==='visit',isDraft=deleting.type==='draft',isReading=deleting.type==='reading';
  return <AlertDialog label={isVisit?'来場取消の確認':'削除の確認'} tone="danger"
    dismissOnBackdrop={isReading||isVisit}
    head={<><VisitChip visit={visit} bare showDate/><LanguageButton/></>}
    title={isReading?'この1回の計量を削除しますか？':isVisit?'この来場を取り消しますか？':`${deleting.label} を削除しますか？`}
    body={isReading?'選択した1回だけが対象です。他の計量と履歴は残します。':isVisit?'作業一覧から取り除きます。記録と来場番号は保持されます。正式注文・付款の取消ではありません。':isDraft?'選択した未入力明細を取り消します。原入力は履歴に残します。':`この品目の計量 ${deleting.count} 件を明細から削除します。元の記録は削除履歴に残します。`}
    error={error||undefined}
    cancel={{onClick:close}}
    confirm={{label:isVisit?'来場を取り消す':'削除する',icon:isVisit?<CloseIcon/>:<TrashIcon size={18}/>,onClick:confirm}}>
    {isReading?<div className="c-delete-summary c-reading-delete-summary"><strong>{t(deleting.label)}</strong><span>{t('明細')} {deleting.ordinal}</span><span>{t('実称')} {formatAmount(deleting.amounts.gross,unitOf(deleting.label))} {t(unitOf(deleting.label))}{unitOf(deleting.label)==='kg'&&<> · {t('控除')} {formatAmount(deleting.amounts.deduction,'kg')} kg · {t('正味')} {formatAmount(deleting.amounts.net,'kg')} kg</>}</span></div>:isDraft?<div className="c-delete-summary"><strong>{t(deleting.label)}</strong><span>{deleting.rawWeight||t('重量未入力')}</span></div>:!isVisit&&<div className="c-delete-summary"><strong>{t(deleting.label)}</strong><span>{t('計量')} <b className="c-num">{deleting.count}</b> {t('件')}</span><span className="c-weight"><span className="c-num">{formatAmount(deleting.total,unitOf(deleting.label))}</span> {t(unitOf(deleting.label))}</span></div>}
  </AlertDialog>;
}

// C-S4: デモ設定 ON — the push-down role bar (S3) and the floating exception-scenario card (S4).
// Both are marked デモ専用; the card never covers the menu button, and the menu's デモ設定 turns them off.
function DemoPanels({role,setRole,close,offline,setOffline,conflict,setConflict,printFail,setPrintFail}) {
  const t=useT();
  const scenarios=[['通信断',offline,setOffline],['同じ項目の編集競合',conflict,setConflict],['印刷失敗／結果不明',printFail,setPrintFail]];
  return <>
    <div className="c-demo-bar" role="region" aria-label={t('デモ専用 役割切替')}>
      <span className="c-demo-badge" data-tone="light">{t('デモ専用')}</span>
      <span className="c-demo-bar-note">{t('レビュー用の画面切替 · 実際の社員権限ではありません')}</span>
      {[['field','外場画面を確認'],['office','内場画面を確認']].map(([value,label])=><button key={value} type="button" aria-pressed={role===value} onClick={()=>{setRole(value);close()}}>{role===value&&<CheckIcon size={20}/>}<span>{t(label)}</span></button>)}
    </div>
    <aside className="c-demo-panel" aria-label={t('例外シナリオ（デモ専用）')}>
      <div className="c-demo-panel-head"><h2>{t('例外シナリオ')}</h2><span className="c-demo-badge" data-tone="light">{t('デモ専用')}</span></div>
      <div className="c-demo-panel-body">
        <p>{t('通常の現場画面には表示しない演示用設定です。')}</p>
        <fieldset><legend className="c-sr">{t('例外シナリオ')}</legend>{scenarios.map(([label,checked,set])=><label key={label} data-checked={checked||undefined}><input type="checkbox" checked={checked} onChange={e=>set(e.target.checked)}/><span className="c-demo-check" aria-hidden="true">{checked&&<CheckIcon size={20}/>}</span><span>{t(label)}</span></label>)}</fieldset>
        <p className="c-demo-panel-foot">{t('すべてブラウザ内の演示。注文・顧客・支払・印刷設備に送信しません。')}</p>
      </div>
    </aside>
  </>;
}
