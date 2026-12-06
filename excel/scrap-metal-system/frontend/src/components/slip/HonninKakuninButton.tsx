import { useState } from 'react';
import { toast } from 'sonner';
import { honninKakuninApi } from '../../api/honninKakunin';
import { decodeBlobErrorBody, getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import { useAuthStore } from '../../stores/useAuthStore';
import { canPrintHonninKakunin } from '../../utils/honninKakunin';
import { printPdfBlob } from '../../utils/printPdf';
import type { TabVisualState } from '../../utils/slipTabState';

/**
 * 開単頁の完了伝票に並ぶ「本人確認書」の釦（大王 2026-09-26 11:3x 草稿 B「点了才打印」）。
 * 押すと A4 1 枚の PDF を取り、印刷の窓を出す。刷ったことは後端が監査に残す。
 * 出すかどうかは `canPrintHonninKakunin`（ここに条件を書かない）。
 */
export default function HonninKakuninButton({
  slipId, slipNo, visualState, group,
}: {
  slipId: number | null | undefined;
  slipNo?: number | null;
  visualState: TabVisualState | string;
  /**
   * 続き伝票（BOARD #34）の束（紙の順）。2 枚以上なら 1 回押せば<b>各枚の本人確認書を順に</b>刷る ——
   * 台帳は 1 枚 1 行なので本人確認書も 1 枚ずつ。釦を枚数ぶん並べない（同じ字の釦が並ぶと取り違える）。
   */
  group?: { id: number; no: number | null }[];
}) {
  const { t } = useI18n();
  const role = useAuthStore((s) => s.role);
  const [busy, setBusy] = useState(false);
  if (!canPrintHonninKakunin(role, visualState, slipId)) return null;

  const onClick = async () => {
    if (busy || slipId == null) return;
    setBusy(true);
    try {
      const targets = group && group.length > 1 ? group : [{ id: slipId, no: slipNo ?? null }];
      for (const g of targets) {
        const res = await honninKakuninApi.pdf(g.id);
        await printPdfBlob(res.data, `本人確認書_${g.no ?? g.id}`);
      }
    } catch (e) {
      // blob で返る 404/409 の本文を読める形にしてから言う（「保存してください」等を伝える）
      await decodeBlobErrorBody(e);
      toast.error(getApiErrorMessage(e, t('slip.honninKakunin.failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => { void onClick(); }}
      disabled={busy}
      data-testid="slip-honnin-kakunin"
      className="relative flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors disabled:opacity-50"
    >
      <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <path fillRule="evenodd" d="M10 2a4 4 0 100 8 4 4 0 000-8zM3 16a7 7 0 0114 0v1H3v-1z" clipRule="evenodd" />
      </svg>
      <span>{t('slip.honninKakunin.label')}</span>
    </button>
  );
}
