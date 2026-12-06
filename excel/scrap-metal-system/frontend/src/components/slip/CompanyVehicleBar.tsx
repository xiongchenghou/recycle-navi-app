import { useI18n } from '../../i18n/useI18n';

/**
 * 会社名義の車の黄条（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN ③）。明細表の上端に<b>浮く</b>（何も押し下げない・111）。
 * 押さなければ個人のまま続き、印刷でも聞き直さない。出す／畳むの判断は `companyVehicleState`（JSX に書かない）。
 */
export function CompanyVehicleBar({ plateText, companyName, busy, onAsDriver, onAsIndividual, onClose }: {
  /** 「1234 練馬 500 あ」 */
  plateText: string;
  companyName: string;
  busy: boolean;
  onAsDriver: () => void;
  onAsIndividual: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div role="status" data-testid="company-vehicle-bar"
      className="pointer-events-auto absolute left-3 top-1.5 z-30 flex max-w-[calc(100%-24px)] items-center gap-3 rounded-[10px] border-[1.5px] border-[#f0c27a] bg-[#fff8e6] py-1.5 pl-3.5 pr-2 text-[15px] font-bold text-[#7a4300] shadow-[0_6px_18px_rgba(122,67,0,0.18)] dark:border-amber-500/60 dark:bg-amber-950 dark:text-amber-200">
      <span className="min-w-0 truncate">
        {t('companyVehicle.before', { plate: plateText })}<u>{companyName}</u>{t('companyVehicle.after')}
      </span>
      <button type="button" onClick={onAsDriver} disabled={busy} data-testid="company-vehicle-as-driver"
        className="h-9 shrink-0 rounded-lg bg-[#0071e3] px-3 text-sm font-bold text-white hover:bg-[#0062c4] disabled:opacity-50">
        {t('companyVehicle.asDriver')}
      </button>
      <button type="button" onClick={onAsIndividual} disabled={busy} data-testid="company-vehicle-as-individual"
        className="h-9 shrink-0 rounded-lg border border-[#d9b98a] bg-white px-3 text-sm font-bold text-[#5c3a00] hover:bg-[#fffaf0] disabled:opacity-50 dark:bg-transparent dark:text-amber-100">
        {t('companyVehicle.asIndividual')}
      </button>
      <button type="button" onClick={onClose} aria-label={t('companyVehicle.close')} data-testid="company-vehicle-close"
        className="h-8 w-8 shrink-0 rounded-md text-lg leading-none text-[#7a4300] hover:bg-[#fdeccc] dark:text-amber-200">×</button>
    </div>
  );
}

/** 畳んだ後の小札（「OCR へ渡す」の上の行・提示の後ろ）。押すと黄条を開き直す */
export function CompanyVehicleChip({ companyName, onOpen }: { companyName: string; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onOpen} data-testid="company-vehicle-chip" title={t('companyVehicle.chipTitle', { company: companyName })}
      className="h-5 shrink-0 whitespace-nowrap rounded border border-[#f0c27a] bg-[#fff8e6] px-1.5 text-xs font-bold text-[#7a4300] hover:bg-[#fdeccc] dark:border-amber-500/60 dark:bg-amber-900/30 dark:text-amber-200">
      {t('companyVehicle.chip')}
    </button>
  );
}
