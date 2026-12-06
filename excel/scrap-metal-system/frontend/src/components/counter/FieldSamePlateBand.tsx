import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';
import { useOpenSlipForEdit } from '../../hooks/useOpenSlipForEdit';
import type { SlipTabState } from '../../types';
import {
  checkSamePlateToday, closeTabAsSameLoad, samePlateBandOf, samePlateSlipDetail, type SamePlateBand, type SameLoadCloseOutcome,
} from '../../utils/fieldSamePlate';

/**
 * 外場タブの黄帯「この車番は今日もう印刷済み」（D 草稿 2uR4VHGvUvLBU6CFikhTyU・大王 2026-10-20 問答卡）。
 * 表単カード最上段の「外場」の線のすぐ下に、カードの端から端まで 1 行で通す（D 草稿 A・大王 10-22。旧: 車両の組の中で左の列を押し上げていた）。
 * 🔴 印刷も保存も止めない。出口は 3 つ:
 * 開く／同じ荷 → 閉じる（確認を 1 回・Q2）／別の荷 → 続ける（灰色の 1 行へ畳むだけ・覚えない・Q3）。
 * 何を出すかは utils/fieldSamePlate.ts。ここは描くだけ。
 */
export default function FieldSamePlateBand({ tab }: { tab: SlipTabState }) {
  const band = samePlateBandOf(tab);

  // 車番が変わった・まだ読んでいない外場タブだけ 1 回読む（輪詢しない）
  const plate = (tab.plateNo ?? '').trim();
  const checkedPlate = tab.fieldWork?.samePlate?.plateNo;
  const hasField = !!tab.fieldWork;
  useEffect(() => {
    if (hasField && plate && checkedPlate !== plate) void checkSamePlateToday(tab.id);
  }, [hasField, plate, checkedPlate, tab.id]);

  if (!band) return null;
  return <SamePlateBandView tabId={tab.id} band={band} />;
}

/** 出すときだけ描く（「開く」の遷移の hook はここだけ。出さないタブは Router の外でも描ける） */
function SamePlateBandView({ tabId, band }: { tabId: string; band: SamePlateBand }) {
  const { t } = useI18n();
  const openSlip = useOpenSlipForEdit();
  const [collapsed, setCollapsed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const latest = band.latest;
  const info = (s: typeof latest) => samePlateSlipDetail(s, t);

  if (collapsed) {
    return (
      <div data-same-plate="collapsed" className="pointer-events-auto flex flex-wrap items-center gap-2 border-b border-gray-200 bg-gray-50 px-5 py-1 text-[12.5px] text-gray-600">
        <span>{t('samePlate.collapsed', { no: latest.slipNo })}</span>
        <button type="button" onClick={() => setCollapsed(false)} className="ml-auto rounded-md px-2 py-0.5 text-[12.5px] font-bold text-gray-700 hover:bg-gray-200">
          {t('samePlate.again')}
        </button>
      </div>
    );
  }

  return (
    <div role="region" aria-label={t('samePlate.region')} data-same-plate="open"
      className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-[#e0b000] bg-[#fff8db] px-5 py-1.5 text-[13px] leading-5 text-[#5c4300]">
      <div className="min-w-0 flex-1 basis-[320px]">
        <span className="font-bold">
          ⚠ {band.count > 1
            ? t('samePlate.titleMany', { n: band.count })
            : t('samePlate.titleOne', { time: latest.printedTime, no: latest.slipNo, info: info(latest) })}
        </span>
        {band.count > 1 && (
          <ul className="inline-flex flex-wrap gap-x-3 pl-2 text-[12.5px] tabular-nums" data-same-plate-list>
            {band.shown.map((s) => <li key={s.slipId}>{t('samePlate.item', { time: s.printedTime, no: s.slipNo, info: info(s) })}</li>)}
            {band.more > 0 && <li>{t('samePlate.moreCount', { n: band.more })}</li>}
          </ul>
        )}
        <span className="pl-2 text-[12.5px]">{t('samePlate.sub')}</span>
      </div>
      <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
        <button type="button" data-same-plate-open onClick={() => void openSlip(latest.slipId, latest.slipNo)}
          className="h-[30px] rounded-lg border border-[#b38f00] bg-white px-3 text-[13px] font-bold text-[#5c4300] hover:bg-[#fffbe8]">
          {t('samePlate.open', { no: latest.slipNo })}
        </button>
        <button type="button" data-same-plate-same onClick={() => setConfirming(true)}
          className="h-[30px] rounded-lg border border-[#e8620c] bg-white px-3 text-[13px] font-bold text-[#e8620c] hover:bg-[#fff1e6]">
          {t('samePlate.same')}
        </button>
        <button type="button" data-same-plate-other onClick={() => setCollapsed(true)}
          className="h-[30px] rounded-lg border border-gray-300 bg-white px-3 text-[13px] font-bold text-gray-700 hover:bg-gray-50">
          {t('samePlate.other')}
        </button>
      </div>
      {confirming && <SameLoadDialog tabId={tabId} slipId={latest.slipId} slipNo={latest.slipNo} onClose={() => setConfirming(false)} />}
    </div>
  );
}

/** 「同じ荷 → 閉じる」の確認（1 回だけ・大王 Q2）。既定の焦点はキャンセル（Enter はキャンセル）・Esc も閉じるだけ */
function SameLoadDialog({ tabId, slipId, slipNo, onClose }: { tabId: string; slipId: number; slipNo: number; onClose: () => void }) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<'confirm' | 'busy' | Exclude<SameLoadCloseOutcome, 'closed'>>('confirm');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && phase !== 'busy') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, phase]);

  const confirm = async () => {
    setPhase('busy');
    const outcome = await closeTabAsSameLoad(tabId, slipId);
    if (outcome === 'closed') return;   // タブごと消える
    setPhase(outcome);
  };

  const rejected = phase === 'final' || phase === 'failed' || phase === 'noDevice';
  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-label={t('samePlate.dialogTitle', { no: slipNo })} data-testid="same-load-dialog" data-phase={phase}
        className="w-[520px] max-w-full rounded-xl border-t-4 border-[#e8620c] bg-surface-card p-5 shadow-2xl">
        <h2 className="text-lg font-bold text-content">{t('samePlate.dialogTitle', { no: slipNo })}</h2>
        {!rejected ? (
          <>
            <p className="mt-3 text-sm text-content">{t('samePlate.dialogBody', { no: slipNo })}</p>
            <p className="mt-2 text-sm font-bold text-content-secondary">{t('samePlate.dialogKeep', { no: slipNo })}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" autoFocus onClick={onClose} disabled={phase === 'busy'}
                className="rounded-lg px-4 py-2 text-sm text-content-secondary hover:bg-surface-hover">{t('samePlate.cancel')}</button>
              <button type="button" data-testid="same-load-confirm" onClick={() => void confirm()} disabled={phase === 'busy'}
                className="rounded-lg bg-[#e8620c] px-4 py-2 text-sm font-bold text-white hover:bg-[#c9520a] disabled:opacity-60">{t('samePlate.confirm')}</button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-3 text-sm text-content" data-same-load-result>{t(phase === 'final' ? 'samePlate.final' : 'samePlate.failed')}</p>
            <div className="mt-4 flex justify-end">
              <button type="button" autoFocus onClick={onClose}
                className="rounded-lg bg-surface-hover px-4 py-2 text-sm font-bold text-content">{t('samePlate.close')}</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
