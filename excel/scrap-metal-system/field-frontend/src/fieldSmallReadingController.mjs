import {calculateFieldFiveMeasurement} from './fieldFiveMeasurement.mjs';
import { captureFieldRawCommand } from './fieldRawCommand.mjs';
import { decodeFieldCatalogReply } from './fieldCatalogReply.mjs';
import { decodeFieldKernelReply } from './fieldKernelReply.mjs';
import { decodeFieldProducerReply } from './fieldProducerReply.mjs';
import { assertFieldJournalOriginalEqual } from './fieldJournalRecovery.mjs';
import { GARBAGE_ID, GARBAGE_REVISION, UNASSIGNED_REVISION } from './fieldReadingSourceSnapshot.mjs';

// Local draft is the latest captured intention, never proof of server acceptance.
// acceptedRaw is separate and only advances on accepted ACK/query for barriers.
// Parent owns the shared per-work sequence and validated whole view. Optional
// private persistence gates do not add an outbox, retry/rebase or adoption.
const failure=code=>Object.assign(new Error(code),{code});
const measurementKeys=['tareWeight','dustRate'];
const inputFields=['weight','deductionWeight',...measurementKeys];
const nonzero=v=>v!==undefined&&v!==''&&!(typeof v==='string'&&/^0+(?:\.0*)?$/.test(v));
const sameOptional=(a,b,keys)=>keys.every(k=>Object.hasOwn(a,k)===Object.hasOwn(b,k)&&a[k]===b[k]);
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
// A lease lives 60 s on the server. A write is never sent on one about to lapse: with less than LEASE_REFRESH_MS left it is renewed
// first, and once it may have lapsed (LEASE_LAPSED_MS, a few seconds for the clocks) it is taken afresh — a refused write parks the reading.
// 品名未入力（10-26 裁定 141）: 品名を選ばずに量った行。selectProduct/start/beginCorrection/resume へこの物を渡すか selectUnassigned() を呼ぶ。
// 送る値は itemId ""・unitCode "kg"・masterRevision 0×64（後端・快照の番兵と同じ）。PC はこの行を「品名未入力」と見せ、品名が入るまで印刷しない。
export const UNASSIGNED_PRODUCT=Object.freeze({productId:'',unitCode:'kg',masterRevision:UNASSIGNED_REVISION});
const isUnassigned=p=>!!p&&p.productId===''&&p.unitCode==='kg'&&p.masterRevision===UNASSIGNED_REVISION;
// 品名未入力へ替えるときは前の品目の自動の率・自動の控除を 0 へ戻す（productChange が見る既定値）。
const UNASSIGNED_DEFAULTS=Object.freeze({...UNASSIGNED_PRODUCT,defaultDustRateRaw:'0',defaultWeightDeductionRaw:'0'});
// ゴミ（外場ゴミ 案 1・契約 field-gomi-contract §1）: 品目一覧に無い予約の品目。送る値は itemId 'gomi'・unitCode "kg"・masterRevision 0×63＋1。
// ダスト・重量引は 0（外場は総重量と皮重だけ）。正味 0 以下は後端が断る（INVALID_READING）。
export const GARBAGE_PRODUCT=Object.freeze({productId:GARBAGE_ID,unitCode:'kg',masterRevision:GARBAGE_REVISION,defaultDustRateRaw:'0',defaultWeightDeductionRaw:'0'});
const isGarbage=p=>!!p&&p.productId===GARBAGE_ID&&p.unitCode==='kg'&&p.masterRevision===GARBAGE_REVISION;
// 記録できる品目: 本物の品目と版、または品名未入力（"" と kg と番兵）。
const productReady=(raw,revision)=>!!raw&&(raw.itemId?!!raw.unitCode&&!!revision:raw.itemId===''&&raw.unitCode==='kg'&&revision===UNASSIGNED_REVISION);
const LEASE_REFRESH_MS=20000,LEASE_LAPSED_MS=5000,LEASE_MS=60000;
export function createFieldSmallReadingController({client,workController,allocateId=()=>crypto.randomUUID(),allocateClientSeq,canWrite=()=>true,canRecover=canWrite,authorizeRestoredResume,canUseFullMeasurement=()=>false,persistence,sequenceTurn,timers=globalThis,leaseRenewMs=25000,now=()=>Date.now(),leaseWrites=true}) {
 if(!client||['prepare','send','queryOutcome'].some(k=>typeof client[k]!=='function')||!workController||
   ['getSnapshot','refresh','observeWriteCursor'].some(k=>typeof workController[k]!=='function')||
   typeof allocateId!=='function'||typeof allocateClientSeq!=='function'||typeof canWrite!=='function'||typeof canRecover!=='function'||typeof canUseFullMeasurement!=='function'||
   (authorizeRestoredResume!==undefined&&typeof authorizeRestoredResume!=='function')||
   (sequenceTurn!==undefined&&typeof sequenceTurn!=='function')||typeof leaseWrites!=='boolean')throw failure('FIELD_READING_CLIENT_INVALID');
 let persistent=null;
 if(persistence!==undefined){
  if(!persistence||![Object.prototype,null].includes(Object.getPrototypeOf(persistence))||Reflect.ownKeys(persistence).some(k=>!['markResolved','settle','saveIntent','releaseRejected'].includes(k)))throw failure('FIELD_READING_CLIENT_INVALID');
  const d=Object.getOwnPropertyDescriptors(persistence);
  if(['markResolved','settle'].some(k=>!d[k]?.enumerable||!Object.hasOwn(d[k],'value')||typeof d[k].value!=='function'))throw failure('FIELD_READING_CLIENT_INVALID');
  if(d.saveIntent&&(!d.saveIntent.enumerable||!Object.hasOwn(d.saveIntent,'value')||typeof d.saveIntent.value!=='function'))throw failure('FIELD_READING_CLIENT_INVALID');
  if(d.releaseRejected&&(!d.releaseRejected.enumerable||!Object.hasOwn(d.releaseRejected,'value')||typeof d.releaseRejected.value!=='function'))throw failure('FIELD_READING_CLIENT_INVALID');
  persistent={markResolved:d.markResolved.value,settle:d.settle.value,...(d.saveIntent?{saveIntent:d.saveIntent.value}:{}),...(d.releaseRejected?{releaseRejected:d.releaseRejected.value}:{})};
 }
 let state=freeze({status:'idle',draft:{itemId:'',unitCode:'',weight:'',deductionWeight:''},error:'',lineId:null,readingId:null,pendingCount:0,canRecord:false,canEdit:false,unknownQueries:0,correcting:false});
 let active=true,flight=null,original=null,queue=[],workId=null,epoch=null,version=null,fence=null,appendRequestId=null,acceptedRaw=null,masterRevision=null,finished=false,recording=false,floor=null,needsAcquire=false,recordedAwaiting=null,pendingSettlement=null;
 let intentFlight=Promise.resolve(),intentRevision=0,intentPending=0,intentFailure=null;
 let restored=false,restoredKnown=null,firstDraft=null,needsProductSelection=false;
 // Correction of a recorded reading: edits stay local (no request) until one confirmation sends lease + correctReading.
 let correcting=false,correctionBase=null,correctionMaster=null,fullMeasurement=false;
 const supportsFull=()=>fullMeasurement||canUseFullMeasurement()===true;
 const productDefaults=(draft,p,historical=false)=>{
  if(!p||isUnassigned(p)||!Object.hasOwn(p,'defaultDustRateRaw'))return draft;
  fullMeasurement=true;
  return {...draft,...(!Object.hasOwn(draft,'tareWeight')?{tareWeight:'0'}:{}),...(!Object.hasOwn(draft,'dustRate')?{dustRate:!historical&&p.unitCode==='kg'?(p.defaultDustRateRaw??'0'):'0'}:{})};
 };
 // 品目を選んだ・替えたとき（PC 開単の buildProductPatchPure と同じ口径）: 雑質率はその品目の率へ置き換える（kg の品目だけ・他は 0）。
 // 固定控除 kg は、未入力（空・0）か前の品目が自動で入れた値のままなら新しい品目の値へ。手で入れた控除は残す。
 // 同じ品目を選び直したときは今の値を残す。前の品目の率が残ると、銅A（0%）でも鉄くずの 5% が引かれて内場へ届いた（DT3 2026-10-13）。
 // 人が控除を打った読み取りは 0・空欄でも残す（PC の weightDeductionEdited と同じ）。再読込・修正の開始では、記録値が
 // 今の品目の固定控除と同じなら自動の値として扱う（PC が下書きに持つ autoWeightDeduction の代わり）。
 let autoDeduction=null,deductionEdited=false;
 const resumeDeduction=(draft,p)=>{deductionEdited=false;
  autoDeduction=p&&p.unitCode==='kg'&&nonzero(p.defaultWeightDeductionRaw)&&draft.deductionWeight===p.defaultWeightDeductionRaw?p.defaultWeightDeductionRaw:null;};
 const productChange=(draft,p,before)=>{
  if(!p||!before||before.itemId===p.productId)return draft;
  // 品名未入力で始める（前の品目が無い）ときは何も置き換えない: 打った率・控除をそのまま送る。
  if(isUnassigned(p)){if(before.itemId===null)return draft;p=UNASSIGNED_DEFAULTS;}
  const kg=p.unitCode==='kg',next={...draft};
  // 品名なしのまま外場で手で打ったダスト率は、後から品名を選んでも残す（品名が無い間に自動の率は入らないので、0 でない値は手の値）。
  const handDust=before.itemId===''&&nonzero(before.dustRate);
  if(Object.hasOwn(p,'defaultDustRateRaw')&&!handDust&&(Object.hasOwn(next,'dustRate')||fullMeasurement))next.dustRate=kg?(p.defaultDustRateRaw??'0'):'0';
  if(Object.hasOwn(p,'defaultWeightDeductionRaw')&&deductionEdited)autoDeduction=null;
  else if(Object.hasOwn(p,'defaultWeightDeductionRaw')){
   const fixed=kg&&nonzero(p.defaultWeightDeductionRaw)?p.defaultWeightDeductionRaw:null,now=before.deductionWeight,auto=autoDeduction!==null&&now===autoDeduction;
   if(fixed&&(!nonzero(now)||auto)){next.deductionWeight=fixed;autoDeduction=fixed;}
   else if(!fixed&&auto){next.deductionWeight='0';autoDeduction=null;}
   else if(nonzero(now))autoDeduction=null;
  }
  return next;
 };
 const listeners=new Set();
 // A lease lives 60 s on the server. While this reading is open and idle the page keeps it alive (a fresh server decision
 // each time, never a replayed expiry), so an edit after a pause does not fail on an expired lease.
 let renewTimer=null;
 // The server's expiry of the lease this page holds, while this device's clock agrees with it closely enough to judge by (else null:
 // the fixed renewal cadence alone, as before). Taking back a lease this page still holds renews nothing on the server, so its expiry
 // stays where the last renewal left it — DT3 2026-10-13: back on a row ~50 s later, the item change went out with 8 s left, was
 // refused LEASE_EXPIRED and froze the car. A sleeping screen lets it lapse the same way.
 let leaseUntil=null;
 function leaseDeadline(lease){const left=lease?.held?lease.expiresAtMs-now():NaN;return left>0&&left<=LEASE_MS+LEASE_LAPSED_MS?lease.expiresAtMs:null;}
 function refreshLeaseFirst(){
  const e=queue[0];if(leaseUntil===null||!e)return;const left=leaseUntil-now();
  if(e.kind==='lease'){if(e.intent.action==='renew'&&left<=LEASE_LAPSED_MS){queue[0]=entry('lease',{action:'acquire'});leaseUntil=null;}return;}
  if(e.kind==='reopen'||e.kind==='line'&&e.intent.type==='appendReading'||e.leaseRefreshed||left>=LEASE_REFRESH_MS)return;
  // Once per write: a reply that still reads short is left to the server to judge (never a loop of renewals).
  e.leaseRefreshed=true;queue.unshift(entry('lease',{action:left>LEASE_LAPSED_MS?'renew':'acquire'}));leaseUntil=null;
 }
 function stopRenew(){if(renewTimer!==null){timers.clearTimeout(renewTimer);renewTimer=null;}}
 function armRenew(){
  stopRenew();if(!active||finished||!leaseWrites)return;
  renewTimer=timers.setTimeout(()=>{
   renewTimer=null;
   if(!active||finished||!state.lineId)return;
   if(flight||queue.length||original||recording||state.status!=='ready'||!state.canEdit){if(flight)armRenew();return;}
   // Only the current reading may write. An earlier row's renewal queued here could never take the work turn and would
   // stay pending, which blocks every other row's writes (the 5th quick 1-2-Enter froze on the real backend). Wait instead.
   if(!canWrite()){armRenew();return;}
   queue.push(entry('lease',{action:'renew'}));pump().catch(()=>{});
  },leaseRenewMs);
  renewTimer?.unref?.(); // never keeps a Node process (tests) alive
 }
 function publish(patch){const next={...state,...patch,pendingCount:queue.length};next.canEdit=!!(active&&!restored&&next.lineId&&!finished&&!recording&&!intentFailure&&next.status!=='blocked');next.correcting=correcting;if(needsProductSelection)next.needsProductSelection=true;else delete next.needsProductSelection;state=freeze(next);for(const f of [...listeners]){try{f();}catch{/* Consumer failure cannot undo a result. */}}}
 function check(){if(!active)throw failure('FIELD_READING_INACTIVE');if(restored&&!canRecover())throw failure('FIELD_READING_UNAVAILABLE');}
 function saveLatest(intentId){
  if(!persistent?.saveIntent)return;
  const revision=++intentRevision;
  const captured=freeze({identity:{workId,lineId:state.lineId,readingId:state.readingId},intent:{intentId,revision,raw:{...state.draft}},
   ...(revision===1?{creationEpoch:epoch}:{})});
  intentPending++;
  intentFlight=intentFlight.then(async()=>{check();if(intentFailure)throw intentFailure;await persistent.saveIntent(captured);check();}).catch(()=>{
   intentFailure=failure('FIELD_READING_PERSISTENCE_FAILED');
   if(active)publish({status:original&&state.status==='unknown'?'unknown':'blocked',error:intentFailure.code,canRecord:false});
   throw intentFailure;
  }).finally(()=>{intentPending--;});
  // Keep the rejection observable to the event/pump without an unhandled
  // background rejection when edits arrive during an existing network flight.
  intentFlight.catch(()=>{});
 }
 async function durableIntent(){
  for(;;){const pending=intentFlight;try{await pending;}catch{
   check();publish({status:original?'unknown':'blocked',error:'FIELD_READING_PERSISTENCE_FAILED',canRecord:false});throw failure('FIELD_READING_PERSISTENCE_FAILED');
  }check();if(pending===intentFlight)return;}
 }
 async function context(requestId,turnSeq){const clientSeq=sequenceTurn?turnSeq:await allocateClientSeq();check();return {requestId,workId,epoch,lineId:state.lineId,readingId:state.readingId,expectedVersion:version,fence,clientSeq};}
 function measurementReady(draft){if(!measurementKeys.some(k=>Object.hasOwn(draft,k)))return true;try{return calculateFieldFiveMeasurement(draft).valid;}catch{return false;}}
 function correctionReady(draft){
  return measurementReady(draft)&&!!correctionBase&&Object.keys(draft).some(k=>draft[k]!==correctionBase[k])&&(draft.itemId?!!draft.unitCode:draft.unitCode==='kg')&&draft.weight!=='';
 }
 const FIRST_APPENDS=['appendReading','reopenFieldPartOnNewGoods'];
 function entry(kind,intent){return {kind,intent:freeze(structuredClone(intent)),requestId:allocateId()};}
 // 同時編集（設計 v3 §1・#1478）: leaseWrites=false の後端は格の書き込み・記録・修正を借りなしで版だけで判定する（後から書いた方が勝つ）。
 // そのとき読取は借りを取らない・続けない（いま触っている札は画面が presence で出す）。旧い後端・旧い画面は既定 true のまま従来どおり。
 const leaseEntries=action=>leaseWrites?[entry('lease',{action})]:[];
 // 版の衝突（VERSION_CONFLICT）は後端が記録した確かな断り: 最新を読み、この端末が変えた格だけを最新へ重ね、新しい requestId で送り直す
 // （unknown ではない・問い合わせの回数に数えない）。続けて MAX_CONFLICT_RESENDS 回ぶつかったら止め、値は下書きに残す。
 // GAP: 日誌を持つ端末（persistence）は断りを日誌で片付けるので従来どおり止める（今の外場はメモリの端末）。
 const MAX_CONFLICT_RESENDS=3;let conflictResends=0;
 async function resendAfterConflict(e){
  if(leaseWrites||persistent||conflictResends>=MAX_CONFLICT_RESENDS||!(e.kind==='line'&&e.intent.type==='inputChanged'||e.kind==='producer'))return false;
  try{await workController.refresh();}catch{return false;}
  check();const v=workController.getSnapshot().view,k=v?.kernel?.result,line=k?.state.lines[state.lineId],reading=line?.readings[state.readingId];
  if(!v||v.atCursor.epoch!==epoch||k.state.lifecycle!=='open'||!line||!reading||line.version<version)return false;
  const server={...reading.inputs};
  let merged=null,revision=null;
  if(e.kind==='producer'&&e.intent.correct){
   const sent=e.intent.correct.inputs,base=correctionBase??acceptedRaw;merged={...server};
   for(const f of Object.keys(sent))if(sent[f]!==base[f])merged[f]=sent[f];
   // 品目の版（masterRevision）は実際に送る品目に従う: 品目を内場の物のまま送るなら、内場が記録した版（Codex #1479 P2・後端は品目と版の食い違いを MASTER_CHANGED で断る）
   revision=e.intent.correct.masterRevision;
   if(merged.itemId!==sent.itemId){
    const src=v.readingSources?.find(r=>r.lineId===state.lineId&&r.readingId===state.readingId)?.recordedSource;
    if(!src||(src.productId??'')!==(merged.itemId??'')||!src.masterRevision)return false;
    revision=src.masterRevision;
   }
  }
  conflictResends++;version=line.version;fence=line.fence;
  if(merged){
   const inputs=merged;
   acceptedRaw=server;correctionBase=server;
   queue[0]=entry('producer',{correct:{inputs,masterRevision:revision}});
   publish({draft:{...inputs}});
  }else{
   // まだ送っていない格（列に残っている inputChanged）は自分の値のまま。届いた格は最新の値を受け取った値として持つ
   const queuedFields=new Set(queue.filter(q=>q.kind==='line'&&q.intent.type==='inputChanged').map(q=>q.intent.field));
   acceptedRaw={...server};
   const draft={...server};for(const f of queuedFields)if(Object.hasOwn(state.draft,f))draft[f]=state.draft[f];
   if(e.kind==='line')queue[0]=Object.assign(entry('line',e.intent),e.select?{select:true}:{},e.product?{product:e.product}:{});
   else queue[0]=entry('producer',{});
   publish({draft});
  }
  return true;
 }
 function catalogProduct(product){
  if(isUnassigned(product))return UNASSIGNED_PRODUCT;
  if(isGarbage(product))return GARBAGE_PRODUCT;
  const p=decodeFieldCatalogReply({wireVersion:'field-catalog/1',kind:'catalog',result:{items:[product],nextToken:null}}).items[0];
  if(!p.unitCode)throw failure('FIELD_READING_INPUT_INVALID');return p;
 }
 function plannedRaw(){
  const raw={...(acceptedRaw??{})};
  for(const e of queue){
   if(e.kind==='reopen')Object.assign(raw,e.intent.inputs);
   else if(e.kind==='line'){
    if(e.intent.type==='appendReading')Object.assign(raw,e.intent.inputs);
    else raw[e.intent.field]=e.intent.value;
   }
  }
  return raw;
 }
 function assertUnrecorded(allowCreating=false){
  const parent=workController.getSnapshot(),v=parent.view;
  const source=v?.readingSources?.find(r=>r.lineId===state.lineId&&r.readingId===state.readingId);
  if(parent.workId!==workId||!v||v.kernel.result.state.lifecycle!=='open'||
    (source?source.sourceStatus!=='UNRECORDED'||source.recordedSource!==null:
      !(allowCreating&&appendRequestId===null&&queue.some(e=>FIRST_APPENDS.includes(e.intent.type)))))
   throw failure('FIELD_READING_UNAVAILABLE');
 }
 function ensureRaw(field,value){
  captureFieldRawCommand({requestId:'raw-check',workId,epoch,lineId:state.lineId,readingId:state.readingId,expectedVersion:version??1,fence:fence??1,clientSeq:0},{type:'inputChanged',field,value});
 }
 function firstDraftContext(){
  const parent=workController.getSnapshot(),v=parent.view,k=v?.kernel?.result?.state;
  if(!firstDraft||parent.status!=='ready'||parent.workId!==workId||v?.atCursor.epoch!==epoch||k?.lifecycle!=='open'||k.lines[state.lineId]||k.deletedLineIds.includes(state.lineId)||k.deletedReadingIds.includes(state.readingId)||
    Object.values(k.lines).some(line=>Object.hasOwn(line.readings,state.readingId))||v.readingSources.some(r=>r.lineId===state.lineId||r.readingId===state.readingId))
   throw failure('FIELD_READING_RECOVERY_REQUIRED');
 }
 async function barrier(recorded=null){
  await workController.refresh();check();const parent=workController.getSnapshot(),v=parent.view;
  const k=v?.kernel?.result,line=k?.state.lines[state.lineId],reading=line?.readings[state.readingId];
  if(parent.workId!==workId||!v||v.atCursor.epoch!==epoch||(floor&&v.atCursor.seq<floor.seq)||k.state.lifecycle!=='open'||
    !line||line.version<version||line.fence<fence||!reading||reading.createdByRequestId!==appendRequestId||
    Object.keys(acceptedRaw).some(f=>reading.inputs[f]!==acceptedRaw[f])||!sameOptional(reading.inputs,acceptedRaw,measurementKeys))throw failure('FIELD_READING_SNAPSHOT_FAILED');
  const source=v.fieldState.sourceStates.find(s=>s.lineId===state.lineId);
  if(!source||source.pendingContext!==null||source.coreGate!=='UNADOPTED')throw failure('FIELD_READING_RECONCILIATION_REQUIRED');
  if(recorded){
   const readingSource=v.readingSources.find(r=>r.lineId===state.lineId&&r.readingId===state.readingId),originalSource=readingSource?.recordedSource;
   if(readingSource?.sourceStatus!=='AUTHORITATIVE'||!originalSource||originalSource.sourceEpoch!==epoch||(originalSource.productId??'')!==acceptedRaw.itemId||originalSource.masterRevision!==masterRevision||
    originalSource.sourceLineId!==state.lineId||originalSource.sourceVersion!==recorded.sourceVersion||originalSource.grossDecimal!==recorded.grossDecimal||
    originalSource.deductionDecimal!==recorded.deductionDecimal||originalSource.unitCode!==recorded.unitCode||
    !sameOptional(originalSource,recorded,['measurementVersion','tareDecimal','dustRateDecimal'])||(measurementKeys.some(k=>Object.hasOwn(acceptedRaw,k))&&originalSource.measurementVersion!==2))throw failure('FIELD_READING_SNAPSHOT_FAILED');
  }
  // The whole view supplies exact CAS values, never proof of who holds the lease.
  version=line.version;fence=line.fence;
  if(pendingSettlement){await persistent.settle(pendingSettlement,freeze(structuredClone(v)));check();pendingSettlement=null;}
  return v;
 }
 function decode(p,value){
  if(p.requestKind==='producer'){
   const expected={action:p.command.type,requestId:p.requestId,workId,digest:p.digest};
   if(value?.outcome==='unknown')return decodeFieldProducerReply({wireVersion:'field-producer/1',kind:'query',result:{requestKind:'producer',reply:value}},expected,true);
   return decodeFieldProducerReply({wireVersion:'field-producer/1',kind:'write',result:value,digestVersion:'sw-digest/2',digest:p.digest},expected);
  }
  return decodeFieldKernelReply({wireVersion:'sw-wire/1',kind:p.requestKind,result:value,digestVersion:'sw-digest/2',digest:p.digest},
    {requestKind:p.requestKind,requestId:p.requestId,workId,digest:p.digest});
 }
 function validateEffect(e,r){
  if(r.outcome!=='accepted')return;
  if(r.cursor.epoch!==epoch)throw failure('FIELD_READING_REPLY_INVALID');
  if(e.kind==='reopen'){
   if(r.affectedLines.length!==1||r.affectedLines[0].lineId!==state.lineId||r.recordedSources.length!==0)throw failure('FIELD_READING_REPLY_INVALID');
  }else if(e.kind==='producer'){
   if(r.affectedLines.length!==1||r.affectedLines[0].lineId!==state.lineId||r.recordedSources[0].readingId!==state.readingId)throw failure('FIELD_READING_REPLY_INVALID');
  }else if(r.lineVersion<1||r.fence<1||(version!==null&&(r.lineVersion<version||r.fence<fence))||
    (e.kind==='lease'&&!r.lease.held))throw failure('FIELD_READING_REPLY_INVALID');
 }
 async function consume(e,r,queried){
  if(r.outcome==='unknown'){publish({status:'unknown',error:'FIELD_READING_UNKNOWN',canRecord:false});return false;}
  if(persistent){
   try{await persistent.markResolved(original,freeze(structuredClone(r)));check();}
   catch{check();publish({status:'unknown',error:'FIELD_READING_PERSISTENCE_FAILED',canRecord:false});throw failure('FIELD_READING_PERSISTENCE_FAILED');}
   if(r.outcome==='accepted')pendingSettlement=original;
  }
  const resolvedOriginal=original;original=null;
  if(r.outcome==='rejected'&&r.reasonCode==='VERSION_CONFLICT'&&await resendAfterConflict(e))return true;
  if(r.outcome==='rejected'&&r.reasonCode==='VERSION_CONFLICT'&&!leaseWrites&&!persistent&&conflictResends>=MAX_CONFLICT_RESENDS){
   // 続けてぶつかった: 送るのを止める。修正は下書きを残し（画面が値を持つ）、理由は「同時に変更された」
   conflictResends=0;
   if(e.kind==='producer'&&e.intent.correct){queue.shift();publish({status:'blocked',error:'FIELD_READING_COEDIT_STOPPED',canRecord:false});throw failure('FIELD_READING_COEDIT_STOPPED');}
  }
  if(r.outcome==='accepted')conflictResends=0;
  if(r.outcome==='rejected'){
   if(e.kind==='reopen'){
    // A refused reopen created nothing: let the journal go of the original, forget the draft, and tell the caller why.
    if(persistent?.releaseRejected){try{await persistent.releaseRejected(resolvedOriginal);check();}catch{check();publish({status:'blocked',error:'FIELD_READING_PERSISTENCE_FAILED',canRecord:false});throw failure('FIELD_READING_PERSISTENCE_FAILED');}}
    queue.shift();publish({status:'error',error:`FIELD_${r.reasonCode}`,createRejected:true,canRecord:false});throw failure(`FIELD_${r.reasonCode}`);
   }
   if(e.kind==='producer'&&e.intent.correct){
    // A refused correction changed nothing on the server: the recorded reading stands as it was. Let the journal go of it and keep the
    // local correction draft, so the screen can still 修正をやめる or change it. Parked, it locked the whole car (DT3 2026-10-13).
    if(persistent?.releaseRejected){try{await persistent.releaseRejected(resolvedOriginal);check();}catch{check();publish({status:'blocked',error:'FIELD_READING_PERSISTENCE_FAILED',canRecord:false});throw failure('FIELD_READING_PERSISTENCE_FAILED');}}
    queue.shift();publish({status:'blocked',error:`FIELD_${r.reasonCode}`,canRecord:false});throw failure(`FIELD_${r.reasonCode}`);
   }
   const correctable=!persistent&&e.kind==='producer'&&['INVALID_READING','INVALID_UNIT'].includes(r.reasonCode);
   if(correctable)queue.shift();publish({status:correctable?'error':'blocked',error:`FIELD_${r.reasonCode}`,canRecord:false});throw failure(`FIELD_${r.reasonCode}`);
  }
  queue.shift();floor={...r.cursor};workController.observeWriteCursor({...r.cursor,lifecycle:null});
  if(e.kind==='reopen'){
   version=r.affectedLines[0].lineVersion;fence=r.affectedLines[0].fence;
   firstDraft=null;appendRequestId=e.requestId;acceptedRaw={...e.intent.inputs};needsAcquire=true;await barrier();
   if(!restored){queue.unshift(...leaseEntries('acquire'));needsAcquire=false;}
  }else if(e.kind==='producer'){
   version=r.affectedLines[0].lineVersion;fence=r.affectedLines[0].fence;recordedAwaiting=r.recordedSources[0];
   if(e.intent.correct){acceptedRaw={...e.intent.correct.inputs};masterRevision=e.intent.correct.masterRevision;publish({draft:{...acceptedRaw}});}
   await barrier(recordedAwaiting);finished=true;correcting=false;correctionBase=null;correctionMaster=null;recordedAwaiting=null;
  }else{
   version=r.lineVersion;fence=r.fence;if(e.kind==='lease'){leaseUntil=leaseDeadline(r.lease);armRenew();}
   if(e.kind==='line'&&e.intent.type==='appendReading'){
    firstDraft=null;appendRequestId=e.requestId;acceptedRaw={...e.intent.inputs};needsAcquire=true;await barrier();
    // A new acquire is decided by this bound principal on the server. Neither
    // holderRef="現場" nor the creation marker is current ownership proof.
    if(!restored){queue.unshift(...leaseEntries('acquire'));needsAcquire=false;}
   }else{
    if(e.kind==='line'){
     acceptedRaw[e.intent.field]=e.intent.value;
     if(e.intent.field==='itemId')masterRevision=null;
     if(e.product){masterRevision=e.product.masterRevision;needsProductSelection=false;}
    }
    if(queried||persistent){await barrier();if(queried&&!restored)queue.unshift(...leaseEntries('acquire'));}
   }
  }
  return true;
 }
 async function command(e,turnSeq){
  const c=await context(e.requestId,turnSeq);
  if(e.kind==='line')return captureFieldRawCommand(c,e.intent);
  if(e.kind==='lease'){const {readingId,...lease}=c;return {...lease,action:e.intent.action};}
  if(e.kind==='reopen'){
   // The first reading after 送出: one request that reopens the field part and creates the reading. It names the work seq just read.
   try{await workController.refresh({background:true});}catch{/* a stale seq is refused by the server and shown as such */}
   check();const seq=workController.getSnapshot().view?.kernel?.result?.state?.seq;
   return {...c,expectedWorkSeq:seq,type:'reopenFieldPartOnNewGoods',payload:{inputs:{...e.intent.inputs},source:'small',createLine:true,masterRevision:e.intent.masterRevision,pendingContext:null}};
  }
  if(e.intent.correct)return {...c,type:'correctReading',payload:{inputs:{...e.intent.correct.inputs},reason:null,masterRevision:e.intent.correct.masterRevision,target:null,pendingContext:null}};
  return {...c,type:'completeReading',payload:{masterRevision,pendingContext:null}};
 }
 async function run(queried){
  check();
  if(queried){
   let result;const e=queue[0],p=original;
   // queried==='replay': the same original again (same requestId, same bytes) after a query still could not tell.
   try{result=decode(p,await (queried==='replay'?client.replay(p):client.queryOutcome(p)));check();validateEffect(e,result);}catch{check();publish({status:'unknown',error:'FIELD_READING_UNKNOWN',canRecord:false});throw failure('FIELD_READING_UNKNOWN');}
   if(!await consume(e,result,true)){if(queried!=='replay'&&['RESULT_UNKNOWN','RESULT_EXPIRED'].includes(result.reasonCode))publish({unknownQueries:state.unknownQueries+1});return;}
   publish({unknownQueries:0});
   if(restored){publish({status:finished?'recorded':'blocked',error:finished?'':'FIELD_READING_RECOVERY_REQUIRED',canRecord:false});return;}
  }
  while(queue.length){
   // Persist the event even if the shared allocator subsequently fails closed.
   // Recheck inside the turn too: newer keys may arrive while it is queued.
   check();await durableIntent();
   const execute=async turnSeq=>{
    // A queued turn is not permission to revive a replaced reading/owner.
    check();if(sequenceTurn&&!canWrite())throw failure('FIELD_READING_UNAVAILABLE');
    await durableIntent();refreshLeaseFirst();const e=queue[0];
    if(e.select){await barrier();assertUnrecorded();}
    try{original=await client.prepare(e.kind==='reopen'?'producer':e.kind,await command(e,turnSeq));check();}catch{check();original=null;publish({status:'blocked',error:'FIELD_READING_PREPARE_FAILED',canRecord:false});throw failure('FIELD_READING_PREPARE_FAILED');}
    let result;
    try{result=decode(original,await client.send(original));check();validateEffect(e,result);}
    catch(error){
      check();
      // The gate refused before the network and released the journal original: nothing is outstanding. Block until the
      // reading is reloaded from its journal; do not claim an unknown outcome there is nothing to query.
      if(error?.code==='FIELD_READING_NOT_SENT'){original=null;
       // A first write (append / reopen) that was never sent created nothing: the draft is let go (the parent retires it) so the next tap starts afresh.
       const firstWrite=e.kind==='reopen'||(e.kind==='line'&&e.intent.type==='appendReading');
       if(firstWrite)queue.shift();
       publish({status:'blocked',error:'FIELD_READING_NOT_SENT',canRecord:false,...(firstWrite?{createRejected:true}:{})});throw failure('FIELD_READING_NOT_SENT');}
      publish({status:'unknown',error:'FIELD_READING_UNKNOWN',canRecord:false});throw failure('FIELD_READING_UNKNOWN');
    }
    return consume(e,result,false);
   };
   if(!await (sequenceTurn?sequenceTurn(execute):execute()))return;
  }
  // While a correction is open the draft is MEANT to differ from the accepted one: readiness is the correction's own test, never "unchanged"
  // (a lease renewal finishing mid-typing used to switch the send button off until the next key).
  const v=await barrier();publish({status:finished?'recorded':'ready',error:'',canRecord:correcting?correctionReady(state.draft):!finished&&productReady(acceptedRaw,masterRevision)&&
   Object.keys(acceptedRaw).every(k=>state.draft[k]===acceptedRaw[k])&&sameOptional(state.draft,acceptedRaw,measurementKeys)&&measurementReady(state.draft)});
 }
 function pump(queried=false){
  if(flight)return flight;
  flight=Promise.resolve().then(()=>run(queried)).catch(error=>{
   // A query/replay that settled the original (original gone) and then failed its read is no longer unknown: nothing is left to ask
   // about. Leaving it 'unknown' was a dead end — no query, no replay, the queued keys never sent (DT3: 41.5 on screen, 4 stored).
   // It is the ordinary re-readable state: refresh() re-reads, then sends what is queued.
   const settledThenUnread=queried&&!original&&state.status==='unknown';
   if(active&&((restored&&!original&&pendingSettlement)||settledThenUnread||(state.status!=='unknown'&&state.status!=='blocked'&&state.status!=='error')))publish({status:'blocked',error:'FIELD_READING_SNAPSHOT_FAILED',canRecord:false});
   throw error;
  }).finally(()=>{flight=null;if(state.status!=='unknown'){recording=false;if(active)publish({});}});
  publish({status:queried?'unknown':recording?'recording':state.status==='creating'?'creating':'syncing',error:'',canRecord:false});return flight;
 }
 const api={
  getSnapshot:()=>state,subscribe(f){if(typeof f!=='function')throw failure('FIELD_LISTENER_INVALID');listeners.add(f);return()=>listeners.delete(f);},
  restore({journal,identity,needsReview=false}={}){
   if(!active)return Promise.reject(failure('FIELD_READING_INACTIVE'));
   if(!canRecover()||!persistent||!journal||typeof journal.readReadingRecovery!=='function')return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   if(flight||state.lineId||restored)return Promise.reject(failure('FIELD_READING_BUSY'));
   let ids;
   try{
    if(!identity||![Object.prototype,null].includes(Object.getPrototypeOf(identity)))throw failure('FIELD_READING_UNAVAILABLE');
    const d=Object.getOwnPropertyDescriptors(identity),names=['workId','lineId','readingId'];
    if(Reflect.ownKeys(d).length!==3||names.some(k=>!d[k]?.enumerable||!Object.hasOwn(d[k],'value')))throw failure('FIELD_READING_UNAVAILABLE');
    ids=Object.fromEntries(names.map(k=>[k,d[k].value]));
   }catch{return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));}
   restored=true;
   const current=()=>{check();if(!canRecover())throw failure('FIELD_READING_UNAVAILABLE');};
   flight=Promise.resolve().then(async()=>{
    current();const recovery=await journal.readReadingRecovery(ids);current();
    const row=recovery?.record,parent=workController.getSnapshot();
    if(!row||row.workId!==ids.workId||row.lineId!==ids.lineId||row.readingId!==ids.readingId||parent.workId!==row.workId||!parent.view)
     throw failure('FIELD_READING_UNAVAILABLE');
    workId=row.workId;acceptedRaw={...row.acceptedRaw};intentRevision=row.latestIntent?.revision??0;
    publish({status:'blocked',error:'FIELD_READING_RECOVERY_REQUIRED',lineId:row.lineId,readingId:row.readingId,draft:{...(row.latestIntent?.raw??row.acceptedRaw)},canRecord:false});
    // An abandoned request may still have been applied by the server, so this reading is only a visible draft for a person to
    // reconcile: it is neither compared with the server view nor editable, and it holds no original that could block the work.
    if(needsReview){publish({status:'blocked',error:'FIELD_READING_NEEDS_REVIEW'});return;}
    // Creation identity comes from accepted original append history, never
    // inferred from the view. This is not current lease ownership proof.
    const settled=recovery.operations.filter(o=>o.phase==='settled'&&o.result.outcome==='accepted').sort((a,b)=>a.result.cursor.seq-b.result.cursor.seq);
    const append=settled.find(o=>(o.prepared.requestKind==='line'&&o.prepared.command.type==='appendReading')||(o.prepared.requestKind==='producer'&&o.prepared.command.type==='reopenFieldPartOnNewGoods'));
    const last=settled.at(-1),p=row.original;
    if(!p&&recovery.operations.length===0&&row.schema==='field-journal/2'&&row.latestIntent&&Object.values(acceptedRaw).every(v=>v==='')){
     epoch=row.creationEpoch;firstDraft={epoch,intentId:row.latestIntent.intentId};firstDraftContext();return;
    }
    if(append){appendRequestId=append.prepared.requestId;epoch=append.prepared.command.epoch;}
    else if((p?.requestKind==='line'&&p.command.type==='appendReading')||(p?.requestKind==='producer'&&p.command.type==='reopenFieldPartOnNewGoods'))epoch=p.command.epoch;
    else throw failure('FIELD_READING_RECOVERY_REQUIRED');
    if(last){
     if(last.result.cursor.epoch!==epoch)throw failure('FIELD_READING_RECOVERY_REQUIRED');
     if(last.prepared.requestKind==='producer'){
      // A correction is the same kind of settled producer write: the journal row already holds its corrected inputs.
      if(last.prepared.command.type==='reopenFieldPartOnNewGoods'){
       const r=decode(last.prepared,last.result);validateEffect({kind:'reopen'},r);
       version=r.affectedLines[0].lineVersion;fence=r.affectedLines[0].fence;masterRevision=last.prepared.command.payload.masterRevision;
      }else{
      if(!['completeReading','correctReading'].includes(last.prepared.command.type))throw failure('FIELD_READING_RECOVERY_REQUIRED');
      const r=decode(last.prepared,last.result);validateEffect({kind:'producer'},r);
      version=r.affectedLines[0].lineVersion;fence=r.affectedLines[0].fence;
      masterRevision=last.prepared.command.payload.masterRevision;recordedAwaiting=r.recordedSources[0];
      }
     }else{version=last.result.lineVersion;fence=last.result.fence;}
     floor={...last.result.cursor};
    }
    if(p){
     const c=p.command;
     if(p.workId!==workId||c.epoch!==epoch||c.lineId!==row.lineId||(p.requestKind!=='lease'&&c.readingId!==row.readingId))throw failure('FIELD_READING_RECOVERY_REQUIRED');
     let intent;
     if(p.requestKind==='line'&&c.type==='appendReading')intent={type:c.type,inputs:c.payload.inputs,createLine:c.payload.createLine};
     else if(p.requestKind==='line'&&c.type==='inputChanged')intent={type:c.type,field:c.payload.field,value:c.payload.value};
     else if(p.requestKind==='lease'&&['acquire','renew'].includes(c.action))intent={action:c.action};
     else if(p.requestKind==='producer'&&c.type==='reopenFieldPartOnNewGoods'){intent={type:c.type,inputs:{...c.payload.inputs},createLine:c.payload.createLine,masterRevision:c.payload.masterRevision};masterRevision=c.payload.masterRevision;}
     else if(p.requestKind==='producer'&&c.type==='completeReading'){intent={};masterRevision=c.payload.masterRevision;}
     else if(p.requestKind==='producer'&&c.type==='correctReading'){intent={correct:{inputs:{...c.payload.inputs},masterRevision:c.payload.masterRevision}};masterRevision=c.payload.masterRevision;correcting=true;}
     else throw failure('FIELD_READING_RECOVERY_REQUIRED');
     const known=recovery.operations.find(o=>o.phase!=='settled');
     if(known){assertFieldJournalOriginalEqual(p,known.prepared);restoredKnown=decode(p,known.result);original=p;}
     else{original=await client.prepare(p.requestKind,c,{queryOnly:true});current();assertFieldJournalOriginalEqual(p,original);}
     queue=[{kind:p.requestKind==='producer'&&c.type==='reopenFieldPartOnNewGoods'?'reopen':p.requestKind,intent:freeze(structuredClone(intent)),requestId:p.requestId}];
     if(c.expectedVersion!==null){version=c.expectedVersion;fence=c.fence;}
     publish({status:known?'blocked':'unknown',error:known?'FIELD_READING_RECOVERY_REQUIRED':'FIELD_READING_UNKNOWN',canRecord:false});
    }else{
     await barrier(recordedAwaiting);current();
     // A settled correction shows the corrected values (the journal row holds them), not an older intent's raw.
     if(recordedAwaiting){finished=true;recordedAwaiting=null;publish({status:'recorded',error:'',canRecord:false,...(last.prepared.command.type==='correctReading'?{draft:{...acceptedRaw}}:{})});}
    }
   }).catch(error=>{if(active)publish({status:'blocked',error:error.code??'FIELD_READING_SNAPSHOT_FAILED',canRecord:false});throw error;})
    .finally(()=>{flight=null;});
   return flight;
  },
  // A recorded small reading this page did not write (another page or device, before a reload): taken from the whole view as a
  // settled reading, only so that it can be corrected. Memory mode only —— with a journal the correction would have no recovery record.
  // The server decides the lease and the line state again on the correction; this only copies the exact CAS values.
  adopt({lineId,readingId}={}){
   if(!active)return Promise.reject(failure('FIELD_READING_INACTIVE'));
   if(persistent)return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   if(flight||queue.length||state.lineId||restored)return Promise.reject(failure('FIELD_READING_BUSY'));
   const parent=workController.getSnapshot(),v=parent.view,k=v?.kernel?.result,line=k?.state.lines[lineId],reading=line?.readings[readingId];
   const source=v?.fieldState?.sourceStates.find(s=>s.lineId===lineId);
   const recordedSource=v?.readingSources?.find(r=>r.lineId===lineId&&r.readingId===readingId)?.recordedSource;
   if(parent.status!=='ready'||!v||k.state.lifecycle!=='open'||!line||!reading||reading.recorded?.source!=='small'||!recordedSource||
    !source||source.pendingContext!==null||source.coreGate!=='UNADOPTED')return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   workId=parent.workId;epoch=v.atCursor.epoch;version=line.version;fence=line.fence;floor={...v.atCursor};
   appendRequestId=reading.createdByRequestId;acceptedRaw={...reading.inputs};masterRevision=recordedSource.masterRevision;finished=true;
   publish({status:'recorded',error:'',lineId,readingId,draft:{...acceptedRaw},canRecord:false});
   return Promise.resolve();
  },
  start(product,inputs){
   if(!active)return Promise.reject(failure('FIELD_READING_INACTIVE'));
   if(!canWrite())return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   if(restored||flight||queue.length||state.lineId)return Promise.reject(failure('FIELD_READING_BUSY'));
   try{
    const p=product===null?null:catalogProduct(product);
    const parent=workController.getSnapshot(),v=parent.view;
    if(parent.status!=='ready'||!v||v.kernel.result.state.lifecycle!=='open')throw failure('FIELD_READING_UNAVAILABLE');
    // After 送出 the server takes a new reading only through reopenFieldPartOnNewGoods, which names the item: no blank first reading.
    const reopen=v.fieldState?.fieldPart?.status==='complete';
    if(reopen&&!p)throw failure('FIELD_READING_ITEM_REQUIRED');
    if(!inputs||Reflect.ownKeys(inputs).some(k=>{const d=Object.getOwnPropertyDescriptor(inputs,k);return !inputFields.includes(k)||!d?.enumerable||!Object.hasOwn(d,'value');})||['weight','deductionWeight'].some(k=>{const d=Object.getOwnPropertyDescriptor(inputs,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw failure('FIELD_READING_INPUT_INVALID');
    workId=parent.workId;epoch=v.atCursor.epoch;masterRevision=p?.masterRevision??null;autoDeduction=null;deductionEdited=false;
    const draft=productChange(productDefaults({itemId:p?.productId??'',unitCode:p?.unitCode??'',...inputs},p),p,{itemId:null,deductionWeight:inputs.deductionWeight}),lineId=allocateId(),readingId=allocateId();
    const append=reopen?entry('reopen',{type:'reopenFieldPartOnNewGoods',inputs:draft,createLine:true,masterRevision:p.masterRevision}):entry('line',{type:'appendReading',inputs:draft,createLine:true});
    if(!reopen)captureFieldRawCommand({requestId:append.requestId,workId,epoch,lineId,readingId,expectedVersion:null,fence:null,clientSeq:0},append.intent);
    queue.push(append);publish({status:'creating',draft,lineId,readingId,canRecord:false});saveLatest(append.requestId);return pump();
   }catch(error){return Promise.reject(error?.code==='FIELD_READING_ITEM_REQUIRED'||error?.code==='FIELD_READING_UNAVAILABLE'?error:failure('FIELD_READING_INPUT_INVALID'));}
  },
  setInput(field,value){
   if(!active)return Promise.reject(failure('FIELD_READING_INACTIVE'));
   if(!canWrite())return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   if(correcting){
    if(restored||recording||flight||state.status==='blocked'||!inputFields.includes(field)||(measurementKeys.includes(field)&&(!supportsFull()||state.draft.unitCode!==''&&state.draft.unitCode!=='kg')))return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
    try{ensureRaw(field,value);}catch{return Promise.reject(failure('FIELD_READING_INPUT_INVALID'));}
    if(field==='deductionWeight')deductionEdited=true;
    const draft={...state.draft,[field]:value};publish({draft,canRecord:correctionReady(draft)});return Promise.resolve();
   }
   if(restored||!state.lineId||finished||recording||intentFailure||state.status==='blocked'||!inputFields.includes(field)||(measurementKeys.includes(field)&&(!supportsFull()||state.draft.unitCode!==''&&state.draft.unitCode!=='kg')))return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   try{ensureRaw(field,value);}catch{
    // This local value was not captured/sent. Retain the previous draft and keep
    // an unresolved original queryable, rather than silently swallowing an event rejection.
    publish({...(state.status==='unknown'||flight?{}:{status:'error'}),error:'FIELD_READING_INPUT_INVALID',canRecord:false});
    return Promise.reject(failure('FIELD_READING_INPUT_INVALID'));
   }
   if(field==='deductionWeight')deductionEdited=true;
   const e=entry('line',{type:'inputChanged',field,value});queue.push(e);publish({draft:{...state.draft,[field]:value},canRecord:false});saveLatest(e.requestId);
   return state.status==='unknown'?intentFlight.then(()=>{}):pump();
  },
  selectProduct(product){
   if(!active)return Promise.reject(failure('FIELD_READING_INACTIVE'));
   if(!canWrite())return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   if(correcting){
    if(restored||recording||flight||state.status==='blocked')return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
    try{
     const p=catalogProduct(product);
     const draft=productChange(productDefaults({...state.draft,itemId:p.productId,unitCode:p.unitCode},p,true),p,state.draft);
     if(p.unitCode!=='kg'&&['deductionWeight',...measurementKeys].some(k=>nonzero(draft[k])))throw failure('FIELD_READING_UNIT_CONFLICT');
     correctionMaster=p.masterRevision;publish({draft,canRecord:correctionReady(draft)});return Promise.resolve();
    }catch(error){return Promise.reject(failure(error.code==='FIELD_READING_UNIT_CONFLICT'?error.code:'FIELD_READING_UNAVAILABLE'));}
   }
   if(restored||!state.lineId||finished||recording||intentFailure||recordedAwaiting||state.status==='blocked')return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   try{
    const p=catalogProduct(product);assertUnrecorded(true);
    const draft=productChange(productDefaults({...state.draft,itemId:p.productId,unitCode:p.unitCode},p),p,state.draft);
    // A value this pick replaces (an automatic rate/deduction) is sent below; only values it keeps can conflict with a non-kg item.
    const changedKeys=['deductionWeight',...measurementKeys].filter(k=>Object.hasOwn(draft,k)&&draft[k]!==state.draft[k]);
    const planned=plannedRaw(),deductions=['deductionWeight',...measurementKeys].flatMap(k=>changedKeys.includes(k)?[draft[k]]:[planned[k],state.draft[k]]);
    if(p.unitCode!=='kg'&&deductions.some(nonzero))
     throw failure('FIELD_READING_UNIT_CONFLICT');
    ensureRaw('itemId',p.productId);ensureRaw('unitCode',p.unitCode);
    const item=entry('line',{type:'inputChanged',field:'itemId',value:p.productId});
    const unit=entry('line',{type:'inputChanged',field:'unitCode',value:p.unitCode});
    item.select=true;unit.select=true;unit.product=p;
    const defaults=changedKeys.map(field=>entry('line',{type:'inputChanged',field,value:draft[field]}));
    queue.push(item,unit,...defaults);publish({draft,canRecord:false});saveLatest(item.requestId);
    return state.status==='unknown'?intentFlight.then(()=>{}):pump();
   }catch(error){return Promise.reject(failure(error.code==='FIELD_READING_UNIT_CONFLICT'?error.code:'FIELD_READING_UNAVAILABLE'));}
  },
  selectUnassigned(){return api.selectProduct(UNASSIGNED_PRODUCT);},
  resume(product=null){
   const recovering=restored;
   if(!active||!canWrite()||!state.lineId||finished||flight||queue.length||original||pendingSettlement||intentFailure||intentPending||
     (recovering?(!authorizeRestoredResume||state.status!=='blocked'||state.error!=='FIELD_READING_RECOVERY_REQUIRED'):state.status==='blocked'))
    return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   let resumedProduct=null;
   if(recovering&&product!==null){
    try{resumedProduct=catalogProduct(product);if(resumedProduct.productId!==state.draft.itemId||resumedProduct.unitCode!==state.draft.unitCode)throw failure('FIELD_READING_UNAVAILABLE');}
    catch{return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));}
   }
   flight=Promise.resolve().then(async()=>{
    const first=firstDraft;
    if(first){await workController.refresh();check();firstDraftContext();}
    else{await barrier();assertUnrecorded();}
    if(recovering){
     // Settled readings request only a new lease, never replay latest raw.
     // A genuinely never-dispatched draft instead retains its captured intent
     // key/IDs/raw for its first append; the parent pins the exact durable row.
     const allowed=await authorizeRestoredResume(freeze({identity:{workId,lineId:state.lineId,readingId:state.readingId},acceptedRaw:{...acceptedRaw},latestRaw:{...state.draft},intentRevision,
      ...(first?{firstAppend:{...first}}:{})}));
     check();const parent=workController.getSnapshot();
     if(allowed!==true||!canWrite()||parent.status!=='ready'||parent.workId!==workId||
       parent.view?.kernel?.result?.state.lifecycle!=='open')throw failure('FIELD_READING_UNAVAILABLE');
     if(first)firstDraftContext();
     // The private connection supplies the current qualified catalog row, never a
     // guessed revision. Raw intent and accepted inputs remain separate and exact.
     // 品名未入力の下書きは選び直す品目が無い: 番兵の版で続ける（品名を選ばせる頁へ行かない）。
     if(!resumedProduct&&state.draft.itemId===''&&state.draft.unitCode==='kg')resumedProduct=UNASSIGNED_PRODUCT;
     masterRevision=resumedProduct?.masterRevision??null;resumeDeduction(state.draft,resumedProduct);
     needsProductSelection=!!state.draft.itemId&&!resumedProduct;
     restored=false;needsAcquire=false;
    }
    if(first)queue.push({kind:'line',intent:freeze({type:'appendReading',inputs:{...state.draft},createLine:true}),requestId:first.intentId});
    else queue.push(...leaseEntries('acquire'));
    await run(false);
   }).catch(error=>{
    if(active&&state.status!=='unknown'&&state.status!=='blocked')publish({status:'blocked',error:restored?'FIELD_READING_RECOVERY_REQUIRED':'FIELD_READING_SNAPSHOT_FAILED',canRecord:false});
    throw error;
   }).finally(()=>{flight=null;if(active)publish({});});
   publish({status:'syncing',error:'',canRecord:false});return flight;
  },
  replayPending(){if(!active)return Promise.reject(failure('FIELD_READING_INACTIVE'));if(restored&&!canRecover())return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));if(!original||state.status!=='unknown'||typeof client.replay!=='function')return Promise.reject(failure('FIELD_READING_REPLAY_UNAVAILABLE'));publish({unknownQueries:0});return pump('replay');},
  queryPending(){if(!active)return Promise.reject(failure('FIELD_READING_INACTIVE'));if(restored&&!canRecover())return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));if(!original||state.status!=='unknown')return Promise.reject(failure('FIELD_READING_QUERY_UNAVAILABLE'));return pump(true);},
  refresh(){
   if(!active)return Promise.reject(failure('FIELD_READING_INACTIVE'));
   if(flight)return flight;
   if(restored){
    const recoverable=['FIELD_READING_RECOVERY_REQUIRED','FIELD_READING_SNAPSHOT_FAILED'].includes(state.error)||
     (state.error==='FIELD_READING_PERSISTENCE_FAILED'&&restoredKnown&&original);
    if(!canRecover()||state.status!=='blocked'||!recoverable||(original&&!restoredKnown))return Promise.reject(failure('FIELD_READING_REFRESH_UNAVAILABLE'));
    flight=Promise.resolve().then(async()=>{
     if(restoredKnown&&original){const r=restoredKnown;validateEffect(queue[0],r);await consume(queue[0],r,true);}
     else{
      await barrier(recordedAwaiting);
      if(recordedAwaiting){finished=true;recordedAwaiting=null;}
     }
     restoredKnown=null;
     publish({status:finished?'recorded':'blocked',error:finished?'':'FIELD_READING_RECOVERY_REQUIRED',canRecord:false});
    }).catch(error=>{check();publish({status:'blocked',error:pendingSettlement?'FIELD_READING_SNAPSHOT_FAILED':error.code??'FIELD_READING_SNAPSHOT_FAILED',canRecord:false});throw error;}).finally(()=>{flight=null;});
    return flight;
   }
   if(original||state.status!=='blocked'||state.error!=='FIELD_READING_SNAPSHOT_FAILED')return Promise.reject(failure('FIELD_READING_REFRESH_UNAVAILABLE'));
   flight=Promise.resolve().then(async()=>{
    await barrier(recordedAwaiting);
    if(recordedAwaiting){finished=true;recordedAwaiting=null;}
    if(needsAcquire){queue.unshift(...leaseEntries('acquire'));needsAcquire=false;}
    await run(false);
   }).catch(error=>{check();if(state.status!=='unknown'&&!(state.status==='blocked'&&state.error!=='FIELD_READING_SNAPSHOT_FAILED'))publish({status:'blocked',error:'FIELD_READING_SNAPSHOT_FAILED',canRecord:false});throw error;})
    .finally(()=>{flight=null;recording=false;if(active)publish({});});
   publish({status:'syncing',canRecord:false});return flight;
  },
  // Starts correcting a recorded reading (only on a line the office has not adopted: the barrier rejects anything else).
  beginCorrection(product=null){
   // A recorded reading restored after a reload is this terminal's own, settled reading: it can be corrected like any other.
   if(!active||!canWrite()||!state.lineId||!finished||flight||queue.length||original||pendingSettlement||intentFailure||intentPending||(restored&&!canRecover())||correcting)
    return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   flight=Promise.resolve().then(async()=>{
    await barrier();
    const p=product===null?null:catalogProduct(product);
    if(p&&(p.productId!==acceptedRaw.itemId||p.unitCode!==acceptedRaw.unitCode))throw failure('FIELD_READING_UNAVAILABLE');
    // A correction preserves the historical zero-compatible measurement; today's master rate is only for new readings.
    const draft=productDefaults({...acceptedRaw},p,true);resumeDeduction(draft,p);
    restored=false;finished=false;correcting=true;needsAcquire=true;correctionBase={...acceptedRaw};correctionMaster=p?.masterRevision??null;
    publish({status:'ready',error:'',draft,canRecord:correctionReady(draft)});
   }).catch(error=>{check();throw error;}).finally(()=>{flight=null;});
   return flight;
  },
  // The one confirmation: take the lease, then send the correction with the full new inputs.
  submitCorrection(){
   if(!active||!canWrite()||!correcting||!state.canRecord||flight||queue.length||recording)return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   const inputs={...state.draft};recording=true;
   queue.push(...leaseEntries('acquire'),entry('producer',{correct:{inputs,masterRevision:correctionMaster??masterRevision}}));
   publish({status:'recording',canRecord:false});return pump();
  },
  // Leaves correction mode without sending anything (only while nothing has been sent for it).
  cancelCorrection(){
   if(!active||!correcting||flight||queue.length||original||recording)return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   correcting=false;finished=true;correctionBase=null;correctionMaster=null;publish({status:'recorded',error:'',draft:{...acceptedRaw},canRecord:false});return Promise.resolve();
  },
  completeReading(){
   if(!active||!canWrite()||!state.canRecord||flight||queue.length||finished)return Promise.reject(failure('FIELD_READING_UNAVAILABLE'));
   // Renew is a fresh server decision immediately before recording, not a
   // replayed expiry or a holder label interpreted by this client.
   recording=true;queue.push(...leaseEntries('renew'),entry('producer',{}));publish({status:'recording',canRecord:false});return pump();
  },
  hasPending:()=>!!(flight||queue.length||original||pendingSettlement||intentPending||intentFailure),
  invalidate(){active=false;stopRenew();publish({status:'inactive',error:'FIELD_READING_INACTIVE',canRecord:false});},
 };
 return api;
}
