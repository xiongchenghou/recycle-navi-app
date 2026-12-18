import client from './client';

/**
 * 開単頁の「看车牌」（大王 2026-11-25「增加一个手动触发按钮」・草稿 8mPJ6PHR4LGMuya7x5AJ21「照草稿写」）。
 * 押すと大秤の 2 台（主＝車頭・補助＝車尾）だけを続けて写して読む。判断は後端 {@code YardPlateLookRules}。
 * READING＝読んでいる／FULL＝四要素／PART＝一部／SPLIT＝補助は別の車（主の番号が答え）／UNSURE＝決められない／
 * NONE＝写っていない／FORKLIFT＝秤の上は自社のフォークリフト（ナンバーが無い・大王 2026-12-18）／OFFLINE＝カメラにつながらない／LIMIT＝本日の上限／STOPPED＝人が止めた。
 */
export type PlateLookState =
  | 'READING' | 'FULL' | 'PART' | 'SPLIT' | 'UNSURE' | 'NONE' | 'FORKLIFT' | 'OFFLINE' | 'LIMIT' | 'STOPPED';

export interface PlateLookCamera {
  channel: number;
  primary: boolean;
  /** 写しの版。0＝まだ無い。変わったら取り直す */
  image: number;
  /** この 1 台が読んだ番号 */
  plateNo?: string | null;
}

export interface PlateLook {
  id: string;
  state: PlateLookState;
  takenAt?: string | null;
  plateNo?: string | null;
  region?: string | null;
  classNo?: string | null;
  kana?: string | null;
  /** SPLIT のときの補助の番号 */
  other?: string | null;
  /** 1 枚しか読めていない（人が図を見て確かめる） */
  single?: boolean;
  /** 欠けた詳細を過去の伝票から補った */
  fromHistory?: boolean;
  /** 過去の伝票の詳細と違う */
  differs?: boolean;
  /** 主が先頭 */
  cameras: PlateLookCamera[];
}

export const plateLookApi = {
  available: async (): Promise<boolean> => (await client.get('/yard/plate-look')).data?.enabled === true,
  /** fresh＝「再看一次」: 大秤に載った時の先読みを使わず撮り直す */
  start: async (excludeSlipId?: number | null, fresh = false): Promise<PlateLook> =>
    (await client.post('/yard/plate-look', { excludeSlipId: excludeSlipId ?? null, fresh })).data,
  get: async (id: string): Promise<PlateLook> => (await client.get(`/yard/plate-look/${id}`)).data,
  stop: async (id: string): Promise<PlateLook> => (await client.post(`/yard/plate-look/${id}/stop`)).data,
  /** 写し（JWT が要るので <img src> に直接は置けない） */
  image: async (id: string, channel: number, signal?: AbortSignal): Promise<Blob> =>
    (await client.get(`/yard/plate-look/${id}/image/${channel}`, { responseType: 'blob', signal })).data,
};
