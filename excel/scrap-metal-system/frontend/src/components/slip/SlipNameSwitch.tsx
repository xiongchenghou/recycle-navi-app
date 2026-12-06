import { useI18n } from '../../i18n/useI18n';
import type { SlipNameMode } from '../../utils/slipNameMode';

/**
 * 開単の顧客名の枠の右端に置く「名義 屋号｜個人」の開関（大王 2026-10-30 問答卡＋10-31 D 草稿 v2 K6t6ZYrWzBgCeAp5Jvw8Ma・裁定 171〔仮番〕）。
 *
 * - 幅は固定（釦 56×40px × 2・1600px 未満は 44×40px で「名義」の字を外す＝1280 幅の枠は 274px しかない）。押しても字が替わるだけで枠の外の物は 1px も動かない（裁定 111）。
 * - 「個人」は橙。その伝票だけ本人の名前・番号なしで刷る。档案は変えない。
 * - 出すかどうか・既定へ戻すかは `slipNameForTab` が決める（ここは描くだけ）。
 */
export default function SlipNameSwitch({ mode, onChange, disabled, className }: {
  mode: SlipNameMode;
  onChange: (mode: SlipNameMode) => void;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const personal = mode === 'PERSONAL';
  const ring = personal ? 'border-[#c46a00]' : 'border-[#0071e3]';
  const button = (value: SlipNameMode, label: string) => {
    const on = mode === value;
    const color = personal ? (on ? 'bg-[#c46a00] text-white' : 'bg-white text-[#c46a00]') : (on ? 'bg-[#0071e3] text-white' : 'bg-white text-[#0071e3]');
    return (
      <button type="button" role="radio" aria-checked={on} disabled={disabled}
        data-testid={`slip-name-mode-${value.toLowerCase()}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { if (!on) onChange(value); }}
        className={`grid h-10 w-11 place-items-center min-[1600px]:w-14 text-[15px] font-extrabold disabled:cursor-not-allowed ${color}`}>
        {label}
      </button>
    );
  };
  return (
    <span className={`pointer-events-auto flex items-center gap-1.5 print:hidden ${className ?? ''}`} data-testid="slip-name-switch" data-mode={mode}>
      <span className="hidden text-xs font-bold text-content-tertiary min-[1600px]:inline">{t('slipName.label')}</span>
      <span role="radiogroup" aria-label={t('slipName.label')} className={`inline-flex overflow-hidden rounded-[9px] border-[1.5px] ${ring}`}>
        {button('TRADE', t('slipName.trade'))}
        {button('PERSONAL', t('slipName.personal'))}
      </span>
    </span>
  );
}

/** 個人名義にした伝票で、インボイスの小札の代わりに出す橙の札（番号を刷らないことを言う）。
 *  どの幅でも短い字・118px（#1257 意見③・大王 2026-11-01 問答卡: 1920 幅で 200px の長い字が入力欄の右端を越えた）。長い文は鼠标提示へ。
 *  行の最後の札なので、最長の組合せでは「…」へ縮む（entry-compact.css の .slip-identity-tail・badge-text） */
export function SlipPersonalChip() {
  const { t } = useI18n();
  return (
    <span data-testid="slip-name-personal-chip" title={`${t('slipName.personalChip')} — ${t('slipName.personalChipTitle')}`}
      className="slip-identity-tail inline-flex h-5 w-[118px] shrink-0 items-center overflow-hidden whitespace-nowrap rounded px-[7px] text-xs font-bold bg-[#fff1e0] text-[#8a4b00]">
      <span className="badge-text">{t('slipName.personalChipShort')}</span>
    </span>
  );
}
