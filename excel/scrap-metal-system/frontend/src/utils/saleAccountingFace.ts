import type { SaleRecordState } from '../types';
import { SALE_RECORD_CONFIRMED_LABEL } from './slipStatusLabels';

interface Source {
  slipType?: string | null;
  slipStatus?: string | null;
  saleRecordState?: SaleRecordState;
  saleConfirmedAt?: string | null;
}

export interface SaleAccountingFace {
  label: string;
  /** Keep printing visible alongside accounting; saved/dirty labels stay with their existing owner. */
  printedLabel: string | null;
}

/** Display only: accounting can precede printing and must never change edit/lock policy. */
export function saleAccountingFace(source: Source): SaleAccountingFace | null {
  if (source.slipType !== 'SALE' || source.slipStatus === 'VOID') return null;
  const confirmed = source.saleRecordState !== undefined
    ? source.saleRecordState === 'confirmed'
    : Boolean(source.saleConfirmedAt);
  if (!confirmed) return null;
  return {
    label: SALE_RECORD_CONFIRMED_LABEL,
    printedLabel: source.slipStatus === 'PRINTED' ? '印刷済' : null,
  };
}
