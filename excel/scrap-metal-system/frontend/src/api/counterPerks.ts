import client from './client';
import { counterAgentClient } from './counterAgent';

/**
 * 5 万以上の特典（大王 2026-10-25）。
 * 管理画面「特典」は職員の JWT（開閉は全員・ほかは ADMIN）、受付 iPad の盆と写し戻しは設備資格（X-Counter-Key）。
 */
/** 開場の動画。K＝看板娘（V225・盆が全部飲み物のときだけ。品が混じれば B の片） */
export type PerkOpenVideo = 'A' | 'B' | 'C' | 'K';

export interface PerkCategory {
  id: number;
  nameJa: string;
  nameEn?: string | null;
  drink: boolean;
  sortOrder: number;
  perkCount: number;
}

export interface CounterPerk {
  id: number;
  categoryId: number;
  nameJa: string;
  nameEn?: string | null;
  enabled: boolean;
  sortOrder: number;
  hasPhoto: boolean;
  photoVersion?: string | null;
  nameVoiceStatus?: string | null;
}

/** 特典の表示（V238・大王 2026-12-09 ⑬）: NEW＝新版／CLASSIC＝旧版／OFF＝出さない。古い後端は返さない → CLASSIC */
export type PerkDisplayMode = 'NEW' | 'CLASSIC' | 'OFF';

export interface PerkAdminState {
  perks: CounterPerk[];
  categories: PerkCategory[];
  openVideo: PerkOpenVideo;
  trayMax: number;
  /** 特典を出す金額の下限（円・V185） */
  specialMinYen: number;
  /** 盆を出しておく秒数（V226）と下拉に並べる秒数。古い後端は返さない → 10 秒・既定の並び */
  pickTimeoutSec?: number;
  pickTimeoutChoices?: number[];
  displayMode?: PerkDisplayMode;
}

export interface PerkInput {
  categoryId?: number | null;
  nameJa?: string | null;
  nameEn?: string | null;
  enabled?: boolean | null;
  /** data URL の頭を外した base64。null／未指定なら写真は変えない */
  photoBase64?: string | null;
  photoContentType?: string | null;
}

export interface PhotoAssist {
  status: 'OK' | 'NO_KEY' | 'FAILED';
  enhanced?: string | null;
  suggestedName?: string | null;
}

export const perkAdminApi = {
  state: async () => (await client.get<PerkAdminState>('/counter-perks')).data,
  create: async (input: PerkInput) => (await client.post<CounterPerk>('/counter-perks', input)).data,
  update: async (id: number, input: PerkInput) => (await client.put<CounterPerk>(`/counter-perks/${id}`, input)).data,
  remove: async (id: number) => { await client.delete(`/counter-perks/${id}`); },
  setEnabled: async (id: number, enabled: boolean) =>
    (await client.put<CounterPerk>(`/counter-perks/${id}/enabled`, { enabled })).data,
  reorder: async (ids: number[]) => (await client.put<CounterPerk[]>('/counter-perks/order', { ids })).data,
  createCategory: async (input: { nameJa: string; nameEn?: string | null; drink: boolean }) =>
    (await client.post<PerkCategory>('/counter-perks/categories', input)).data,
  updateCategory: async (id: number, input: { nameJa: string; nameEn?: string | null; drink: boolean }) =>
    (await client.put<PerkCategory>(`/counter-perks/categories/${id}`, input)).data,
  removeCategory: async (id: number) => { await client.delete(`/counter-perks/categories/${id}`); },
  setVideo: async (video: PerkOpenVideo) => (await client.put<{ video: PerkOpenVideo }>('/counter-perks/video', { video })).data,
  setSpecialMin: async (yen: number) => (await client.put<{ yen: number }>('/counter-perks/special-min', { yen })).data,
  setPickTimeout: async (sec: number) => (await client.put<{ sec: number }>('/counter-perks/pick-timeout', { sec })).data,
  setDisplayMode: async (mode: PerkDisplayMode) =>
    (await client.put<{ mode: PerkDisplayMode }>('/counter-perks/display-mode', { mode })).data,
  /** 写真（認証つきで取って object URL にする —— img の src に JWT を付けられない） */
  photo: async (id: number) => (await client.get<Blob>(`/counter-perks/${id}/photo`, { responseType: 'blob' })).data,
  photoAssist: async (photoBase64: string, photoContentType: string) =>
    (await client.post<PhotoAssist>('/counter-perks/photo-assist', { photoBase64, photoContentType }, { timeout: 150_000 })).data,
  /** PC が客の選んだ品の名前を言う声。出来ていなければ null（PC は汎用の一言へ） */
  nameVoice: async (id: number): Promise<Blob | null> => {
    try {
      return (await client.get<Blob>(`/counter-perks/${id}/name-voice`, { responseType: 'blob' })).data;
    } catch {
      return null;
    }
  },
};

/** 受付 iPad の盆の 1 件（写真は data URL で同梱） */
export interface PerkTrayItem {
  id: number;
  nameJa: string;
  nameEn?: string | null;
  drink: boolean;
  photo?: string | null;
}

export interface PerkTray {
  items: PerkTrayItem[];
  allDrink: boolean;
  openVideo: PerkOpenVideo;
  /** 特典を出す金額の下限（円・V185）。古い後端は返さない → 前端は 10 万円で判断 */
  specialMinYen?: number;
  /** 盆を出しておく秒数（V226）。古い後端は返さない → 前端は 10 秒 */
  pickTimeoutSec?: number;
  /** 特典の表示（V238）。古い後端は返さない → 旧版 */
  displayMode?: PerkDisplayMode;
}

export async function fetchPerkTray(): Promise<PerkTray> {
  return (await counterAgentClient.get<PerkTray>('/counter-agent/perks', { timeout: 15_000 })).data;
}

/** 客の選びを自分の受付へ写す。choice＝品の id／OMAKASE／DECLINED／null（時間切れ） */
export async function sendPerkChoice(sessionId: string, choice: number | 'OMAKASE' | 'DECLINED' | 'UNCHOSEN' | null): Promise<void> {
  await counterAgentClient.post('/counter-agent/perk-choice',
    { sessionId, choice: choice == null ? null : String(choice) }, { timeout: 10_000 });
}
