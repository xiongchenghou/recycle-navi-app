import { describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { buildTabResetPatch } from '../utils/slipTabState';
import type { Slip } from '../types';
import type { TransactionProfileChoice } from '../utils/counterTransactionProfile';

const choice: TransactionProfileChoice = {choiceRev:'saved-choice',accountSelectionVersion:'account-1',identityVersion:'identity-1',vehicleVersion:'vehicle-1',
  name:{source:'CUSTOM',value:'合成 取引名'},address:{source:'CUSTOM',value:'合成 取引住所'},chosenByOperatorId:1,chosenAt:'2026-10-03T12:00:00'};
const slip: Slip = {id:9201,slipNo:9201,version:2,transactionDate:'2026-10-03',customerId:3,customerName:'合成 取引名',
  transactionAddress:'合成 取引住所',transactionProfileChoice:choice,plateNo:'0789',region:'',plateRegion:'合成地域',plateClass:'400',plateKana:'あ',
  operatorName:'合成担当',remarks:'',totalNetWeight:0,totalAmount:0,taxAmount:0,status:'SAVED',slipType:'PURCHASE',paymentMethod:'CASH',items:[],printedAt:null,ledgerConfirmedAt:null};
// Losing the saved snapshot or retaining it after reset attaches another visit's display sources.
describe('取引名址は注文の固定スナップショット', () => {
  it('保存済み注文を開くと主档ではなく注文の名址と選択を復元する', () => {
    useSlipTabStore.setState({tabs:[],activeTabId:''});
    useSlipTabStore.getState().addTabFromSlip(slip);
    const tab = useSlipTabStore.getState().getTab(useSlipTabStore.getState().activeTabId);
    expect(tab?.transactionAddress).toBe('合成 取引住所');
    expect(tab?.transactionProfileChoice?.choiceRev).toBe('saved-choice');
  });
  it('リセットで前の車の取引住所と選択を次客に残さない', () => {
    const reset = {...{transactionAddress:'合成 取引住所',transactionProfileChoice:choice},...buildTabResetPatch()};
    expect(reset.transactionAddress).toBeUndefined();
    expect(reset.transactionProfileChoice).toBeUndefined();
  });
  it('保存待ち中に住所を編集したら古い保存応答でdirtyを消さない', () => {
    useSlipTabStore.setState({tabs:[],activeTabId:''});
    useSlipTabStore.getState().addTabFromSlip(slip);
    const id = useSlipTabStore.getState().activeTabId;
    const submitted = {...useSlipTabStore.getState().getTab(id)!};
    useSlipTabStore.getState().updateTabFields(id,{transactionAddress:'合成 新入力住所'});
    useSlipTabStore.getState().markTabSaved(id,9201,9201,{submittedHeader:submitted,version:3});
    expect(useSlipTabStore.getState().getTab(id)?.transactionAddress).toBe('合成 新入力住所');
    expect(useSlipTabStore.getState().getTab(id)?.isDirty).toBe(true);
  });
  it.each(['field','fields'] as const)('顧客を%sで明示切替したら前客の取引選択を持ち込まない', method => {
    useSlipTabStore.setState({tabs:[],activeTabId:''});useSlipTabStore.getState().addTabFromSlip(slip);
    const id = useSlipTabStore.getState().activeTabId;
    if (method === 'field') useSlipTabStore.getState().updateTabField(id,'customerId',4);
    else useSlipTabStore.getState().updateTabFields(id,{customerId:4,customerName:'合成 別口座'});
    expect(useSlipTabStore.getState().getTab(id)?.transactionAddress).toBeUndefined();
    expect(useSlipTabStore.getState().getTab(id)?.transactionProfileChoice).toBeUndefined();
  });
});
