import type { SlipTabState } from '../types';
import type { RequestCounterSessionBody } from '../api/counter';
import { COUNTER_CONSENT_VERSION } from '../api/counter';
import { quickVerificationItems } from './counterQuickDispatch';
import { historyCarDisplayMark } from './currentVisitVehicle';
import { tabVoiceOnceMuted } from './counterVoiceFamiliarPc';

/** 車号だけでは同じ客・同じ注文と判断しない。応答待ち中の編集も含めて隔離する。 */
export function counterOrderContext(tab: SlipTabState): string {
  return JSON.stringify([tab.id, tab.createdAt, tab.counterResetAt, tab.savedSlipId, tab.savedSlipVersion,
    tab.customerId, tab.customerName, tab.plateNo, tab.slipType, tab.pendingPlateRegion,
    tab.pendingPlateClass, tab.pendingPlateKana, tab.items, tab.remarks, tab.totalAmount]);
}
export function canRestartForOrder(tab: SlipTabState | undefined): tab is SlipTabState {
  return !!tab && tab.slipType !== 'SALE' && !['PRINTED', 'LEDGER_CONFIRMED', 'VOID'].includes(tab.slipStatus);
}
/**
 * 保存済みの署名・申告・証件を新しい受付へ写さない。本人資料は再OCRで得る。
 * 🔴 買取は新規受付と同じく今の明細（verificationItems）を添える（2026-10-11）—— 添えないと server は
 * 本人資料の求め方（identityCheck）を決められず厳しい側へ倒れ、銅なし 1 万円未満の便が読み直しだけで電話・住所必須になる。
 */
export function counterRestartBody(tab: SlipTabState, deviceId: string, companyName?: string): RequestCounterSessionBody {
  return { deviceId, pcTabKey: tab.id, plateNo: tab.plateNo || null, customerId: tab.customerId ?? null,
    slipId: tab.savedSlipId ?? null, consentVersion: COUNTER_CONSENT_VERSION,
    verificationItems: tab.slipType === 'SALE' ? undefined : quickVerificationItems(tab.items ?? []),
    displayJson: JSON.stringify({ name: tab.customerName || undefined, plateNo: tab.plateNo || undefined,
      plateRegion: tab.pendingPlateRegion || undefined, plateClass: tab.pendingPlateClass || undefined,
      plateKana: tab.pendingPlateKana || undefined, historyCar: historyCarDisplayMark(tab), returning: !!tab.customerId,
      partyKind: companyName ? 'CORPORATE' : undefined, company: companyName ? { name: companyName } : undefined,
      /* 認めない人の「今回だけ黙る」は読み直しの受付へも持ち越す（同じ客・同じ reset の間だけ・大王 2026-11-08） */
      voiceOnceMuted: tabVoiceOnceMuted(tab) || undefined }) };
}
export const COUNTER_RESTARTED_EVENT = 'counter-restarted';
export interface CounterRestartedEvent { tabId: string; sessionId: string; deviceId: string; oldSessionId: string; who: string; managementOnly: boolean }
export function announceCounterRestart(detail: CounterRestartedEvent) {
  window.dispatchEvent(new CustomEvent(COUNTER_RESTARTED_EVENT, { detail }));
}
