import { useI18n } from '../../i18n/useI18n';
import type { ScaleRestBandView } from '../../utils/scaleRestBand';
import { useTakePlates } from '../../hooks/useSlipTakeCam';
import { slipCamText, slipCamView, takeIdsKey, type SlipTakeIds } from '../../utils/slipTakeCam';
import SlipCamTag from './SlipCamTag';

const kg = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const qty = (unit: string, n: number) => n.toLocaleString(undefined, { minimumFractionDigits: unit === 'kg' ? 1 : 0, maximumFractionDigits: 2 });

/**
 * 元の配置の秤台条の「この伝票の計量」（裁定 296・大王 2026-11-19 問答卡 Q1「A」・Q2「跟新版一样」・草稿 Bb5jWyMxwVu3TzvniZCHvC）。
 * 実時の秤台条（`ScaleEntryLayer` の `scale-band`）と<b>同じ席・同じ高さ（60／76px）・同じ格の幅</b>で入れ替わる（裁定 111）。
 * 秤の読み値は出さない（灰の点だけ）。読み値の格はこの伝票の正味を灰の字で、「正味」と書いて出す（秤の数と取り違えない）。
 * 「もう一度量る」は直せる伝票だけ（鎖定した伝票は先に「編集に戻す」）。いつ出すかは `scaleCardPhase` が決める。
 */
export default function ScaleRestBand({ view, keyLabel, onWake, takeIds }: {
  view: ScaleRestBandView;
  /** 総重量・皮重の取り入れ。称った時に秤の上に居た車を右の出所の席に出す（V231・記録だけ・1440px 以上） */
  takeIds?: SlipTakeIds;
  /** 呼び戻しのキーの表示（大秤のキー・既定 ⇧F9） */
  keyLabel: string;
  onWake: () => void;
}) {
  const { t } = useI18n();
  const ids = takeIds ?? { gross: null, tare: null };
  const plates = useTakePlates(takeIdsKey(ids));
  const cam = slipCamView(ids, plates);
  const camG = slipCamText(cam?.gross ?? null, cam?.swapped ?? null, 'gross');
  const camT = slipCamText(cam?.tare ?? null, cam?.swapped ?? null, 'tare');
  // ② 小秤の単で退いた時は式の席に「手入力 N 回・大秤は読んでいません」（同じ席の差し替え・裁定 111）
  const formula = view.small ? t('scale.rest.handOnly', { n: view.small.typed }) : [
    t(view.deduct > 0 ? 'scale.rest.formula' : 'scale.rest.formulaNoDeduct', { gross: kg(view.gross), tare: kg(view.tare), deduct: kg(view.deduct) }),
    ...view.moreNet.map(n => `＋ ${qty(n.unit, n.quantity)} ${n.unit}`),
  ].join('　');
  const src = [
    view.source ? t('slip.rail.weigh.source', { scale: view.source.scale, manual: view.source.manual }) : null,
    t('slip.rail.weigh.lines', { n: view.lines }),
  ].filter(Boolean).join(' · ');
  return (
    <div
      data-testid="scale-band-rest"
      data-mode={view.mode}
      data-small={view.small ? '' : undefined}
      className="entry-form__scale-band flex min-w-0 flex-1 items-center gap-4 overflow-hidden whitespace-nowrap rounded-lg border-2 border-gray-200 bg-gray-100 px-3 text-left text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 h-[60px] min-[1680px]:h-[76px]"
    >
      <span className="flex w-[4.5rem] shrink-0 flex-col items-start gap-1">
        <span className="text-sm font-bold">{t('scale.truck')}</span>
        <span data-testid="scale-band-rest-chip" className="rounded-full bg-gray-200 px-2 py-px text-[11px] font-bold text-gray-700 dark:bg-gray-700 dark:text-gray-200">
          {t(view.mode === 'rest' && !view.small ? 'slip.rail.weigh.restChip' : 'scale.rest.chipLocked')}
        </span>
      </span>
      {/* 「正味」は数の上の小さな見出し（横に並べると 5 桁の正味で格からはみ出す） */}
      <span data-testid="scale-band-rest-net" className="flex w-[10.5rem] min-[1680px]:w-[13.5rem] shrink-0 flex-col justify-center gap-0.5 tabular-nums text-gray-600 dark:text-gray-400">
        <span className="text-[11px] font-bold leading-none">{t('slip.rail.weigh.net')}</span>
        <span className="flex items-baseline gap-1.5 overflow-hidden">
          <span className="text-[30px] min-[1680px]:text-[40px] font-extrabold leading-none tracking-tight">{qty(view.net.unit, view.net.quantity)}</span>
          <span className="text-sm min-[1680px]:text-base font-semibold">{view.net.unit}</span>
        </span>
      </span>
      <span data-testid="scale-band-rest-formula" title={formula} className="min-w-0 flex-1 truncate text-[15px] min-[1680px]:text-[17px] font-bold tabular-nums">{formula}</span>
      <span aria-hidden="true" className="hidden min-[1440px]:flex w-[19rem] shrink-0 items-center justify-end gap-2 overflow-hidden text-[13px] text-gray-600 dark:text-gray-400">
        {/* 秤はまだ繋がっている印（読み値は出さない・裁定の第 4 点） */}
        <span className="h-2 w-2 shrink-0 rounded-full bg-gray-400 dark:bg-gray-500" />
        {/* 秤上の車は出所の前に。別の車なら黄色の札が先に読める（はみ出すのは出所の方） */}
        {(camG || camT) && (
          <span data-testid="scale-band-rest-cam" className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap">
            {camG && <><span>{t('scale.field.gross')}</span><SlipCamTag c={camG} swapped={null} /></>}
            {camT && <><span>{t('scale.field.tare')}</span><SlipCamTag c={camT} swapped={cam?.swapped ?? null} /></>}
          </span>
        )}
        {/* 別の車の時は出所を退かせて黄色の札を全部読ませる */}
        {!cam?.swapped && <span data-testid="scale-band-rest-source" className="min-w-0 shrink-[20] truncate">{src}</span>}
      </span>
      <span className="flex w-[11rem] min-[1680px]:w-[13rem] shrink-0 justify-end">
        {view.wake && (
          <button
            type="button"
            tabIndex={-1}
            data-testid="scale-band-wake"
            // 押しても焦点を奪わない（実時の条と同じ）
            onMouseDown={(e) => e.preventDefault()}
            onClick={onWake}
            className="flex h-10 min-[1680px]:h-[52px] items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-4 text-base min-[1680px]:text-lg font-extrabold text-[#0058b0] hover:bg-blue-50 dark:border-gray-500 dark:bg-gray-900 dark:text-blue-300 dark:hover:bg-gray-700"
          >
            {t('slip.rail.weigh.wake')}
            <kbd className="rounded border border-current px-1.5 py-0.5 text-xs font-bold leading-none opacity-80">{keyLabel}</kbd>
          </button>
        )}
      </span>
    </div>
  );
}
