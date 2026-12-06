import client from './client';

/**
 * 熟練モード（大王 2026-10-28 草稿 v10）の PC 側の口。開単の喇叭（1 人）と、会社設定の熟客一覧（一括は管理者だけ）。
 * 判定はサーバ（CounterVoiceFamiliarService）—— 画面は見せて押された向きを返すだけ。
 */
export type VoiceFamiliarMode = 'AUTO' | 'ALWAYS_MUTE' | 'ALWAYS_PLAY';
export type VoicePersonKind = 'CUSTOMER' | 'CONTACT';

export interface VoicePerson {
  /** 証明書で特定できる人か（false なら喇叭は押せない） */
  recognized: boolean;
  muted: boolean;
  mode: VoiceFamiliarMode;
  source?: string | null;
  visits?: number | null;
  lastStuck?: boolean | null;
  personKind?: VoicePersonKind | null;
  personId?: number | null;
}

export interface VoicePeopleItem {
  personKind: VoicePersonKind;
  personId: number;
  name: string;
  companyName?: string | null;
  visits: number;
  lastVisitAt?: string | null;
  lastStuck?: boolean | null;
  mode: VoiceFamiliarMode;
  muted: boolean;
  source?: string | null;
  updatedAt?: string | null;
  updatedBy?: string | null;
  /** 期間内の受付で使った車号（一覧に出す・検索に使う） */
  plates?: string[] | null;
}

export interface VoiceFamiliarSettings {
  enabled: boolean;
  windowDays: number;
  minVisits: number;
  /** 最後の来店からこの日数あいたら通常へ戻す（既定 90） */
  idleDays?: number | null;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export async function fetchVoicePerson(customerId: number, contactId?: number | null): Promise<VoicePerson> {
  return (await client.get<VoicePerson>('/counter/voice-familiar/person', {
    params: contactId != null ? { customerId, contactId } : { customerId },
  })).data;
}

export async function setVoicePerson(customerId: number, contactId: number | null | undefined, muted: boolean): Promise<VoicePerson> {
  return (await client.put<VoicePerson>('/counter/voice-familiar/person', { customerId, contactId: contactId ?? null, muted })).data;
}

/** 渡した後の受付で、証明書で認めない人を今回だけ黙らせる／戻す（大王 2026-11-08）。人には残らない */
export async function setVoiceSessionOnce(sessionId: string, muted: boolean): Promise<void> {
  await client.put('/counter/voice-familiar/session', { sessionId, muted });
}

/** 一覧は全件を読む（サーバの 1 頁は最大 200）—— 札の件数と絞り込みを画面で数えるため */
export async function fetchAllVoicePeople(): Promise<VoicePeopleItem[]> {
  const size = 200;
  const out: VoicePeopleItem[] = [];
  for (let page = 0; page < 50; page += 1) {
    const { total, items } = (await client.get<{ total: number; items: VoicePeopleItem[] }>('/counter/voice-familiar/people',
      { params: { mode: 'ALL', page, size } })).data;
    out.push(...items);
    if (items.length < size || out.length >= total) break;
  }
  return out;
}

export async function bulkVoicePeople(people: { personKind: VoicePersonKind; personId: number }[], mode: VoiceFamiliarMode): Promise<number> {
  return (await client.put<{ changed: number }>('/counter/voice-familiar/people/bulk', { people, mode })).data.changed ?? 0;
}

export async function fetchVoiceFamiliarSettings(): Promise<VoiceFamiliarSettings> {
  return (await client.get<VoiceFamiliarSettings>('/counter/voice-familiar/settings')).data;
}

export async function updateVoiceFamiliarSettings(s: { enabled: boolean; windowDays: number; minVisits: number; idleDays: number }):Promise<VoiceFamiliarSettings> {
  return (await client.put<VoiceFamiliarSettings>('/counter/voice-familiar/settings', s)).data;
}
