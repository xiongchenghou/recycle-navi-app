import { translate, resolveLocale } from '../i18n';
import { useLayoutStore } from '../stores/useLayoutStore';
import { toast } from 'sonner';
import type { Slip } from '../types';

/**
 * 伝票は保存できたが在庫の出荷記録（OUTBOUND）だけ作れなかった —— 後端が応答に
 * {@code outboundWarning} を載せたときだけ一行出す（以前はログに残るだけで誰も気づかなかった・
 * 2026-10-22 本番 No.101780）。文言は画面の言語で出す（後端の日本語は判定にだけ使う）。
 */
export function hasOutboundWarning(slip: Pick<Slip, 'outboundWarning'> | null | undefined): boolean {
  return typeof slip?.outboundWarning === 'string' && slip.outboundWarning.trim() !== '';
}

/** slipApi の create / update / restore の応答に通す。応答はそのまま返す */
export function notifyOutboundWarning<R extends { data?: Slip | null }>(res: R): R {
  if (hasOutboundWarning(res?.data)) {
    const locale = resolveLocale(useLayoutStore.getState().locale);
    toast.warning(translate(locale, 'slip.toast.outboundFailed', { no: res.data?.slipNo ?? '' }), { duration: 15000 });
  }
  return res;
}
