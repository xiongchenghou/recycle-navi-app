/**
 * 顧客詳細の「価格のお知らせ」の行（裁定 306〔仮番〕第③便）の判断。JSX には書かない（並行窓口の作法 ⑦）。
 *
 * <p>🔴 店員は ON にできない（同意は客本人が iPad で ON にしたときだけ）。店員の釦は
 * 受け取り中→「止める」／止めている→「次回 iPad でもう一度聞く」／もう一度聞く予定→「取り消す」の 3 つだけ。</p>
 */
import type { PriceNotifyConsent, PriceNotifyEvent } from '../api/priceNotify';
import type { TranslationKey } from '../i18n/types';

export type PriceNotifyPcStatus = 'ON' | 'OFF' | 'REASK' | 'NONE';

export function priceNotifyPcStatus(c: Pick<PriceNotifyConsent, 'status'> | null | undefined): PriceNotifyPcStatus {
  const s = c?.status;
  return s === 'ON' || s === 'OFF' || s === 'REASK' ? s : 'NONE';
}

/** その状態で押せる釦（1 つだけ・未回答は何も押せない＝条件が合えば iPad が自分で聞く） */
export type PriceNotifyPcAction = 'stop' | 'reask' | 'cancelReask';
export function priceNotifyPcAction(status: PriceNotifyPcStatus): PriceNotifyPcAction | null {
  if (status === 'ON') return 'stop';
  if (status === 'OFF') return 'reask';
  if (status === 'REASK') return 'cancelReask';
  return null;
}

/** 止める理由（後端 `PriceNotifyConsentService.STOP_REASONS` と同じ字。送るのはこの字・見せるのは訳） */
export const PRICE_NOTIFY_STOP_REASONS: ReadonlyArray<{ value: string; labelKey: TranslationKey }> = [
  { value: 'お客様が不要と言った', labelKey: 'customerDetail.priceNotify.reason.notWanted' },
  { value: '番号が本人のものではない', labelKey: 'customerDetail.priceNotify.reason.wrongNumber' },
  { value: 'その他', labelKey: 'customerDetail.priceNotify.reason.other' },
];

/** 後端の理由の字を画面の言葉へ（知らない字はそのまま） */
export function priceNotifyReasonKey(reason: string | null | undefined): TranslationKey | null {
  return PRICE_NOTIFY_STOP_REASONS.find(r => r.value === reason)?.labelKey ?? null;
}

/** 'YYYY-MM-DDTHH:mm:ss…'（JST の壁時計）→ 'YYYY/MM/DD HH:mm'。時区の換算はしない（後端が JST で書く） */
export function formatPriceNotifyAt(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(iso);
  return m ? `${m[1]}/${m[2]}/${m[3]} ${m[4]}:${m[5]}` : iso;
}

/** 状態の下の一行（誰が・いつ）。字の組み立ては訳に任せ、ここはどの訳を何で埋めるかだけ */
export interface PriceNotifyPcDetail { key: TranslationKey; date: string; who: string }
export function priceNotifyPcDetail(c: PriceNotifyConsent | null | undefined): PriceNotifyPcDetail {
  const status = priceNotifyPcStatus(c);
  if (status === 'ON') return { key: 'customerDetail.priceNotify.onSince', date: formatPriceNotifyAt(c?.consentedAt), who: '' };
  if (status === 'OFF') {
    return c?.stoppedSource === 'PC'
      ? { key: 'customerDetail.priceNotify.stoppedPc', date: formatPriceNotifyAt(c?.stoppedAt), who: c?.stoppedBy ?? '—' }
      : { key: 'customerDetail.priceNotify.stoppedIpad', date: formatPriceNotifyAt(c?.stoppedAt), who: '' };
  }
  if (status === 'REASK') return { key: 'customerDetail.priceNotify.reaskBy', date: formatPriceNotifyAt(c?.reaskAt), who: c?.reaskBy ?? '—' };
  return c?.lastAskedAt
    ? { key: 'customerDetail.priceNotify.lastAsked', date: formatPriceNotifyAt(c.lastAskedAt), who: '' }
    : { key: 'customerDetail.priceNotify.neverAsked', date: '', who: '' };
}

const EVENT_KEY: Record<string, TranslationKey> = {
  ON: 'customerDetail.priceNotify.event.ON',
  OFF: 'customerDetail.priceNotify.event.OFF',
  REASK: 'customerDetail.priceNotify.event.REASK',
  REASK_CANCEL: 'customerDetail.priceNotify.event.REASK_CANCEL',
};

/** 履歴の 1 行（「聞いた」は後端が出さない・知らない種類は出さない） */
export interface PriceNotifyHistoryRow { at: string; kindKey: TranslationKey; sourceKey: TranslationKey; actor: string; reasonKey: TranslationKey | null; reason: string; phoneMasked: string }
export function priceNotifyHistoryRows(events: PriceNotifyEvent[] | null | undefined): PriceNotifyHistoryRow[] {
  return (events ?? []).flatMap(e => {
    const kindKey = EVENT_KEY[e.kind];
    if (!kindKey) return [];
    return [{
      at: formatPriceNotifyAt(e.createdAt),
      kindKey,
      sourceKey: e.source === 'PC' ? 'customerDetail.priceNotify.source.PC' : 'customerDetail.priceNotify.source.IPAD',
      actor: e.source === 'PC' ? e.actor ?? '' : '',
      reasonKey: priceNotifyReasonKey(e.reason),
      reason: e.reason ?? '',
      phoneMasked: e.phoneMasked ?? '',
    } satisfies PriceNotifyHistoryRow];
  });
}

/** 押した後の知らせ */
export const PRICE_NOTIFY_DONE_KEY: Record<PriceNotifyPcAction, TranslationKey> = {
  stop: 'customerDetail.priceNotify.done.stop',
  reask: 'customerDetail.priceNotify.done.reask',
  cancelReask: 'customerDetail.priceNotify.done.cancelReask',
};
