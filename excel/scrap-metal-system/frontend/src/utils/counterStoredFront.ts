import type { SlipTabState } from '../types';
export interface StoredFrontVehicle { plateNo:string; plateRegion:string; plateClass:string; plateKana:string }
/**
 * 旧写しを採用した受付で PC が車号を直したとき、受付へ揃えに行く番号（無ければ null・大王 2026-11-06 問答卡「受付跟着改，客人直接签」）。
 * ここは「送ってよいか」の入口だけ。採用済みか・署名済みかの本当の判断は後端 followPlateNo が持ち、外れれば何も変えない。
 */
export function storedFrontPlateToFollow(
 session:{status?:string;pcTabKey?:string;customerId?:number;plateNo?:string;signedAt?:string}|null|undefined,
 tab:{id:string;customerId?:number|null;plateNo?:string}|null|undefined,
):string|null{
 if(!session||!tab||session.pcTabKey!==tab.id||session.customerId==null||session.customerId!==tab.customerId)return null;
 if((session.status!=='PENDING'&&session.status!=='IN_PROGRESS')||session.signedAt)return null;
 const plate=(tab.plateNo??'').trim();
 return /^[0-9]{1,4}$/.test(plate)&&plate!==(session.plateNo??'').trim()?plate:null;
}
export interface StoredFrontContext {
 sessionId:string; deviceId:string; pcTabKey:string; customerId:number; testMode:boolean; vehicle:StoredFrontVehicle;
 /** 法人の司機直接署名（Q-21）: 渡すと「その司機の旧写し」の経路（`/stored-front/driver`）で資格を読み・採用する */
 contactId?:number;
}
export interface StoredFrontAdoption {
 schemaVersion:1; sessionId:string; deviceId:string; pcTabKey:string; customerId:number; testMode:boolean;
 newIntakeId:number; sourceDocumentId:number; sourceVersion:string; accountSelectionVersion:string; vehicleVersion:string;
 newIntakeVersion:string; sourceImageDigest:string; samePerson:true; reusedStoredDocument:true; scannedToday:false;
 historicalBasis:'STORED_REVIEWED_FRONT'|'STORED_FRONT_VISUAL_MATCH'; adoptedByOperatorId:number; adoptedAt:string;
 /** 目視照合（大王 2026-10-10 v3）で採用した印。来歴が STORED_FRONT_VISUAL_MATCH のときだけ true */
 visualMatch?:true; unmetReason?:string;
}
export interface StoredFrontQualification extends StoredFrontContext {
 eligible:boolean; reason?:string|null; alreadyAdopted?:boolean; adoption?:StoredFrontAdoption;
 accountSelectionVersion:string; vehicleVersion:string; sourceDocumentId?:number; sourceVersion?:string;
 expiryState:'NONE'|'UNKNOWN'|'VALID'|'EXPIRED'; expiresOn?:string|null;
 /** 司機の経路だけ。採用の要求に載せて、司機または写しが変わっていないかをサーバーが確かめる */
 driverVersion?:string; contactId?:number;
 /** 目視照合（v3）: 厳密には使えないが、操作員が写しの顔を見て採用してよい（後端の判定・写しの番号と版が揃うときだけ true） */
 visualAdoptable?:boolean;
}
export interface StoredFrontAdoptRequest {
 pcTabKey:string; deviceId:string; customerId:number; testMode:boolean; accountSelectionVersion:string;
 vehicleVersion:string; sourceDocumentId:number; sourceVersion:string; samePerson:true;
 /** システムが自動採用したときだけ true（人の「同じ方です・使う」は付けない）。監査 detail の auto=1 になる */
 automatic?:true;
 /** 目視照合（v3）: 操作員が写しの顔を見て押したときだけ true。監査 detail の vis=1 になる */
 visualMatch?:true;
}
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==='string'&&!!v.trim();
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&(v as number)>0;
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
/** 採用の来歴: 厳密な写し、または目視照合（visualMatch=true を伴うときだけ） */
const basisOk=(v:Record<string,unknown>)=>v.historicalBasis==='STORED_REVIEWED_FRONT'
 ||(v.historicalBasis==='STORED_FRONT_VISUAL_MATCH'&&v.visualMatch===true);
/** 後端の visualAdoptable を、採用に要る写しの番号・版（司機は司機の版も）が揃うときだけ信じる */
function withVisual(q:StoredFrontQualification,v:Record<string,unknown>,driver:boolean):StoredFrontQualification {
 const ok=v.visualAdoptable===true&&!q.eligible&&!q.alreadyAdopted&&positive(q.sourceDocumentId)&&digest(q.sourceVersion)&&(!driver||text(v.driverVersion));
 return {...q,visualAdoptable:ok};
}
export function storedFrontVehicle(tab:Pick<SlipTabState,'plateNo'|'pendingPlateRegion'|'pendingPlateClass'|'pendingPlateKana'>):StoredFrontVehicle {
 return {plateNo:tab.plateNo||'',plateRegion:tab.pendingPlateRegion||'',plateClass:tab.pendingPlateClass||'',plateKana:tab.pendingPlateKana||''};
}
export function sameStoredFrontVehicle(a:unknown,b:StoredFrontVehicle):boolean {
 return obj(a)&&(Object.keys(b) as (keyof StoredFrontVehicle)[]).every(k=>a[k]===b[k]);
}
function binding(v:Record<string,unknown>,c:StoredFrontContext) {
 return v.sessionId===c.sessionId&&v.deviceId===c.deviceId&&v.pcTabKey===c.pcTabKey&&v.customerId===c.customerId&&v.testMode===c.testMode;
}
export function parseStoredFrontAdoption(v:unknown,c:StoredFrontContext,q?:StoredFrontQualification):StoredFrontAdoption|null {
 if(!obj(v)||!binding(v,c)||v.schemaVersion!==1||v.samePerson!==true||v.reusedStoredDocument!==true||v.scannedToday!==false
  ||'presentedToday' in v||!basisOk(v)||!positive(v.newIntakeId)||!positive(v.sourceDocumentId)
  ||!positive(v.adoptedByOperatorId)||!text(v.adoptedAt)||!Number.isFinite(Date.parse(v.adoptedAt))
  ||!text(v.accountSelectionVersion)||!text(v.vehicleVersion)||!digest(v.sourceVersion)||!digest(v.newIntakeVersion)||!digest(v.sourceImageDigest))return null;
 if(q&&(v.accountSelectionVersion!==q.accountSelectionVersion||v.vehicleVersion!==q.vehicleVersion
  ||(!q.alreadyAdopted&&(v.sourceDocumentId!==q.sourceDocumentId||v.sourceVersion!==q.sourceVersion))))return null;
 return v as unknown as StoredFrontAdoption;
}
export function parseStoredFrontQualification(v:unknown,c:StoredFrontContext):StoredFrontQualification|null {
 if(!obj(v)||!binding(v,c)||!sameStoredFrontVehicle(v.vehicle,c.vehicle)||typeof v.eligible!=='boolean'
  ||!text(v.accountSelectionVersion)||!text(v.vehicleVersion)||!['NONE','UNKNOWN','VALID','EXPIRED'].includes(String(v.expiryState))
  ||(v.reason!=null&&typeof v.reason!=='string')||(v.expiresOn!=null&&(typeof v.expiresOn!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v.expiresOn))))return null;
 const q=v as unknown as StoredFrontQualification;
 if(q.alreadyAdopted){const adoption=parseStoredFrontAdoption(v.adoption,c,q);return q.eligible&&adoption?{...q,adoption}:null;}
 if(q.eligible&&(!positive(q.sourceDocumentId)||!digest(q.sourceVersion)||v.requiresSamePersonConfirmation!==true
  ||v.requiresNewSignature!==true||v.canRescan!==true||v.historicalBasis!=='STORED_REVIEWED_FRONT'))return null;
 return withVisual(q,v,false);
}
/** visual=true は操作員の目視照合（v3）。厳密に使える写しでは目視を名乗らない（従来の要求） */
export function storedFrontAdoptRequest(q:StoredFrontQualification,visual=false):StoredFrontAdoptRequest|null {
 const asVisual=visual&&!q.eligible&&q.visualAdoptable===true;
 if((!q.eligible&&!asVisual)||q.alreadyAdopted||!positive(q.sourceDocumentId)||!digest(q.sourceVersion))return null;
 return {pcTabKey:q.pcTabKey,deviceId:q.deviceId,customerId:q.customerId,testMode:q.testMode,
  accountSelectionVersion:q.accountSelectionVersion,vehicleVersion:q.vehicleVersion,sourceDocumentId:q.sourceDocumentId,sourceVersion:q.sourceVersion,samePerson:true,
  ...(asVisual?{visualMatch:true as const}:{})};
}

/* ───────── 法人の司機直接署名（Q-21 (d)）。個人の関数は広げず、司機の口径を別に持つ ───────── */
export interface DriverAdoptRequest {
 pcTabKey:string; deviceId:string; customerId:number; contactId:number; driverVersion:string;
 sourceDocumentId:number; sourceVersion:string; testMode:boolean; automatic?:true; visualMatch?:true;
}
function driverBinding(v:Record<string,unknown>,c:StoredFrontContext) {
 return v.sessionId===c.sessionId&&v.deviceId===c.deviceId&&v.pcTabKey===c.pcTabKey&&v.customerId===c.customerId
  &&v.testMode===c.testMode&&positive(c.contactId)&&v.contactId===c.contactId;
}
/** 採用の印（サーバーが受付に書く）は端末・タブを持たない。受付・会社・司機・営業の回だけを照らす */
function driverStampBinding(v:Record<string,unknown>,c:StoredFrontContext) {
 return v.sessionId===c.sessionId&&v.customerId===c.customerId&&v.testMode===c.testMode&&positive(c.contactId)&&v.contactId===c.contactId;
}
export function parseDriverAdoption(v:unknown,c:StoredFrontContext,q?:StoredFrontQualification):Record<string,unknown>|null {
 if(!obj(v)||!driverStampBinding(v,c)||v.schemaVersion!==1||v.reusedStoredDocument!==true||v.scannedToday!==false||'presentedToday' in v
  ||!basisOk(v)||!positive(v.newIntakeId)||!positive(v.sourceDocumentId)||!positive(v.adoptedByOperatorId)
  ||!text(v.adoptedAt)||!Number.isFinite(Date.parse(v.adoptedAt))||!text(v.driverVersion)||!text(v.driverName)||!text(v.companyName)
  ||!digest(v.sourceVersion)||!digest(v.newIntakeVersion)||!digest(v.sourceImageDigest))return null;
 if(q&&(v.driverVersion!==q.driverVersion||(!q.alreadyAdopted&&(v.sourceDocumentId!==q.sourceDocumentId||v.sourceVersion!==q.sourceVersion))))return null;
 return v;
}
/** サーバーの司機資格を、帯（`storedFrontView`）が読む形へ。司機の版・司機 id を持たせる（車両・口座の版は司機の経路に無い） */
export function parseDriverQualification(v:unknown,c:StoredFrontContext):StoredFrontQualification|null {
 if(!obj(v)||!driverBinding(v,c)||typeof v.eligible!=='boolean'||!['NONE','UNKNOWN','VALID','EXPIRED'].includes(String(v.expiryState))
  ||(v.reason!=null&&typeof v.reason!=='string')||(v.expiresOn!=null&&(typeof v.expiresOn!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v.expiresOn))))return null;
 const base={...(v as object),vehicle:c.vehicle,accountSelectionVersion:String(v.driverVersion??''),vehicleVersion:'driver',contactId:c.contactId} as unknown as StoredFrontQualification;
 if(base.alreadyAdopted){
  const adoption=parseDriverAdoption(v.adoption,c,{...base,driverVersion:text((v.adoption as Record<string,unknown>|undefined)?.driverVersion)?String((v.adoption as Record<string,unknown>).driverVersion):undefined});
  return base.eligible&&adoption?base:null;
 }
 if(base.eligible&&(!positive(base.sourceDocumentId)||!digest(base.sourceVersion)||!text(v.driverVersion)||v.requiresSamePersonConfirmation!==true
  ||v.requiresNewSignature!==true||v.canRescan!==true||v.historicalBasis!=='STORED_REVIEWED_FRONT'))return null;
 return withVisual(base,v,true);
}
/** visual=true は操作員の目視照合（v3）。システムの自動採用は目視を名乗れない */
export function driverAdoptRequest(q:StoredFrontQualification,automatic=false,visual=false):DriverAdoptRequest|null {
 const asVisual=visual&&!q.eligible&&q.visualAdoptable===true;
 if((!q.eligible&&!asVisual)||(visual&&automatic)||q.alreadyAdopted||!positive(q.sourceDocumentId)||!digest(q.sourceVersion)||!positive(q.contactId)||!text(q.driverVersion))return null;
 return {pcTabKey:q.pcTabKey,deviceId:q.deviceId,customerId:q.customerId,contactId:q.contactId,driverVersion:q.driverVersion,
  sourceDocumentId:q.sourceDocumentId,sourceVersion:q.sourceVersion,testMode:q.testMode,...(automatic?{automatic:true as const}:{}),
  ...(asVisual?{visualMatch:true as const}:{})};
}

/**
 * 旧写しの帯を出してよい受付か（後端 requireOpen と同じ口径・Q-20261009-05 E1/T16）。受付がまだ読めていない・別の受付の情報しか
 * 無いときは「開いている」として後端の判定に任せる（後端は終わった受付に COUNTER_SESSION_CLOSED を返し、帯は黙って閉じる）。
 * ⚠️ 帯の中の isCurrent には混ぜない —— 自動採用の結果が途中で捨てられる。表示の条件と後始末にだけ使う。
 */
export function storedFrontReceptionOpen(
  session: { id?: string; status?: string; step?: string; signedAt?: string; collectedAt?: string; slipId?: number; expiresAt?: string } | null | undefined,
  sessionId: string,
  now: number = Date.now(),
): boolean {
  if (!session || session.id !== sessionId) return true;
  if (session.status !== 'PENDING' && session.status !== 'IN_PROGRESS') return false;
  if (session.step !== 'PROFILE') return false;
  if (session.signedAt || session.collectedAt || session.slipId != null) return false;
  if (session.expiresAt) {
    const expires = Date.parse(session.expiresAt);
    if (Number.isFinite(expires) && expires <= now) return false;
  }
  return true;
}
