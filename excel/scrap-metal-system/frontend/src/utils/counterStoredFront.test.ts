import {describe,it,expect} from 'vitest';
import {storedFrontPlateToFollow,storedFrontReceptionOpen,parseStoredFrontQualification,parseStoredFrontAdoption,storedFrontAdoptRequest,sameStoredFrontVehicle,type StoredFrontContext} from './counterStoredFront';
export const context:StoredFrontContext={sessionId:'visit',deviceId:'ipad',pcTabKey:'tab',customerId:38,testMode:false,
 vehicle:{plateNo:'0038',plateRegion:'湘南',plateClass:'480',plateKana:'き'}};
export const qualification={...context,eligible:true,reason:null,accountSelectionVersion:'account-v1',vehicleVersion:'vehicle-v1',
 sourceDocumentId:4,sourceVersion:'a'.repeat(64),expiryState:'UNKNOWN',expiresOn:null,
 requiresSamePersonConfirmation:true,requiresNewSignature:true,canRescan:true,historicalBasis:'STORED_REVIEWED_FRONT'};
export const adoption={schemaVersion:1,sessionId:'visit',deviceId:'ipad',pcTabKey:'tab',customerId:38,testMode:false,
 newIntakeId:99,sourceDocumentId:4,sourceVersion:'a'.repeat(64),accountSelectionVersion:'account-v1',vehicleVersion:'vehicle-v1',
 newIntakeVersion:'b'.repeat(64),sourceImageDigest:'c'.repeat(64),samePerson:true,reusedStoredDocument:true,scannedToday:false,
 historicalBasis:'STORED_REVIEWED_FRONT',adoptedByOperatorId:1,adoptedAt:'2026-10-04T02:00:00'};
describe('stored copy receipts',()=>{
 it('valid material still produces only an explicit adoption request',()=>{
  const q=parseStoredFrontQualification(qualification,context)!;expect(q).not.toBeNull();
  expect(storedFrontAdoptRequest(q)).toMatchObject({samePerson:true,sourceDocumentId:4,testMode:false});
  expect(parseStoredFrontAdoption(adoption,context,q)?.newIntakeId).toBe(99);
 });
 it.each(['sessionId','deviceId','pcTabKey','customerId','testMode'])('rejects different %s',key=>{
  const invalid={...qualification,[key]:key==='testMode'?true:key==='customerId'?39:'other'};
  expect(parseStoredFrontQualification(invalid,context)).toBeNull();
  expect(parseStoredFrontAdoption({...adoption,[key]:invalid[key as keyof typeof invalid]},context)).toBeNull();
 });
 it.each(['plateRegion','plateClass','plateKana','plateNo'])('the same tail does not hide a changed %s',key=>{
  const vehicle={...context.vehicle,[key]:'other'};
  expect(sameStoredFrontVehicle(vehicle,context.vehicle)).toBe(false);
  expect(parseStoredFrontQualification({...qualification,vehicle},context)).toBeNull();
 });
 it.each(['requiresSamePersonConfirmation','requiresNewSignature','canRescan'])('rejects missing %s',key=>{
  expect(parseStoredFrontQualification({...qualification,[key]:false},context)).toBeNull();
 });
 it('reuse does not decide actual presentation today',()=>{
  expect(parseStoredFrontAdoption({...adoption,presentedToday:false},context)).toBeNull();
  expect(parseStoredFrontAdoption({...adoption,scannedToday:true},context)).toBeNull();
  expect(parseStoredFrontAdoption({...adoption,reusedStoredDocument:false},context)).toBeNull();
 });
 it('source change and malformed copy do not count as success',()=>{
  const q=parseStoredFrontQualification(qualification,context)!;
  expect(parseStoredFrontAdoption({...adoption,sourceVersion:'d'.repeat(64)},context,q)).toBeNull();
  expect(parseStoredFrontAdoption({...adoption,newIntakeId:0},context,q)).toBeNull();
 });
 it.each(['EXPIRED','UNKNOWN','VALID'])('%s is reported separately, not silently converted to no document',expiryState=>{
  expect(parseStoredFrontQualification({...qualification,expiryState},context)?.expiryState).toBe(expiryState);
 });
 it('server already-adopted receipt is validated without reusing a newer archived slot',()=>{
  const q={...qualification,alreadyAdopted:true,sourceVersion:'d'.repeat(64),adoption};
  expect(parseStoredFrontQualification(q,context)?.adoption?.newIntakeId).toBe(99);
 });
});

/** T16（Q-20261009-05 E1）: 後端 requireOpen と同じ口径。読めていない受付は「開いている」として後端に任せる */
describe('storedFrontReceptionOpen', () => {
  const open = { id: 'visit', status: 'IN_PROGRESS', step: 'PROFILE', expiresAt: '2099-01-01T00:00:00' };
  it('申告の段の開いた受付だけ true', () => {
    expect(storedFrontReceptionOpen(open, 'visit')).toBe(true);
    expect(storedFrontReceptionOpen({ ...open, status: 'PENDING' }, 'visit')).toBe(true);
  });
  it('署名の段・署名済み・受け取り済み・伝票に結び付いた・終了・期限切れは false', () => {
    expect(storedFrontReceptionOpen({ ...open, step: 'SIGNATURE' }, 'visit')).toBe(false);
    expect(storedFrontReceptionOpen({ ...open, signedAt: '2026-10-09T10:00:00' }, 'visit')).toBe(false);
    expect(storedFrontReceptionOpen({ ...open, collectedAt: '2026-10-09T10:00:00' }, 'visit')).toBe(false);
    expect(storedFrontReceptionOpen({ ...open, slipId: 7 }, 'visit')).toBe(false);
    expect(storedFrontReceptionOpen({ ...open, status: 'COMPLETED' }, 'visit')).toBe(false);
    expect(storedFrontReceptionOpen({ ...open, expiresAt: '2026-10-09T10:00:00' }, 'visit', Date.parse('2026-10-09T10:00:01'))).toBe(false);
  });
  it('まだ読めていない・別の受付の情報しか無いときは true（後端の判定に任せる）', () => {
    expect(storedFrontReceptionOpen(null, 'visit')).toBe(true);
    expect(storedFrontReceptionOpen(undefined, 'visit')).toBe(true);
    expect(storedFrontReceptionOpen({ ...open, id: 'other', status: 'COMPLETED' }, 'visit')).toBe(true);
  });
});
describe('storedFrontPlateToFollow',()=>{
 const session={status:'IN_PROGRESS',pcTabKey:'tab',customerId:38,plateNo:'333'};
 const tab={id:'tab',customerId:38,plateNo:'444'};
 it('同じタブ・同じ客で PC の車号だけ違うときに新しい番号を返す',()=>{
  expect(storedFrontPlateToFollow(session,tab)).toBe('444');
  expect(storedFrontPlateToFollow({...session,status:'PENDING'},tab)).toBe('444');
  expect(storedFrontPlateToFollow(session,{...tab,plateNo:'0'})).toBe('0');
 });
 it('揃っていれば何も送らない（前後の空白は同じ番号）',()=>{
  expect(storedFrontPlateToFollow(session,{...tab,plateNo:'333'})).toBeNull();
  expect(storedFrontPlateToFollow({...session,plateNo:' 444 '},tab)).toBeNull();
 });
 it.each([
  ['別のタブ',{...session,pcTabKey:'other'},tab],
  ['別の客',session,{...tab,customerId:39}],
  ['PC に客なし',session,{...tab,customerId:null}],
  ['受付に客なし',{...session,customerId:undefined},tab],
  ['署名済み',{...session,signedAt:'2026-11-06T10:00:00'},tab],
  ['署名済み（状態）',{...session,status:'COMPLETED'},tab],
  ['取消',{...session,status:'CANCELLED'},tab],
  ['受付なし',null,tab],
  ['タブなし',session,null],
  ['車号が空',session,{...tab,plateNo:''}],
  ['車号の形が違う',session,{...tab,plateNo:'12345'}],
 ])('%s は揃えに行かない',(_,s,t)=>{expect(storedFrontPlateToFollow(s,t)).toBeNull();});
});
