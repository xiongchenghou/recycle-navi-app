import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import { useAuthStore } from '../../stores/useAuthStore';
import { honninEntryFor, honninEntryPath } from '../../utils/honninSearch';

/**
 * 「この人の本人確認書」—— 取引履歴の伝票詳細・顧客詳細から法定台帳の「探して選ぶ」へ飛ぶ入口（大王 2026-11-21）。
 * 出すかどうかは `honninEntryFor`（管理者だけ・ここに条件を書かない）。役割は開いている間に変わらないので、
 * 最初の描画から在るか無いかが決まり、後から差し込まれない（裁定 111）。
 *
 * <p>`guard` は宿主の「未保存の入力があります」の門（顧客詳細の `requestLeave`）。
 * 素の Link にすると門を素通りして書きかけを黙って捨てる。</p>
 */
export default function HonninEntryLink({ target, guard, className }: {
  target: { slipNo?: number | null } | { customerId?: number | null };
  guard?: (go: () => void) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.role);
  const entry = honninEntryFor(role, target);
  if (!entry) return null;
  const go = () => navigate(honninEntryPath(entry));
  return (
    <button type="button" data-testid="honnin-entry-link" onClick={() => (guard ? guard(go) : go())}
      className={className ?? 'system-action inline-flex h-11 max-md:min-h-touch items-center rounded-lg border border-line px-4 text-sm font-medium text-content-secondary hover:bg-surface-hover transition-colors'}>
      {t('honninSearch.entry.link')}
    </button>
  );
}
