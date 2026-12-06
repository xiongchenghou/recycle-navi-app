import { slipApi } from '../api/slips';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipTabState } from '../types';

/**
 * PC 開単頁の「外場新建」橙標（大王 11-08 卡答「外场新建车牌详情，内场不用确认，只看到橙色『外場新建』，不替换操作员改过的车牌（176）」・
 * D 稿 QRctRcYnHhHUFFPMizee1Q・大王 11-12「照这版做」）。
 * 🔴 知らせるだけ: 確認させない・保存も印刷も止めない・紙に刷らない。
 * 「外場新建」＝外場から来た来場（PC が外場へ回したものでない）で、その車番の下にこの車牌（地名・分類番号・かな）が
 * 顧客档案にも過去の伝票にも無い（後端 /field/plate-known・外場の車番候補と同じ範囲）。
 */
type KnownApi = Pick<typeof slipApi, 'fieldPlateKnown'>;
type PlateParts = { number: string; region: string; class: string; kana: string };

function partsOf(tab: SlipTabState): PlateParts {
  return {
    number: (tab.plateNo ?? '').trim(),
    region: (tab.pendingPlateRegion ?? '').trim(),
    class: (tab.pendingPlateClass ?? '').trim(),
    kana: (tab.pendingPlateKana ?? '').trim(),
  };
}

const samePlate = (a: PlateParts, b: PlateParts) => a.number === b.number && a.region === b.region && a.class === b.class && a.kana === b.kana;

/** 外場から来た（PC が回したのでも、外場で消されたのでもない）タブか */
function fromField(tab: SlipTabState): boolean {
  const f = tab.fieldWork;
  return !!f && f.origin !== 'PC' && f.discardedAt === undefined;
}

/**
 * 橙標を出すか。manualPlate＝操作員が手で車番を変えた（見出し行は手改の橙字に替わるので出さない）。
 * 出さない: 外場の来場でない・読んでいない／読めなかった・系統に在った・今の車牌が読んだ車牌と違う（直した・✕ で消した）・顧客台帳から入った車牌
 */
export function fieldNewPlateShown(tab: SlipTabState | undefined, manualPlate: boolean): boolean {
  if (!tab || manualPlate || !fromField(tab)) return false;
  const seen = tab.fieldWork?.newPlate;
  if (!seen?.isNew) return false;
  if (tab.vehicleFromMaster?.region || tab.vehicleFromMaster?.class || tab.vehicleFromMaster?.kana) return false;
  const now = partsOf(tab);
  if (!now.region && !now.class && !now.kana) return false;
  return samePlate(now, seen);
}

/** 読みに行くか: 外場の来場で、車番と車牌のどれかが入っていて、この車牌をまだ読んでいない */
export function shouldCheckFieldNewPlate(tab: SlipTabState | undefined): boolean {
  if (!tab || !fromField(tab)) return false;
  const now = partsOf(tab);
  if (!now.number || Number(now.number) === 0) return false;
  if (!now.region && !now.class && !now.kana) return false;
  const seen = tab.fieldWork?.newPlate;
  return !seen || !samePlate(now, seen);
}

const inflight = new Set<string>();

/**
 * このタブの今の車牌が系統に在るかを 1 回読み、札に持つ。読めなかったら何も持たない（橙標が出ないだけ・営業は止めない）。
 * 読む間に車牌が変わっていたら捨てる（次の変化でもう一度読む）
 */
export async function checkFieldNewPlate(tabId: string, api: KnownApi = slipApi): Promise<void> {
  const tab = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
  if (!tab || !shouldCheckFieldNewPlate(tab)) return;
  const plate = partsOf(tab);
  const key = `${tabId}:${plate.number}|${plate.region}|${plate.class}|${plate.kana}`;
  if (inflight.has(key)) return;
  inflight.add(key);
  try {
    const known = (await api.fieldPlateKnown(plate)).data?.known;
    if (typeof known !== 'boolean') return;
    const now = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
    if (!now?.fieldWork || !samePlate(partsOf(now), plate)) return;
    useSlipTabStore.getState().patchFieldWork(tabId, { newPlate: { ...plate, isNew: !known } });
  } catch {
    // 読めなくても黙る（知らせであって門ではない）
  } finally {
    inflight.delete(key);
  }
}
