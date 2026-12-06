import { useEffect, useRef, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';
import { PlateNoText } from '../PlateCard';
import { readPlateRegion } from '../../utils/plateFace';
import type { Customer } from '../../types';
import { carDateLabel } from '../../utils/plateHistory';
import type { NameChip, NameChipKind, RecentLabel } from '../../utils/customerListRow';

/**
 * 顧客一覧 v10（裁定 170〔仮番〕）の 1 行 40px を作る小部品。判断は `utils/customerListRow.ts`、ここは描くだけ。
 */

/** 浮いた小窓（「列」・頁頭「⋯」・行「⋯」・「地区・期間」）。開いても下の物を 1px も動かさない（裁定 111） */
export function FloatingMenu({
  open,
  anchor,
  token,
  onClose,
  children,
  testId,
  label,
  width,
  alignLeft,
}: {
  open: boolean;
  /** 押した釦の位置（getBoundingClientRect）。右端を釦の右端に揃え、画面からはみ出さない */
  anchor: DOMRect | null;
  /** 層の帳簿（Escape は最前面だけを閉じる） */
  token: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  label: string;
  width?: number;
  /** 左端を釦の左端に揃える（既定は右端）。一覧の左寄りの列から開く窓が画面の左へ逃げないように */
  alignLeft?: boolean;
}) {
  useLayer(token, open);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      // 開いた釦そのものを押したときは釦の onClick が閉じる（ここで閉じると直後に開き直す）
      if (target?.closest?.('[data-menu-trigger]')) return;
      if (ref.current && !ref.current.contains(target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopLayer(token)) { e.stopPropagation(); onClose(); }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, token]);
  if (!open || !anchor) return null;
  const w = width ?? 240;
  const left = Math.max(8, Math.min(alignLeft ? anchor.left : anchor.right - w, window.innerWidth - w - 8));
  const top = Math.min(anchor.bottom + 4, Math.max(8, window.innerHeight - 320));
  // 高さは「top から画面の下端まで」に収める。中身が長くても下端で切れず、小窓の中で巻いて最後の項目まで届く
  const maxHeight = Math.max(120, window.innerHeight - top - 8);
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      data-testid={testId}
      style={{ top, left, width: w, maxHeight }}
      className="system-panel fixed z-[70] overflow-y-auto rounded-xl border border-line bg-surface-card p-1.5 shadow-xl"
    >
      {children}
    </div>
  );
}

export function MenuItem({ onClick, children, danger, testId, hint }: {
  onClick: () => void; children: ReactNode; danger?: boolean; testId?: string; hint?: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      onClick={onClick}
      className={`system-action flex w-full min-h-[36px] items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-surface-hover ${danger ? 'text-red-600 dark:text-red-400' : 'text-content'}`}
    >
      <span className="flex-1">{children}</span>
      {hint && <span className="system-caption text-[11px] text-content-tertiary">{hint}</span>}
    </button>
  );
}

/** 車牌を 1 行の字で（一覧では款 2 の板を描かない・詳細では従来の板）。車号の無い人は「車号なし」 */
export function PlateLine({ customer }: { customer: Customer }) {
  const { t } = useI18n();
  if (!customer.plateNo) {
    return <span className="system-caption text-xs text-content-tertiary">{t('customerManagement.list.noPlate')}</span>;
  }
  const head = [readPlateRegion(customer), customer.plateClass].filter(Boolean).join('');
  return (
    <span className="inline-flex min-w-0 max-w-full items-baseline gap-1 whitespace-nowrap text-sm tabular-nums" data-testid="customer-plate-line">
      {/* 狭いときは地名から省く。車号は省かない（裁定 192） */}
      {head && <span className="min-w-0 truncate text-content-secondary" title={head}>{head}</span>}
      {customer.plateKana && <span className="shrink-0 text-content-secondary">{customer.plateKana}</span>}
      <span className="shrink-0 font-semibold text-content"><PlateNoText value={customer.plateNo} /></span>
    </span>
  );
}

/** 「+N」の只読の窓（裁定 192）: 開いた車・最近の日付・回数。押しても何も変わらない */
export function CarHistoryList({ customer }: { customer: Customer }) {
  const { t } = useI18n();
  const cars = customer.plateHistory ?? [];
  const total = customer.plateHistoryTotal ?? cars.length;
  return (
    <div className="px-1.5">
      <div className="py-1 text-sm font-semibold text-content">{t('ui.customerSearch.car.panelTitle', { name: customer.name, n: total })}</div>
      {cars.map((car) => {
        const head = [`${car.plateRegion}${car.plateClass}`, car.plateKana].filter(Boolean).join(' ');
        return (
          <div key={`${car.plateNo}|${car.plateRegion}|${car.plateClass}|${car.plateKana}`} data-testid="customer-car-item"
            className="grid h-[30px] grid-cols-[1fr_44px_44px] items-center gap-2 border-t border-line text-[13px] tabular-nums">
            <span className="flex min-w-0 items-baseline gap-1 whitespace-nowrap">
              <span className="min-w-0 truncate text-content-secondary" title={head}>{head || t('ui.customerSearch.car.noDetail')}</span>
              <span className="shrink-0 font-bold text-content"><PlateNoText value={car.plateNo} /></span>
            </span>
            <span className="system-caption text-right text-xs text-content-secondary">{carDateLabel(car.lastUsedAt)}</span>
            <span className="system-caption text-right text-xs text-content-secondary">{car.useCount > 0 ? t('ui.customerSearch.car.count', { n: car.useCount }) : ''}</span>
          </div>
        );
      })}
      {total > cars.length && (
        <div className="system-caption border-t border-line py-1.5 text-xs text-content-secondary">{t('ui.customerSearch.car.capped', { n: cars.length })}</div>
      )}
    </div>
  );
}

const CHIP_KEY: Record<NameChipKind, TranslationKey> = {
  new: 'customerManagement.list.chip.new',
  corporate: 'customerManagement.list.chip.corporate',
  monthly: 'customerManagement.list.chip.monthly',
  sale: 'customerManagement.list.chip.sale',
  invoiceOk: 'customerManagement.list.chip.invoiceOk',
  invoiceUnknown: 'customerManagement.list.chip.invoiceUnknown',
  former: 'customerManagement.list.chip.former',
  memo: 'customerManagement.list.chip.memo',
  test: 'customerManagement.list.chip.test',
};

const CHIP_TIP: Partial<Record<NameChipKind, TranslationKey>> = {
  new: 'customerManagement.list.chipTip.new',
  corporate: 'customerManagement.list.chipTip.corporate',
  monthly: 'customerManagement.list.chipTip.monthly',
  sale: 'customerManagement.list.chipTip.sale',
  invoiceOk: 'customerManagement.list.chipTip.invoiceOk',
  invoiceUnknown: 'customerManagement.list.chipTip.invoiceUnknown',
  former: 'customerManagement.formerIdentity.title',
  memo: 'customerManagement.list.chipTip.memo',
  test: 'customerManagement.list.chipTip.test',
};

const CHIP_CLASS: Record<NameChipKind, string> = {
  new: 'bg-blue-600 text-white',
  corporate: 'border border-line text-content-secondary',
  monthly: 'accent-orange-bg accent-orange',
  sale: 'accent-orange-bg accent-orange',
  invoiceOk: 'accent-green-bg accent-green',
  invoiceUnknown: 'accent-red-bg accent-red',
  former: 'accent-purple-bg accent-purple',
  memo: 'bg-surface-alt text-content-secondary',
  test: 'bg-surface-alt text-content-secondary',
};

/** 名前の後ろの小札。hover で全文（月結の条件・番号・旧名・メモ） */
export function NameChips({ chips }: { chips: NameChip[] }) {
  const { t } = useI18n();
  if (chips.length === 0) return null;
  return (
    <>
      {chips.map((chip) => {
        const tip = [CHIP_TIP[chip.kind] ? t(CHIP_TIP[chip.kind]!) : '', chip.detail ?? ''].filter(Boolean).join('：');
        return (
          <span
            key={chip.kind}
            data-chip={chip.kind}
            title={tip}
            className={`system-caption ml-1 inline-flex shrink-0 items-center rounded px-1 py-px align-middle text-[10px] font-bold leading-4 ${CHIP_CLASS[chip.kind]}`}
          >
            {t(CHIP_KEY[chip.kind])}
          </span>
        );
      })}
    </>
  );
}

/** 「最近」: ○日前・1 年超は灰・取引なしは「—」。hover で日付 */
export function RecentCell({ label, date }: { label: RecentLabel; date?: string | null }) {
  const { t } = useI18n();
  if (label.kind === 'never') {
    return <span className="text-content-tertiary" title={t('customerManagement.list.recent.never')}>—</span>;
  }
  const title = date ? date.slice(0, 10).replace(/-/g, '/') : undefined;
  if (label.kind === 'today') {
    return <span className="text-sm font-medium text-content" title={title}>{t('customerManagement.list.recent.today')}</span>;
  }
  return (
    <span className={`text-sm tabular-nums ${label.old ? 'text-content-tertiary' : 'text-content-secondary'}`} title={title}
      data-old={label.old ? 'true' : undefined}>
      {t('customerManagement.list.recent.days', { days: label.days.toLocaleString() })}
    </span>
  );
}
