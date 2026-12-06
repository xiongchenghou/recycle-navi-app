import { useCallback, useEffect, useRef, useState } from 'react';
import { tempSlipApi } from '../../api/tempSlips';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import type { SlipTabState } from '../../types';
import { formatTempDateTime, formatUnitPrice } from '../../utils/tempSlip';

type LinkState = 'idle' | 'linking' | 'linked' | 'failed';

/**
 * 仮一時記録から続けている開単の「仮条の単価（参考）」と、保存できた後の自動の関連づけ
 * （大王 2026-10-05 草稿 v3.1「仮条から続ける」・裁定 (a)(D4)）。
 *
 * <p>🔴 <b>単価は開単の欄へ入れない</b>。ここは<b>参考表示だけ</b>（仮条の単価が空の行は「未入力」・0 は「¥0」）。
 * 🔴 <b>正式な開単が保存できた後に</b> {@code POST /temp-slips/{id}/link}（冪等）を 1 回だけ呼ぶ。
 * 失敗しても保存済みの正式伝票には影響しない（ここで「再試行」を出すだけ）。</p>
 *
 * <p>タブ（store）へは何も書かない（読むだけ）。通常の開単（{@code tab.tempSlip} が無い）では何も描かない。</p>
 */
export default function TempSlipReference({ tab }: { tab: SlipTabState }) {
  const { t } = useI18n();
  const [state, setState] = useState<LinkState>('idle');
  const [reason, setReason] = useState('');
  // 同じ伝票へ 2 回続けて呼ばない（再描画・開発時の二重実行）。失敗したら外して再試行できるようにする
  const attemptedFor = useRef<number | null>(null);
  const tempSlip = tab.tempSlip;
  const savedSlipId = tab.savedSlipId;

  const link = useCallback(async (tempId: number, slipId: number) => {
    setState('linking');
    try {
      await tempSlipApi.link(tempId, slipId);
      setState('linked');
    } catch (e) {
      attemptedFor.current = null;
      setReason(getApiErrorMessage(e, ''));
      setState('failed');
    }
  }, []);

  useEffect(() => {
    if (!tempSlip || savedSlipId == null) return;
    if (attemptedFor.current === savedSlipId) return;
    attemptedFor.current = savedSlipId;
    void link(tempSlip.id, savedSlipId);
  }, [tempSlip, savedSlipId, link]);

  if (!tempSlip) return null;

  return (
    <div
      role="region"
      aria-label={t('tempSlip.ref.title')}
      data-testid="temp-slip-reference"
      className="basis-full flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
    >
      <span className="font-semibold rounded-full bg-amber-100 dark:bg-amber-900/40 px-2.5 py-0.5">
        {t('tempSlip.continuing', { label: tempSlip.label })}
      </span>
      <span className="font-bold">{t('tempSlip.ref.title')}</span>
      <span className="tabular-nums">{tempSlip.label} · {formatTempDateTime(tempSlip.issuedAt)}</span>
      <ul className="flex flex-wrap items-center gap-x-3 gap-y-0.5" data-testid="temp-slip-reference-prices">
        {tempSlip.prices.map((p, i) => (
          <li key={`${p.name}-${i}`} className="tabular-nums">
            <span>{p.name}</span>{' '}
            <span className="font-semibold" data-testid="temp-slip-reference-price">
              {p.price === null ? t('tempSlip.ref.blank') : formatUnitPrice(p.price)}
            </span>
          </li>
        ))}
      </ul>
      <span className="text-[10.5px] opacity-80">{t('tempSlip.ref.note')}</span>
      {state === 'linking' && <span data-no-jump="tail" role="status">{t('tempSlip.link.linking')}</span>}
      {state === 'linked' && (
        <span data-no-jump="tail" role="status" data-testid="temp-slip-linked" className="font-semibold">
          {t('tempSlip.link.done', { label: tempSlip.label })}
        </span>
      )}
      {state === 'failed' && (
        <span data-no-jump="tail" role="alert" className="flex items-center gap-2 font-semibold text-red-700 dark:text-red-300">
          {t('tempSlip.link.failed', { reason })}
          <button
            type="button"
            data-testid="temp-slip-link-retry"
            onClick={() => { if (savedSlipId != null) { attemptedFor.current = savedSlipId; void link(tempSlip.id, savedSlipId); } }}
            className="underline"
          >
            {t('tempSlip.link.retry')}
          </button>
        </span>
      )}
    </div>
  );
}
