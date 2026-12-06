import { slipApi } from '../api/slips';
import { fieldSharedWorkApi } from '../api/fieldSharedWork';
import type { TranslateParams, TranslationKey } from '../i18n';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SamePlateSlip, SlipTabState } from '../types';
import { counterTabNeedsRelease, releaseCounterTabsForClose } from './counterTabClose';
import { fieldDeviceKeyFor } from './fieldForceEnd';
import { fieldLaunchErrorCode } from './fieldLaunch';
import { getVisualState, isLockedVisualState } from './slipTabState';

/**
 * 外場タブの黄帯「この車番は今日 HH:MM に No.xxxxx を印刷済みです」（D 草稿 2uR4VHGvUvLBU6CFikhTyU・大王 2026-10-20 問答卡）。
 * 🔴 提醒，不拦: 印刷・保存は何も止めない。読むのは外場の来場が届いたとき 1 回（タブの車番が変わったときだけ読み直す・輪詢しない）。
 * 数えるのは後端が決める（今日・印刷済み・作廃でない・テストでない・Excel 由来でない）。内場の手書きタブには出さない（Q4）。
 */
type Translate = (key: TranslationKey, params?: TranslateParams) => string;
type PrintedTodayApi = Pick<typeof slipApi, 'printedToday'>;
type CloseApi = Pick<typeof fieldSharedWorkApi, 'closeSameLoad'>;

/** 帯に並べる枚数（それより多ければ「ほか N 件」） */
export const SAME_PLATE_SHOWN = 2;

export interface SamePlateBand {
  /** 一番新しい 1 枚（「開く」「同じ荷 → 閉じる」の相手） */
  latest: SamePlateSlip;
  /** 帯に並べる分（新しい順・最大 SAME_PLATE_SHOWN 枚） */
  shown: SamePlateSlip[];
  count: number;
  more: number;
}

/** 帯を出すか・何を出すか。出さないときは null */
export function samePlateBandOf(tab: SlipTabState | undefined): SamePlateBand | null {
  const field = tab?.fieldWork;
  if (!tab || !field?.samePlate) return null;
  if (field.discardedAt !== undefined || field.printedAt) return null;
  if (isLockedVisualState(getVisualState(tab))) return null;          // 印刷したら消える
  if (field.samePlate.plateNo !== (tab.plateNo ?? '').trim()) return null;   // 車番が変わった（読み直すまで出さない）
  const slips = field.samePlate.slips.filter((s) => s.slipId !== tab.savedSlipId);
  if (slips.length === 0) return null;
  return { latest: slips[0], shown: slips.slice(0, SAME_PLATE_SHOWN), count: slips.length, more: Math.max(0, slips.length - SAME_PLATE_SHOWN) };
}

/** 「銅線 120.5kg・¥12,000」の部分（品名が無ければ重さと金額だけ・品目が 2 つ以上なら「ほか」） */
export function samePlateSlipDetail(slip: SamePlateSlip, t: Translate): string {
  const parts: string[] = [];
  const name = slip.productName?.trim();
  if (name) parts.push(slip.itemCount > 1 ? t('samePlate.nameMore', { name }) : name);
  const weight = slip.netWeight !== null && slip.netWeight !== undefined ? `${Number(slip.netWeight).toLocaleString('ja-JP', { maximumFractionDigits: 1 })}kg` : '';
  const head = [parts.join(''), weight].filter(Boolean).join(' ');
  const amount = slip.totalAmount !== null && slip.totalAmount !== undefined ? `¥${Number(slip.totalAmount).toLocaleString('ja-JP')}` : '';
  return [head, amount].filter(Boolean).join('・');
}

/** 届いた札の 1 行（「⚠ 今日すでに No.x あり（HH:MM・品名 kg・¥）」／2 枚以上は件数）。出さないときは null */
export function samePlateToastLine(tab: SlipTabState | undefined, t: Translate): string | null {
  const band = samePlateBandOf(tab);
  if (!band) return null;
  if (band.count > 1) return t('samePlate.toastMany', { n: band.count, no: band.latest.slipNo });
  const detail = samePlateSlipDetail(band.latest, t);
  return t('samePlate.toastOne', { no: band.latest.slipNo, info: [band.latest.printedTime, detail].filter(Boolean).join('・') });
}

const inflight = new Set<string>();

/**
 * この外場タブの車番で、今日の印刷済み伝票を 1 回読んで札に持つ。読めなかったら何もしない（帯が出ないだけ・営業は止めない）。
 * 同じタブ・同じ車番で読みかけ／読み終えていれば何もしない。
 */
export async function checkSamePlateToday(tabId: string, api: PrintedTodayApi = slipApi): Promise<void> {
  const tab = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
  const plate = (tab?.plateNo ?? '').trim();
  if (!tab?.fieldWork || !plate) return;
  if (tab.fieldWork.samePlate?.plateNo === plate) return;
  const key = `${tabId}:${plate}`;
  if (inflight.has(key)) return;
  inflight.add(key);
  try {
    const slips = (await api.printedToday(plate)).data;
    if (!Array.isArray(slips)) return;
    const now = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
    if (!now?.fieldWork) return;
    useSlipTabStore.getState().patchFieldWork(tabId, { samePlate: { plateNo: plate, slips } });
  } catch {
    // 読めなくても黙る（提醒であって門ではない）
  } finally {
    inflight.delete(key);
  }
}

export type SameLoadCloseOutcome = 'closed' | 'final' | 'noDevice' | 'failed';

/**
 * 「同じ荷 → この外場の作業を閉じる」（確認框で「閉じる」を押した後）。後端が外場の作業を伝票にせず閉じたら、このタブを閉じる。
 * final＝外場の作業がもう終わっていた（印刷済み・外場で削除・管理者が終了）—— タブは閉じずに残す
 * このタブに iPad の受付が残っていれば（復元中を含む）、後端を呼ぶ**前に**タブを閉じるときと同じ手順で解放する。
 * 解放できなければ後端を呼ばない（外場の作業を final にした後で closeTab が黙って返り、タブと受付が残るのを防ぐ・#1000 Codex P1）
 */
export async function closeTabAsSameLoad(tabId: string, slipId: number, api: CloseApi = fieldSharedWorkApi): Promise<SameLoadCloseOutcome> {
  const tab = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
  const field = tab?.fieldWork;
  if (!field) return 'failed';
  const device = fieldDeviceKeyFor(useAuthStore.getState().operatorId, field.shiftId);
  if (!device) return 'noDevice';
  if (counterTabNeedsRelease(tabId)) {
    try {
      if (!await releaseCounterTabsForClose([tabId], (id) => useSlipTabStore.getState().getTab(id))) return 'failed';
    } catch {
      return 'failed';
    }
    if (counterTabNeedsRelease(tabId)) return 'failed';
  }
  try {
    await api.closeSameLoad(device, field.workId, slipId);
  } catch (error) {
    const code = fieldLaunchErrorCode(error);
    return code === 'ALREADY_FINAL' || code === 'WORK_NOT_EDITABLE' ? 'final' : 'failed';
  }
  useSlipTabStore.getState().closeTab(tabId);
  // 閉じられなかった（その間に受付が始まった等）: 外場の作業はもう終わっている —— タブはそのまま使える
  return useSlipTabStore.getState().tabs.some((x) => x.id === tabId) ? 'final' : 'closed';
}
