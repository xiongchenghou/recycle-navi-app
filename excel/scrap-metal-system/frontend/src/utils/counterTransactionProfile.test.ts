import { describe, expect, it } from 'vitest';
import type { CounterSession } from '../api/counter';
import { profileChoiceTabPatch, registeredFallbackChoice, transactionProfileContext, transactionProfileChoice, transactionProfilePendingChoice, transactionProfileChoiceForTab, type TransactionProfileChoice } from './counterTransactionProfile';
import { counterDocumentChoiceBlocksSave, counterSessionIdForSave } from './counterKnownCustomerBinding';
import type { SlipTabState } from '../types';

const visitor = {version:'id-1',sessionId:'receipt-1',accountId:1,intakeId:5,sha256:'a'.repeat(64),pcTabKey:'tab-1',plateNo:'0789',
  orderName:'合成 注文名',registeredName:'合成 登録名',registeredAddress:'合成 登録住所',accountSelectionVersion:'account-1',vehicleVersion:'vehicle-1',
  person:{name:'合成 本人名',address:'合成 本人住所',phone:'000-0000-0000'}};
const choice = {choiceRev:'choice-1',accountSelectionVersion:'account-1',identityVersion:'id-1',vehicleVersion:'vehicle-1',
  name:{source:'CUSTOM',value:'合成 取引名'},address:{source:'REGISTERED',value:'合成 登録住所'},chosenByOperatorId:1,chosenAt:'2026-10-03T12:00:00'};
function session(overrides = {}): CounterSession {
  return {id:'receipt-1',customerId:1,intakeId:5,pcTabKey:'tab-1',plateNo:'0789',
    identityResolution:JSON.stringify({outcome:'SEPARATE_VISITOR',visitor}),
    displayJson:JSON.stringify({currentTransactionVisitor:visitor,transactionProfileChoice:choice}),...overrides} as CounterSession;
}
// A stale choice accepted after any source/version change would silently print another visit's selection.
describe('交易選択の固定來源', () => {
  it.each(['"unexpected"','[]','42','null'])('display JSON がobjectでない%sは採用しない',displayJson=>{
    expect(transactionProfileContext(session({displayJson}))).toBeNull();
    expect(transactionProfileChoice(session({displayJson}))).toBeNull();
  });
  const profileContext = {sessionId:'receipt-1',pcTabKey:'tab-1',accountId:1,accountSelectionVersion:'account-1',identityVersion:'id-1',vehicleVersion:'vehicle-2',choiceRev:null,
    ready:true,signed:true,collected:true,registered:{name:'合成 登録名',address:'合成 登録住所'},confirmed:{name:'合成 本人名',address:'合成 本人住所',phone:'00000000000',source:'CONFIRMED_PROFILE'},
    vehicle:{plateNo:'0789',plateRegion:'合成地域',plateClass:'400',plateKana:'あ'},difference:{name:true,address:true},canReselect:true,reason:null};
  it('正常ONEにvisitorがなくても専用GETの本人資料と四版を読める',()=>{
    const read = session({identityResolution:JSON.stringify({outcome:'ONE',customerId:1}),displayJson:JSON.stringify({transactionProfileContext:profileContext})});
    expect(transactionProfileContext(read)?.identityVersion).toBe('id-1');
    expect(transactionProfileContext(read)?.sources.confirmed.address).toBe('合成 本人住所');
  });
  it('現在車両版はsigned visitorを変更せず専用GETから読む',()=>{
    const read = session({displayJson:JSON.stringify({currentTransactionVisitor:visitor,transactionProfileContext:profileContext})});
    expect(transactionProfileContext(read)?.vehicleVersion).toBe('vehicle-2');
    expect(visitor.vehicleVersion).toBe('vehicle-1');
  });
  it('別tabの専用contextは古いvisitorへfallbackしない',()=>{
    const read = session({displayJson:JSON.stringify({currentTransactionVisitor:visitor,transactionProfileContext:{...profileContext,pcTabKey:'other'}})});
    expect(transactionProfileContext(read)).toBeNull();
  });
  const boundTab = {id:'tab-1',customerId:1,plateNo:'0789',customerName:choice.name.value,transactionAddress:choice.address.value,
    pendingPlateRegion:'合成地域',pendingPlateClass:'400',pendingPlateKana:'あ'} as SlipTabState;
  const completeContext = {...profileContext,vehicleVersion:'vehicle-1',choiceRev:choice.choiceRev,transactionProfileChoice:choice};
  const ownChoice: TransactionProfileChoice={...choice,choiceRev:'own-old',name:{source:'CUSTOM',value:'合成 保存名'},address:{source:'CUSTOM',value:'合成 保存住所'}};
  const pending={...choice,slipId:777,expectedSlipVersion:3};
  const pendingContext={...completeContext,slipId:777,expectedSlipVersion:3,transactionProfileChoice:ownChoice,pendingTransactionProfileChoice:pending};
  const pendingSession=(overrides={})=>session({slipId:777,displayJson:JSON.stringify({transactionProfileContext:{...pendingContext,...overrides}})});
  const savedTab={...boundTab,savedSlipId:777,savedSlipVersion:3,customerName:'合成 保存名',transactionAddress:'合成 保存住所',transactionProfileChoice:ownChoice};
  it('pendingは明示採用前にown表示・保存を置き換えず、採用後だけ新revをPUTへ渡す',()=>{
    const read=pendingSession();
    expect(transactionProfileChoice(read)?.choiceRev).toBe('own-old');
    expect(transactionProfilePendingChoice(read)?.choiceRev).toBe('choice-1');
    expect(transactionProfileChoiceForTab(read,savedTab)?.choiceRev).toBe('own-old');
    expect(counterDocumentChoiceBlocksSave(read,savedTab)).toBe(false);
    const adopted={...savedTab,customerName:'合成 取引名',transactionAddress:'合成 登録住所',transactionProfileChoice:pending as TransactionProfileChoice};
    expect(transactionProfileChoiceForTab(read,adopted)?.choiceRev).toBe('choice-1');
    expect(counterDocumentChoiceBlocksSave(read,adopted)).toBe(false);
    expect(transactionProfileChoiceForTab(read,{...adopted,savedSlipVersion:4})).toBeNull();
  });
  it.each(['slipId','expectedSlipVersion','accountSelectionVersion','identityVersion','vehicleVersion','choiceRev'] as const)('pendingの%sが当前contextと違えば採用しない',field=>{
    const changed={...pending,[field]:field==='slipId'?999:field==='expectedSlipVersion'?2:'stale'};
    const read=pendingSession({pendingTransactionProfileChoice:changed});
    expect(transactionProfilePendingChoice(read)).toBeNull();
    expect(transactionProfileChoice(read)?.choiceRev).toBe('own-old');
  });
  it.each([{ready:false},{canReselect:false},{reason:'IDENTITY_SOURCE_CHANGED'},
    {choiceRev:'own-old',pendingTransactionProfileChoice:{...pending,choiceRev:'own-old'}},
    {pendingTransactionProfileChoice:{...pending,name:{source:'REGISTERED',value:'合成 他人名'}}},
    {pendingTransactionProfileChoice:undefined}])('禁止・旧rev・偽の來源・未提供pendingを回復に使わない %j',overrides=>{
    expect(transactionProfilePendingChoice(pendingSession(overrides))).toBeNull();
  });
  it('専用GETが不正なら正常ONEでも旧経路へ戻って正式保存しない',()=>{
    const read = session({identityResolution:JSON.stringify({outcome:'ONE',customerId:1}),displayJson:JSON.stringify({transactionProfileContext:{...completeContext,accountId:2}})});
    expect(counterDocumentChoiceBlocksSave(read,boundTab)).toBe(true);
  });
  it.each(['plateNo','pendingPlateRegion','pendingPlateClass','pendingPlateKana'] as const)('車牌の%sが未同期なら確定しない',field=>{
    const read = session({displayJson:JSON.stringify({transactionProfileContext:completeContext})});
    expect(counterDocumentChoiceBlocksSave(read,boundTab)).toBe(false);
    expect(counterDocumentChoiceBlocksSave(read,{...boundTab,[field]:'changed'})).toBe(true);
  });
  it('readyでない控え・選択revisionの食い違いは正式保存に使わない',()=>{
    const read = (context:unknown) => session({displayJson:JSON.stringify({transactionProfileContext:context})});
    expect(counterDocumentChoiceBlocksSave(read({...completeContext,ready:false,signed:false}),boundTab)).toBe(true);
    expect(transactionProfileChoice(read({...completeContext,choiceRev:'other'}))).toBeNull();
  });
  it('saved Aの旧表示快照と現在session BのCAS・來源は別に保持する',()=>{
    const original={...choice,choiceRev:'order-A',accountSelectionVersion:'saved-account',identityVersion:'saved-identity',vehicleVersion:'saved-vehicle',
      name:{source:'REGISTERED',value:'合成 A旧名'},address:{source:'REGISTERED',value:'合成 A旧住所'}};
    const read=session({displayJson:JSON.stringify({transactionProfileContext:{...completeContext,choiceRev:'session-B',slipId:777,expectedSlipVersion:3,transactionProfileChoice:original}})});
    expect(transactionProfileContext(read)?.expectedChoiceRev).toBe('session-B');
    expect(transactionProfileChoice(read)).toEqual(original);
  });
  it('登録対照はorderNameでなく登録名、confirmedは本人資料を使う', () => {
    const context = transactionProfileContext(session());
    expect(context?.sources).toEqual({registered:{name:'合成 登録名',address:'合成 登録住所'},confirmed:{name:'合成 本人名',address:'合成 本人住所'}});
    expect(transactionProfileChoice(session())).toEqual(choice);
  });
  it.each(['accountSelectionVersion','identityVersion','vehicleVersion'] as const)('%sが違う古い選択は採用しない', key => {
    const changed={...choice,[key]:'old'};
    expect(transactionProfileChoice(session({displayJson:JSON.stringify({currentTransactionVisitor:visitor,transactionProfileChoice:changed})}))).toBeNull();
  });
  it('登録／本人資料を名乗る任意の値は採用しない', () => {
    const changed={...choice,name:{source:'REGISTERED',value:'合成 他人名'}};
    expect(transactionProfileChoice(session({displayJson:JSON.stringify({currentTransactionVisitor:visitor,transactionProfileChoice:changed})}))).toBeNull();
  });
  it('別受付・別タブ・未定義バージョンを現在の選択にしない', () => {
    expect(transactionProfileContext(session({pcTabKey:'another-tab'}))).toBeNull();
    expect(transactionProfileContext(session({id:'another-receipt'}))).toBeNull();
    const { vehicleVersion: _unused, ...oldVisitor }=visitor;
    expect(transactionProfileContext(session({displayJson:JSON.stringify({currentTransactionVisitor:oldVisitor})}))).toBeNull();
  });
});

// 大王 2026-10-12 A（生産 101147）: 署名済みで選び直せない受付は「登録の氏名と住所で保存」。PC の保存門はその控えだけで通す
describe('登録の氏名と住所で保存（署名済み・選び直せない受付）', () => {
  const fallback = {choiceRev:'fb-1',accountSelectionVersion:'account-1',identityVersion:'',vehicleVersion:'vehicle-1',
    name:{source:'REGISTERED',value:'合成 登録名'},address:{source:'REGISTERED',value:'合成 登録住所'},
    chosenByOperatorId:1,chosenAt:'2026-10-12T18:20:00',generatedBy:'SOURCE_CHANGED_REGISTERED'};
  const blocked = {sessionId:'receipt-1',pcTabKey:'tab-1',accountId:1,accountSelectionVersion:'account-1',identityVersion:'',vehicleVersion:'vehicle-1',
    choiceRev:'fb-1',ready:false,signed:true,collected:true,canReselect:false,reason:'ORDER_CONTEXT_CHANGED',
    registered:{name:'合成 登録名',address:'合成 登録住所'},confirmed:{name:'合成 本人名',address:'合成 本人住所'},
    transactionProfileChoice:fallback};
  const read = session({identityResolution:JSON.stringify({outcome:'ONE',customerId:1}),displayJson:JSON.stringify({transactionProfileContext:blocked})});
  const tab = {id:'tab-1',customerId:1,plateNo:'0789',customerName:'合成 登録名',transactionAddress:'合成 登録住所',
    transactionProfileChoice:fallback} as unknown as SlipTabState;
  it('受付の控えに在る「登録で保存」を読む（選び直せない状態でも）', () => {
    expect(registeredFallbackChoice(read)?.choiceRev).toBe('fb-1');
    expect(registeredFallbackChoice(session())).toBeNull();
  });
  it('🔴 タブが同じ控え・同じ氏名住所なら保存門を通す（選び直せない状態でも署名が伝票へ行けるように）', () => {
    expect(counterDocumentChoiceBlocksSave(read,tab)).toBe(false);
    // 保存はこの受付を名乗る（署名を伝票へ結ぶ）
    expect(counterSessionIdForSave(read,tab,null)).toBe('receipt-1');
    // 101147 の形: 別の受付で先に保存した伝票（タブに保存済みの番号）でも、この受付を名乗る
    expect(counterSessionIdForSave(read,{...tab,savedSlipId:62425,savedSlipVersion:1},null)).toBe('receipt-1');
  });
  it('控えが違う・名前を変えた・別の客・別のタブは通さない', () => {
    expect(counterDocumentChoiceBlocksSave(read,{...tab,transactionProfileChoice:{...fallback,choiceRev:'other'}} as unknown as SlipTabState)).toBe(true);
    expect(counterDocumentChoiceBlocksSave(read,{...tab,customerName:'別の名前'})).toBe(true);
    expect(counterDocumentChoiceBlocksSave(read,{...tab,customerId:2})).toBe(true);
    expect(counterDocumentChoiceBlocksSave(read,{...tab,id:'tab-2'})).toBe(true);
  });
});

// 裁定 13（2026-10-02）: 同じ受付・顧客・今回車両で PC が手で直した氏名は、後から届いた選択の氏名で上書きしない
describe('受付の選択をタブへ写す（PC の手直し氏名が優先）', () => {
  const tab = (overrides: Partial<SlipTabState> = {}) => ({id:'tab-1',customerId:1,plateNo:'0789',counterResetAt:0,
    customerName:'合成 手直し名',savedSlipId:undefined,transactionProfileChoice:undefined,...overrides} as SlipTabState);
  const correction = {sessionId:'receipt-1',customerId:1,plateNo:'0789',resetAt:0};
  const c = choice as TransactionProfileChoice;
  it('手直しが無ければ氏名・住所・控えを写す', () => {
    expect(profileChoiceTabPatch(session(), tab(), c)).toEqual({customerName:'合成 取引名',transactionAddress:'合成 登録住所',transactionProfileChoice:c});
  });
  it('この受付で PC が氏名を直していたら氏名は写さない（住所と控えは写す）', () => {
    expect(profileChoiceTabPatch(session(), tab({counterNameCorrection:correction}), c))
      .toEqual({transactionAddress:'合成 登録住所',transactionProfileChoice:c});
  });
  it.each([
    ['別の受付', {...correction,sessionId:'receipt-0'}],
    ['別の顧客', {...correction,customerId:2}],
    ['別の車号', {...correction,plateNo:'1111'}],
    ['クリア後', {...correction,resetAt:5}],
  ])('%sの手直しは効かない（従来どおり写す）', (_label, other) => {
    expect(profileChoiceTabPatch(session(), tab({counterNameCorrection:other}), c)?.customerName).toBe('合成 取引名');
  });
  it('「✎ 修正」で直した住所は残す（#1177 P1）。氏名の手直しと重なっても両方残す', () => {
    const addr = {transactionAddress:'合成 修正住所',counterAddressCorrection:correction};
    expect(profileChoiceTabPatch(session(), tab(addr), c))
      .toEqual({customerName:'合成 取引名',transactionAddress:'合成 修正住所',transactionProfileChoice:c});
    expect(profileChoiceTabPatch(session(), tab({...addr,counterNameCorrection:correction}), c))
      .toEqual({transactionAddress:'合成 修正住所',transactionProfileChoice:c});
    // 別の受付の印なら届いた住所を写す
    expect(profileChoiceTabPatch(session(), tab({...addr,counterAddressCorrection:{...correction,sessionId:'receipt-0'}}), c)?.transactionAddress).toBe('合成 登録住所');
  });
  it('保存済み・同じ控えなら何もしない', () => {
    expect(profileChoiceTabPatch(session(), tab({savedSlipId:9}), c)).toBeNull();
    expect(profileChoiceTabPatch(session(), tab({transactionProfileChoice:c}), c)).toBeNull();
  });
});
