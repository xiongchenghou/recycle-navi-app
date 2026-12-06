import client from './client';
import { counterAgentClient } from './counterAgent';
import type { SlotResult, SlotTier } from '../utils/counterSlot';

/**
 * 明細待ちスロットの配線（大王 2026-11-02「全面推进」・後端 #1235 CounterSlotService）。
 *
 * <p>平板は設備資格（{@code X-Counter-Key}）で「出すか」と「抽く」を聞く。PC は JWT で
 * 録っている途中の合計を送り、今日まだ渡していない当たりを読み、「渡した」を押す。</p>
 *
 * <p>🔴 結果はサーバだけが決める。ここは運ぶだけ（金額・税・伝票には触れない）。</p>
 */

/** 平板が明細待ち頁を開いた時の答え。{@code show}＝機械を出す・{@code drawn}＝この受付はもう抽いた */
export interface SlotStatus {
  show: boolean;
  drawn: boolean;
  /** 今年の来店記録。档案の無い客・法人・読めなかったときは無い（機械だけ出す）。形は slotVisitRecordView で確かめる */
  visitRecord?: unknown;
}

/** 抽選の答え。設定が閉なら tier=OFF・result 無し */
export interface SlotDraw {
  drawId?: number | null;
  tier: SlotTier;
  result?: SlotResult | null;
}

/** 平板: スロットを出すか（抽かない） */
export async function fetchSlotStatus(sessionId: string): Promise<SlotStatus> {
  return (await counterAgentClient.post<SlotStatus>('/counter-agent/perk-lottery/status', { sessionId }, { timeout: 8_000 })).data;
}

/** 平板: 抽く（同じ受付の 2 回目からは前の結果） */
export async function drawSlot(sessionId: string): Promise<SlotDraw> {
  return (await counterAgentClient.post<SlotDraw>('/counter-agent/perk-lottery/draw', { sessionId }, { timeout: 8_000 })).data;
}

/** PC: 録っている途中の合計（税込）。抽いた後は accepted=false */
export async function putSlotDraftTotal(sessionId: string, pcTabKey: string, totalYen: number): Promise<boolean> {
  const { data } = await client.put<{ accepted: boolean }>(`/counter/sessions/${sessionId}/draft-total`, { pcTabKey, totalYen });
  return data?.accepted !== false;
}

/** PC 右上の札の 1 行（今日の当たりで、まだ渡していないもの） */
export interface SlotPendingCue {
  drawId: number;
  sessionId: string;
  pcTabKey?: string | null;
  plateNo?: string | null;
  customerName?: string | null;
  tier: SlotTier;
  result: SlotResult;
  testMode: boolean;
  drawnAt?: string;
}

export async function fetchSlotPending(): Promise<SlotPendingCue[]> {
  return (await client.get<SlotPendingCue[]>('/counter/perk-lottery/pending')).data ?? [];
}

export async function markSlotHanded(drawId: number): Promise<void> {
  await client.post(`/counter/perk-lottery/${drawId}/handed`);
}
