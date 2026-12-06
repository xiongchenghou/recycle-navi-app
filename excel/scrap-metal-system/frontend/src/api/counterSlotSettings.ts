import client from './client';

/**
 * 明細待ちスロットの設定（大王 2026-11-01「对多少钱中奖率可调」・D 草稿 v1 MiowF8St1Up4MLyw9juCcp）。管理者だけ。
 * 段は「fromYen 円から次の段の手前まで」。先頭は必ず 0 円・普通は 0 円の段だけ・20 段まで（後端 CounterSlotService.checkedBands が正）。
 */
export interface SlotBand {
  fromYen: number;
  normalRatePct: number;
  colaRatePct: number;
}

export interface SlotSettings {
  enabled: boolean;
  /** この画面では触らない。保存のときは読んだ値をそのまま送り返す */
  kgPerTruck: number;
  bands: SlotBand[];
}

export async function fetchSlotSettings(): Promise<SlotSettings> {
  return (await client.get<SlotSettings>('/company-settings/counter-perk-lottery')).data;
}

/** bands を送ると丸ごと置き換わる */
export async function saveSlotSettings(body: SlotSettings): Promise<SlotSettings> {
  return (await client.put<SlotSettings>('/company-settings/counter-perk-lottery', body)).data;
}
