import type {
  InvoiceRegistrationVerificationSource,
  InvoiceRegistrationVerificationStatus,
} from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { Badge } from '../ui';

interface Props {
  status?: InvoiceRegistrationVerificationStatus;
  verifiedAt?: string | null;
  source?: InvoiceRegistrationVerificationSource | null;
  compact?: boolean;
  /** 顧客の区分。個人事業主（明示）は国税庁に無くても申告どおり刷る（裁定 158〔仮番〕） */
  customerKind?: string | null;
}

export default function InvoiceVerificationBadge({ status, verifiedAt, source, compact = false, customerKind }: Props) {
  const { t } = useI18n();
  const effective = status ?? 'UNVERIFIED';
  const label = effective === 'VERIFIED_REGISTERED'
    ? t('invoiceVerification.registered')
    : effective === 'VERIFIED_NOT_FOUND'
      ? t(customerKind === 'SOLE_PROPRIETOR' ? 'invoiceVerification.notFoundSoleProprietor' : 'invoiceVerification.notFound')
      : t('invoiceVerification.unverified');
  const sourceLabel = source === 'NTA_API'
    ? t('invoiceVerification.source.nta')
    : source === 'MANUAL'
      ? t('invoiceVerification.source.manual')
      : '';
  const title = [sourceLabel, verifiedAt ? new Date(verifiedAt).toLocaleString() : ''].filter(Boolean).join(' · ');

  return (
    <Badge
      // 国税庁に登録なし（VERIFIED_NOT_FOUND）は橙: 「伝票には印刷しません」を見落とさせない（大王 2026-10-23）
      variant={effective === 'VERIFIED_REGISTERED' ? 'emerald' : effective === 'UNVERIFIED' ? 'amber' : 'orange'}
      size="sm"
      title={title || undefined}
    >
      {compact && effective === 'VERIFIED_REGISTERED' ? '✓ ' : ''}{label}
    </Badge>
  );
}
