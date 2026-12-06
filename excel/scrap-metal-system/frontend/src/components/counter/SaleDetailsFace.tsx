import { useI18n } from '../../i18n/useI18n';
import { counterItemName, type CounterDisplay } from '../../utils/counterTablet';
import { FaceActions, FaceLayout, FacePrimary } from './CounterFaces';
import ReservedSlot from '../ui/ReservedSlot';
import { counterDetailsWaiting, saleConfirmLine } from '../../utils/counterDisabledReason';
import { counterDetailsClosingLine } from '../../utils/counterDetailsClosing';

/** 販売の iPad の列（計量票・金額の列は持たない） */
const SALE_WEIGHT_COLUMNS = [
  ['grossWeight', 'counterTablet.details.grossWeight'],
  ['emptyWeight', 'counterTablet.details.emptyWeight'],
  ['dustDeduction', 'counterTablet.details.dustDeduction'],
  ['weightDeduction', 'counterTablet.details.weightDeduction'],
  ['netWeight', 'counterTablet.details.weight'],
] as const;

/**
 * 販売明細（大王 2026-10-06「確認＋署名・印刷を止めない」）。客は明細を見て「確認しました」→ 署名。
 * 確認後は、PC の係員が「iPad を閉じる」を押すまで、この明細を出し続ける（客側に閉じる釦は無い）。
 * 🔴 客に見せるのは計量票だけ（大王 2026-10-28「不显示金额…就是计量票」）: 総重量・空車重量・ダスト引・重量引・正味。
 *    単価・金額・税・合計は出さない（PC・伝票・印刷の金額は不変）。
 * 🔴 これは「販売明細の確認」で本人確認ではない。係員を呼ぶ釦は無い（09-19 裁定）—— 文字の案内だけ。
 */
export function SaleDetailsFace({ display, confirmed = false, canConfirm = false, busy = false, error = null, onConfirm, autoCloseSeconds = null }: {
  /** 印刷が出た後の「あと N 秒で閉じます」（裁定 253〔仮番〕）。null は印刷前 */
  autoCloseSeconds?: number | null;
  display: CounterDisplay;
  /** 客がこの版で確認済み */
  confirmed?: boolean;
  /** 確認を始められる（明細が届いていて未確認） */
  canConfirm?: boolean;
  busy?: boolean;
  /** 確認が通らなかった理由（版が古い・送れない）。客の言葉で */
  error?: string | null;
  onConfirm?: () => void;
}) {
  const { t, locale } = useI18n();
  const items = display.items ?? [];
  const withdrawn = Boolean(display.details?.withdrawnRev);
  const line = saleConfirmLine({ confirmed, canConfirm, hasItems: items.length > 0, withdrawn });
  const waiting = counterDetailsWaiting(withdrawn);
  const plate = [display.plateRegion, display.plateClass, display.plateKana, display.plateNo].filter(Boolean).join(' ');
  return <FaceLayout title={t('counterTablet.sale.confirmTitle')}
    subtitle={items.length ? t('counterTablet.details.count', { n: items.length })
      : <span className={waiting.tone === 'staff' ? 'font-bold text-[#b45309]' : undefined} data-testid="counter-details-waiting-text" data-tone={waiting.tone}>{t(waiting.key)}</span>}
    mainFill mainFade={false}
    main={<section className="flex h-full min-h-0 flex-col gap-3 text-neutral-900" data-testid="counter-sale-details">
      <div className="shrink-0 rounded-xl bg-neutral-100 px-4 py-3 text-xl">
        <p className="break-words font-bold">{display.company?.name || display.name || '—'}</p>
        <p data-testid="counter-sale-plate">{plate || '—'}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" data-testid="counter-sale-table">
        {items.length ? <table className="w-full text-left text-xl">
          <thead className="sticky top-0 bg-white"><tr className="border-b-2 border-neutral-300 text-neutral-600">
            <th className="py-2 font-normal">{t('counterTablet.details.product')}</th>
            {SALE_WEIGHT_COLUMNS.map(([key, label]) => <th key={key} className="whitespace-nowrap py-2 pl-3 text-right font-normal">{t(label)}</th>)}
          </tr></thead>
          <tbody>{items.map((item, i) => <tr key={`${item.productName}-${i}`} className="border-b border-neutral-200">
            <td className="break-words py-3">{counterItemName(item, locale).main}
              {counterItemName(item, locale).sub && <span className="block text-base leading-5 text-neutral-500" lang="ja">{counterItemName(item, locale).sub}</span>}</td>
            {SALE_WEIGHT_COLUMNS.map(([key]) => <td key={key} className={`whitespace-nowrap py-3 pl-3 text-right tabular-nums ${key === 'netWeight' ? 'font-bold' : ''}`}>{item[key] || '—'}</td>)}
          </tr>)}</tbody>
        </table> : <p className="rounded-xl border border-neutral-200 p-6 text-xl" data-testid="counter-sale-waiting">{t(waiting.key)}</p>}
      </div>
    </section>}
    aside={<>
      <ReservedSlot heightClass="h-11">{error && <p data-no-jump="reserved" role="alert" className="rounded-xl bg-amber-50 px-4 py-2 text-xl text-amber-900" data-testid="counter-sale-error">{error}</p>}</ReservedSlot>
      {/* 🔴 確定釦は<b>いつも同じ席に在る</b>（/evolve OCR 受付 v1 C1・裁定 111）。以前は押せない間は行ごと隠れ、
          明細が届いた瞬間に釦と案内が湧いて出ていた。押せない間は灰色＋下の 1 行で理由（判断は utils/counterDisabledReason.ts） */}
      <FaceActions
        back={null}
        primary={confirmed ? (
          <div role="status" aria-live="polite" aria-atomic="true"
               className="flex h-full flex-col justify-center rounded-2xl bg-emerald-50 px-3 py-2 text-center text-emerald-800"
               style={{ minHeight: 'var(--counter-primary-h, 72px)' }} data-testid="counter-sale-confirmed">
            <p className="text-2xl font-bold">
              {t('counterTablet.details.confirmed')}
              <span className="ml-3 text-xl font-normal">{t('counterTablet.details.thanks')}</span>
            </p>
            <p className="text-xl leading-snug tabular-nums text-neutral-700" data-testid="counter-sale-closing-line">
              {(() => { const l = counterDetailsClosingLine({ autoCloseSeconds, slipType: 'SALE' }); return t(l.key, l.params); })()}
            </p>
          </div>
        ) : (
          <FacePrimary onClick={() => onConfirm?.()} disabled={!canConfirm || busy || !onConfirm} testId="counter-sale-ok">
            {t('counterTablet.sale.ok')}
          </FacePrimary>
        )} />
      <ReservedSlot heightClass="h-7">
        {line && <p data-no-jump="reserved" className={`text-center text-lg ${line.tone === 'wait' ? 'text-neutral-500' : line.tone === 'staff' ? 'font-bold text-[#b45309]' : 'text-neutral-600'}`}
          data-testid={line.tone === 'note' ? 'counter-sale-ask-staff' : 'counter-sale-ok-reason'}>{t(line.key)}</p>}
      </ReservedSlot>
    </>} />;
}
