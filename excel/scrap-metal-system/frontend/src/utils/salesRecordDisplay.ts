/** Read-only formatting for recorded item quantities. No unit or tax conversion. */
export function salesQuantity(value: number | null | undefined, unit: string | null | undefined, locale: string): string {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const number = Number(value).toLocaleString(locale, { maximumFractionDigits: 2 });
  if (Number(value) === 0) return number;
  return `${number} ${unit?.trim() || 'kg'}`;
}

export function salesPrice(value: number | null, unit: string | null | undefined, locale: string): string {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return `¥${Number(value).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/${unit?.trim() || 'kg'}`;
}

export function salesDate(value: string | null | undefined, locale: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString(locale, { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' });
}
