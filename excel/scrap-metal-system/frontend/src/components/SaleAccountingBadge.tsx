import type { SaleAccountingFace } from '../utils/saleAccountingFace';

/** Accounting is separate from document saving, printing and receipt of money. */
export default function SaleAccountingBadge({ face, label }: { face: SaleAccountingFace | null; label?: string }) {
  if (!face) return null;
  return <span data-sale-record-state="confirmed"
    className="sale-accounting-badge inline-flex shrink-0 items-center whitespace-nowrap text-[13px] font-medium text-green-700 dark:text-green-300">
    {label ?? face.label}
  </span>;
}
