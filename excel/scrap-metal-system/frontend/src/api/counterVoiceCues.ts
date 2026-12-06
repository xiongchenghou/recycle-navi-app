import client from './client';
import { counterAgentClient } from './counterAgent';
import type { VoiceOption, VoiceSetField, VoiceSetState } from '../utils/counterVoiceSet';

/** 会社設定 →「OCR・受付」→ OCR の音声案内（大王 2026-10-19）。見るのは操作員も・変えるのは管理者だけ */
export interface VoiceCueState {
  disabled: string[];
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export async function fetchVoiceCueState(): Promise<VoiceCueState> {
  return (await client.get<VoiceCueState>('/counter/voice-cues')).data;
}

/** 句の名前 → オンか（1 句でもグループでもすべてでも同じ口） */
export async function updateVoiceCues(cues: Record<string, boolean>): Promise<VoiceCueState> {
  return (await client.put<VoiceCueState>('/counter/voice-cues', { cues })).data;
}

/** 会社設定 →「OCR・受付」→ 声の人（3 つ）。見るのは操作員も・変えるのは管理者だけ */
export async function fetchVoiceSet(): Promise<VoiceSetState> {
  return (await client.get<VoiceSetState>('/counter/voice-set')).data;
}

export async function fetchVoiceSetOptions(): Promise<VoiceOption[]> {
  return (await client.get<VoiceOption[]>('/counter/voice-set/options')).data;
}

/** 変えた欄だけ送る（声と言葉が合わなければ 400） */
export async function updateVoiceSet(changes: Partial<Record<VoiceSetField, string>>): Promise<VoiceSetState> {
  return (await client.put<VoiceSetState>('/counter/voice-set', changes)).data;
}

/** 受付端末が「どの句を黙るか」「声の人」「待機画面の署名」を聞く（設備資格）。旧い後端は disabled だけ */
export interface AgentVoiceCues {
  disabled: string[];
  guideVoice?: string;
  slotVoice?: string;
  slotVoiceEn?: string;
  credits?: string[];
}

export async function fetchAgentVoiceCues(): Promise<AgentVoiceCues> {
  return (await counterAgentClient.get<AgentVoiceCues>('/counter-agent/voice-cues', { timeout: 10_000 })).data;
}

/** 熟練モード: この受付の人がその頁の案内を聞いた（人はサーバが受付から取る・V186） */
export async function reportVoicePageSeen(sessionId: string, page: string, guideVersion: number): Promise<void> {
  await counterAgentClient.post('/counter-agent/voice-familiar/page-seen', { sessionId, page, guideVersion }, { timeout: 10_000 });
}

/** 客が右上の札で声を切る／戻す（大王 2026-11-24）。remembered＝その人に記録した（次の来店も同じ） */
export async function toggleCustomerVoice(sessionId: string, muted: boolean): Promise<{ muted: boolean; remembered: boolean }> {
  return (await counterAgentClient.post<{ muted: boolean; remembered: boolean }>(
    '/counter-agent/voice-familiar/customer', { sessionId, muted }, { timeout: 10_000 })).data;
}
