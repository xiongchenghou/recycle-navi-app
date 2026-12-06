import {verifyFieldFiveMeasurementSource} from './fieldFiveMeasurement.mjs';
import {exactNet} from './fieldReadingSummary.mjs';
import {productNames,withNames} from './fieldDataI18n.mjs';
// Presentation of already validated controller snapshots. No wire decoding,
// identity allocation, arithmetic, requests, persistence or permission policy.
export const liveReadingKey = scope => JSON.stringify([scope.workId, scope.lineId, scope.readingId]);
const text = value => typeof value === 'string' ? value : null;
// The validated kernel net is numeric; display it without recomputing from raw.
const netText = value => typeof value==='number'&&Number.isFinite(value)?String(value):text(value);
// The office adopted or changed this line after the field read it (the answer names the reason): re-read and try again, or the slip is
// printed and only the office can change it. Neither is a success and neither is fatal.
const STALE=new Set(['FIELD_STALE_BINDING','FIELD_RECONCILIATION_REQUIRED','FIELD_READING_RECONCILIATION_REQUIRED']);
const OFFICE_BUSY=new Set(['FIELD_LEASE_HELD','FIELD_LEASE_REQUIRED']);
const adoptedKind=error=>STALE.has(error)?'adoptedChanged':error==='FIELD_CORE_LOCKED'?'coreLocked':null;
export function liveNotice({session={},work={},reading={},removal={},restoration='unsupported',readOnlyReason='',durable=false,replay={},submit={},resumable=false}) {
 if(session.error==='FIELD_QUALIFICATION_FAILED'||session.error==='FIELD_LEAVE_FAILED')return {kind:'qualification',tone:'warning',action:'leave',scope:{kind:'session'}};
 if(restoration==='readonly')return {kind:'restoredReadonly',tone:'warning',action:null};
 if(work.status==='create-unknown')return {kind:'createUnknown',tone:'warning',action:'queryCreate',abandon:'abandonCreate',...(replay?.create===true?{replay:'replayCreate'}:{}),scope:{kind:'work',workId:work.workId??null}};
 // The work-level lane carries 送出 and 補改車牌 (submit.action); each says which one is unsettled.
 const amend=submit.action==='amendPlate';
 if(submit.status==='unknown')return {kind:amend?'plateUnknown':'submitUnknown',tone:'warning',action:'querySubmit',scope:{kind:'work',workId:work.workId??null}};
 if(removal.status==='unknown')return {kind:'removalUnknown',tone:'warning',action:'queryRemoval',scope:{kind:'removal',workId:work.workId,lineId:removal.lineId,readingId:removal.readingId}};
 if(reading.status==='unknown')return {kind:'readingUnknown',tone:'warning',action:'queryReading',abandon:'abandonReading',...(replay?.reading===true?{replay:'replayReading'}:{}),scope:{kind:'reading',workId:work.workId,lineId:reading.lineId,readingId:reading.readingId}};
 if(readOnlyReason)return {kind:'readonly',tone:'warning',reason:readOnlyReason,action:null};
 {const kind=adoptedKind(reading.error)||adoptedKind(removal.error);
  if(kind)return {kind,tone:'warning',action:kind==='adoptedChanged'?'rereadWork':null,...(kind==='adoptedChanged'?{scope:{kind:'work',workId:work.workId??null}}:{})};}
 // The office is working on this line (it holds the lease): wait, it is not an error on this terminal.
 if(OFFICE_BUSY.has(reading.error)||OFFICE_BUSY.has(removal.error))return {kind:'officeBusy',tone:'warning',action:null};
 if(removal.status==='rejected')return {kind:'removalFailed',tone:'warning',action:null};
 if(reading.error==='FIELD_READING_INPUT_INVALID')return {kind:'invalidInput',tone:'warning',action:null};
 if(reading.error==='FIELD_READING_SNAPSHOT_FAILED')return {kind:'readingUnverified',tone:'warning',action:'refreshReading',scope:{kind:'reading',workId:work.workId,lineId:reading.lineId,readingId:reading.readingId}};
 // A refused plate correction was told on the plate page (the person chose to go back without it): nothing to say here.
 if(submit.status==='rejected'&&!amend)return {kind:submit.error==='FIELD_VERSION_CONFLICT'?'submitStale':'submitFailed',tone:'warning',action:null};
 if(submit.status==='blocked')return {kind:amend?'plateUnverified':'submitUnverified',tone:'warning',action:'querySubmit',scope:{kind:'work',workId:work.workId??null}};
 if(removal.status==='blocked')return {kind:'removalUnverified',tone:'warning',action:'refreshRemoval',scope:{kind:'removal',workId:work.workId,lineId:removal.lineId,readingId:removal.readingId}};
 if(work.status==='error'&&work.workId)return {kind:'viewUnverified',tone:'warning',action:'refreshWork',scope:{kind:'work',workId:work.workId}};
 if(reading.error==='FIELD_READING_NEEDS_REVIEW')return {kind:'needsReview',tone:'warning',action:null};
 if(reading.error==='FIELD_CLIENT_SEQUENCE_CONFLICT')return {kind:'sequenceConflict',tone:'warning',action:null};
 // A draft restored after a reload: the person continues it with one button (never a dead end).
 if(resumable===true&&reading.status==='blocked'&&reading.error==='FIELD_READING_RECOVERY_REQUIRED')return {kind:'resumeDraft',tone:'warning',action:'resumeReading',scope:{kind:'reading',workId:work.workId,lineId:reading.lineId,readingId:reading.readingId}};
 if(work.status==='error'||work.status==='inactive'||work.error||reading.status==='blocked'||reading.status==='inactive'||reading.error)return {kind:'restricted',tone:'warning',action:null};
 if(work.status==='creating'||reading.status==='creating'||reading.status==='recording'||submit.status==='sending')return {kind:'pending',tone:'neutral',action:null};
 if(work.status==='loading')return {kind:'pending',tone:'neutral',action:null};
 // Ordinary keystroke transport stays in the connection indicator. Create,
 // record, submit and recovery above still carry their visible progress.
 if(reading.pendingCount>0||reading.status==='syncing')return {kind:'pending',tone:'neutral',action:null,activity:'input'};
 if(reading.needsProductSelection===true&&reading.canEdit===true)return {kind:'reselectProduct',tone:'warning',action:null};
 if(reading.lineId&&reading.status!=='recorded')return {kind:durable||!reading.draft?.weight?'draftDurable':'draft',tone:'neutral',action:null};
 return {kind:'ready',tone:'neutral',action:null};
}
export function projectLiveReadings({work,catalogItems=[],catalogNames={},localDrafts=[],savedOrder=[]}) {
 const view=work.view;
 if(!view||view.workId!==work.workId)return [];
 const rows=[],seen=new Set();
 const append=(source,local)=>{
  const scope={workId:work.workId,lineId:source.lineId,readingId:source.readingId},key=liveReadingKey(scope);
  if(seen.has(key))return;
  seen.add(key);
  const kernel=view.kernel.result.state.lines[source.lineId]?.readings[source.readingId];
  const raw=local?.state?.draft??kernel?.inputs??{};
  const original=source.sourceStatus==='AUTHORITATIVE'?source.recordedSource:null;
  const recorded=kernel?.recorded??null;
  const productId=original?.productId??raw.itemId;
  const product=catalogItems.find(p=>p.productId===productId);
  const nameVerified=!!product&&(!original||product.masterRevision===original.masterRevision);
  rows.push({scope,key,ordinal:rows.length+1,productId:text(productId),name:nameVerified?text(product.name):null,names:nameVerified?productNames(withNames(product,catalogNames)):{},nameUnverified:!!product&&!nameVerified,
   sourceStatus:source.sourceStatus,recorded:!!recorded,localStatus:local?.state?.status??null,needsReview:!!local?.needsReview,
   raw:{itemId:text(raw.itemId),unitCode:text(raw.unitCode),weight:text(raw.weight),deductionWeight:text(raw.deductionWeight),...Object.fromEntries(['tareWeight','dustRate'].filter(k=>Object.hasOwn(raw,k)).map(k=>[k,text(raw[k])]))},
   original:original?{gross:text(original.grossDecimal),deduction:text(original.deductionDecimal),unit:text(original.unitCode),masterRevision:original.masterRevision,sourceVersion:original.sourceVersion,...(original.measurementVersion===2?{measurementVersion:2,tare:original.tareDecimal,dustRate:original.dustRateDecimal}:{})}:null,
   // Exact net from the recorded source's decimal strings; the kernel's double value only when no source is available.
   net:recorded?{value:(original&&(original.measurementVersion===2?verifyFieldFiveMeasurementSource(original).netDecimal:exactNet(original.grossDecimal,original.deductionDecimal)))??netText(recorded.value),unit:text(original?.unitCode??recorded.unitCode)}:null});
 };
 // readingSources is listed by line id (the contract fixes it). The order the lines were typed in travels as the key order of
 // kernel lines (server: created_seq; arrays stay in line-id order so the receiver's same-cursor check holds): walk the sources
 // in that order, so rows another terminal typed, and rows right after a reload, keep the typed order too. A line missing from
 // the keys (should not happen) stays in the server order after the known ones.
 const typed=new Map(Object.keys(view.kernel.result.state.lines).map((id,i)=>[id,i])),at=id=>typed.get(id)??typed.size;
 for(const source of [...view.readingSources].sort((a,b)=>at(a.lineId)-at(b.lineId))){const local=localDrafts.find(d=>d.workId===work.workId&&d.state.lineId===source.lineId&&d.state.readingId===source.readingId);append(source,local);}
 // A local draft not yet in the accepted whole view remains visibly unconfirmed.
 for(const local of localDrafts)if(local.workId===work.workId&&local.state.lineId&&local.state.readingId)append({lineId:local.state.lineId,readingId:local.state.readingId,sourceStatus:'UNRECORDED',recordedSource:null},local);
 // Rows this terminal created carry their creation number: order by it, the typed order above as the tie-break and for rows
 // without a local draft; then number the rows.
 // The order this terminal already showed (kept on the device, fieldRowOrder.mjs) comes first: right after a reload the
 // journal has not been read back yet, so the creation numbers are missing and only the line-id order would be left.
 const kept=new Map(savedOrder.map((key,i)=>[key,i]));
 const numbered=rows.map((row,index)=>({row,index,number:kept.has(row.key)?kept.get(row.key):kept.size+(localDrafts.find(d=>d.workId===work.workId&&d.state.lineId===row.scope.lineId&&d.state.readingId===row.scope.readingId)?.number??0)}));
 numbered.sort((a,b)=>(a.number-b.number)||(a.index-b.index));
 return numbered.map(({row},i)=>({...row,ordinal:i+1}));
}

// After a query (or resend) settled a request whose answer was lost: a reading that ended recorded belongs on the detail page, not
// on the weight page with its record button greyed out. Null = stay where you are.
export function pageAfterQuery(reading){
 return reading?.status==='recorded'?'detail':null;
}
