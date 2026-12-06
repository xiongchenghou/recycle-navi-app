import { describe, expect, it } from 'vitest';
import { counterPcCompanyId, counterRegistrationReady, counterRegistrationIdentity, counterRegistrationPersonChanged, counterRegistrationValue, restoreCounterPcCompanyDisplay } from './counterRegistrationIdentity';
it('同人の空値・回填は手入力を消さず、別人は前の私的資料を捨てる',()=>{
 expect(counterRegistrationValue('09011112222',true,'09099998888',false)).toBe('09011112222');
 expect(counterRegistrationValue('09011112222',false,'',false)).toBe('09011112222');
 expect(counterRegistrationValue('09011112222',true,'',true)).toBe('');
 expect(counterRegistrationValue('',false,'09099998888',false)).toBe('09099998888');
});
it('法人・担当者と個人の本人識別を分け、古い後端でも会社切替は分ける',()=>{
 expect(counterRegistrationIdentity({kind:'CORPORATE',companyId:3,returningPerson:{customerId:3,contactId:4}})).not.toBe(counterRegistrationIdentity({kind:'CORPORATE',companyId:3,returningPerson:{customerId:3,contactId:5}}));
 expect(counterRegistrationIdentity({kind:'INDIVIDUAL',returningPerson:{customerId:4}})).not.toBe(counterRegistrationIdentity({kind:'INDIVIDUAL',returningPerson:{customerId:5}}));
 expect(counterRegistrationIdentity({kind:'CORPORATE',companyId:3})).not.toBe(counterRegistrationIdentity({kind:'CORPORATE',companyId:4}));
});

it('空の回填は別人という証拠にしないが、確かなIDや会社の切替は境界にする',()=>{
 const previous={kind:'INDIVIDUAL' as const,returningPerson:{customerId:4}};
 expect(counterRegistrationPersonChanged(previous,{kind:'INDIVIDUAL'})).toBe(false);
 expect(counterRegistrationPersonChanged({kind:'INDIVIDUAL'},previous)).toBe(false);
 expect(counterRegistrationPersonChanged(previous,{kind:'INDIVIDUAL',returningPerson:{customerId:5}})).toBe(true);
 expect(counterRegistrationPersonChanged({kind:'CORPORATE',companyId:1},{kind:'CORPORATE',companyId:2})).toBe(true);
});

// #427: preselection requires the server's PC binding, not a plate-history guess.
describe('counterPcCompanyId', () => {
  it.each([
    ['{}', undefined],
    ['{"partyKind":"CORPORATE","pcCustomerId":22}', 22],
    ['{"partyKind":"INDIVIDUAL","pcCustomerId":22}', undefined],
    ['{"partyKind":"CORPORATE","pcCustomerId":33}', 33],
    ['{"partyKind":"CORPORATE","pcCustomerId":"22"}', undefined],
    ['invalid', undefined],
  ])('validates %s', (displayJson, expected) => {
    expect(counterPcCompanyId(displayJson)).toBe(expected);
  });
});


describe('署名へ進める登録状態',()=>{
 it('法人は有効なPC指定IDと一致したserver selectionが必要',()=>{
  const selected={kind:'CORPORATE' as const,companyId:22};
  expect(counterRegistrationReady('CORPORATE',selected,false,22)).toBe(true);
  expect(counterRegistrationReady('CORPORATE',selected,false)).toBe(false);
  expect(counterRegistrationReady('CORPORATE',selected,false,33)).toBe(false);
  expect(counterRegistrationReady('CORPORATE',{...selected,companySelectionRequired:true},false,22)).toBe(false);
 });
 it('申告経路も法人はPC指定必須、個人は会社を要求しない',()=>{
  expect(counterRegistrationReady('CORPORATE',null,true)).toBe(false);
  expect(counterRegistrationReady('CORPORATE',null,true,22)).toBe(true);
  expect(counterRegistrationReady('INDIVIDUAL',null,true)).toBe(true);
  expect(counterRegistrationReady(null,null,true)).toBe(false);
 });
 it('登録中や別の名義の応答では進ませない',()=>{
  expect(counterRegistrationReady('INDIVIDUAL',null,false)).toBe(false);
  expect(counterRegistrationReady('SOLE_PROPRIETOR',{kind:'INDIVIDUAL'},false)).toBe(false);
  expect(counterRegistrationReady('INDIVIDUAL',{kind:'INDIVIDUAL'},false)).toBe(true);
 });
});

describe('registration restoration keeps the current PC display',()=>{
 it('restores PC company context after a scan without replacing current item, total or plate fields',()=>{
  const current={pcCustomerId:22,items:[{productName:'current'}],total:'200',plateRegion:'横浜',plateSync:{rev:2}};
  const incoming={pcCustomerId:22,partyKind:'CORPORATE',company:{name:'合成会社',phone:'0450000000'},items:[],total:'100',plateRegion:'相模',plateSync:{rev:1}};
  const source=JSON.stringify(current);
  expect(JSON.parse(restoreCounterPcCompanyDisplay(source,JSON.stringify(incoming),source)!)).toEqual({...current,partyKind:'CORPORATE',company:incoming.company});
 });
 it('preserves a newer explicit empty company telephone rather than restoring an older nonempty snapshot',()=>{
  const requested=JSON.stringify({pcCustomerId:22,partyKind:'CORPORATE',company:{name:'合成会社',phone:'0450000000'}});
  const current=JSON.stringify({pcCustomerId:22,partyKind:'CORPORATE',company:{name:'合成会社',phone:''}});
  expect(JSON.parse(restoreCounterPcCompanyDisplay(current,requested,requested)!).company.phone).toBe('');
 });
 it('never creates PC company ownership from a stale registration, absent ID or another company',()=>{
  const incoming=JSON.stringify({pcCustomerId:22,partyKind:'CORPORATE',company:{name:'合成会社',phone:'0450000000'}});
  for(const value of [{company:{name:'合成会社'}},{pcCustomerId:23},{pcCustomerId:22,partyKind:'INDIVIDUAL'}]) {
   const current=JSON.stringify(value);
   expect(restoreCounterPcCompanyDisplay(current,incoming,current)).toBe(current);
  }
 });
});
