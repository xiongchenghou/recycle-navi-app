import { useAuthStore } from '../../stores/useAuthStore';
import { useI18n } from '../../i18n/useI18n';

export type CashCommandOperatorIdentity = {
  operatorId: number | null;
  operatorName: string;
  hasKnownOperator: boolean;
};

export function useCashCommandOperatorIdentity(): CashCommandOperatorIdentity {
  const operatorId = useAuthStore((state) => state.operatorId);
  const rawOperatorName = useAuthStore((state) => state.operatorName);
  const operatorName = rawOperatorName?.trim() ?? '';
  const hasKnownOperator = Number.isInteger(operatorId)
    && (operatorId ?? 0) > 0
    && operatorName !== '';

  return { operatorId, operatorName, hasKnownOperator };
}

type CashCommandOperatorNoticeProps = {
  operatorName: string;
  hasKnownOperator: boolean;
};

export default function CashCommandOperatorNotice({
  operatorName,
  hasKnownOperator,
}: CashCommandOperatorNoticeProps) {
  const { t } = useI18n();
  return (
    <div
      role={hasKnownOperator ? undefined : 'alert'}
      className={`rounded-xl border p-4 text-sm leading-relaxed ${
        hasKnownOperator
          ? 'border-line bg-surface-alt text-content-secondary'
          : 'accent-red-border accent-red-bg accent-red'
      }`}
    >
      <p className="font-bold text-content">
        {t('cashDialog.operatorNotice.loginLabel', { name: hasKnownOperator ? operatorName : t('cashDialog.operatorNotice.unknown') })}
      </p>
      <p className="mt-1">
        {t('cashDialog.operatorNotice.auditWarning')}
      </p>
    </div>
  );
}
