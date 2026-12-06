import type { ManagedOperator } from '../../api/operators';
import { useI18n } from '../../i18n/useI18n';
import { ROLE_LABEL_KEY, ROW_TAG_KEY, roleKind, type RoleKind, type RowTag } from '../../utils/operatorAdmin';

/**
 * 操作員管理の小さな札（裁定 305〔仮番〕・D 稿 ①）。判断は utils/operatorAdmin.ts、ここは色と形だけ。
 */

const ROLE_TONE: Record<RoleKind, string> = {
  admin: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  operator: 'bg-surface-badge text-content-secondary',
  emergency: 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900',
  retired: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
};

/** 役割の札。定幅（三語で最長の英語「Emergency lock」が 1 行に入る幅）—— 列が人ごとに揺れない */
export function RoleTag({ op }: { op: Pick<ManagedOperator, 'role' | 'emergencyLock'> }) {
  const { t } = useI18n();
  const kind = roleKind(op);
  return (
    <span data-testid="operator-role-tag" data-role-kind={kind}
      className={`inline-flex w-[7.5rem] shrink-0 items-center justify-center whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold ${ROLE_TONE[kind]}`}>
      {t(ROLE_LABEL_KEY[kind])}
    </span>
  );
}

const TAG_TONE: Record<RowTag, string> = {
  self: 'text-content-tertiary',
  special: 'rounded bg-neutral-900 px-1.5 py-0.5 font-semibold text-white dark:bg-white dark:text-neutral-900',
  test: 'rounded border border-line px-1.5 py-0.5 text-content-secondary',
  pwPending: 'rounded bg-amber-500/15 px-1.5 py-0.5 font-semibold text-amber-700 dark:text-amber-400',
};

export function RowTags({ tags }: { tags: readonly RowTag[] }) {
  const { t } = useI18n();
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {tags.map(tag => (
        <span key={tag} data-testid={tag === 'special' ? 'operator-special-badge' : `operator-tag-${tag}`}
          className={`shrink-0 whitespace-nowrap text-[11px] leading-tight ${TAG_TONE[tag]}`}>
          {t(ROW_TAG_KEY[tag])}
        </span>
      ))}
    </span>
  );
}

/** 有効／停止。停止は灰色（行も淡くして下へ並べる） */
export function StatusPill({ active }: { active: boolean }) {
  const { t } = useI18n();
  return active
    ? <span className="inline-flex items-center gap-1.5 text-xs text-content-secondary"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald-500" />{t('operators.status.active')}</span>
    : <span className="inline-flex items-center gap-1.5 text-xs text-content-tertiary"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-gray-400" />{t('operators.status.stopped')}</span>;
}

/** 締め出し中の人の「🔓 ロック解除」（大王 2026-11-16 ②）。出ても消えても周りは動かない（呼ぶ側が 96px の席を取る・111） */
export function UnlockButton({ opId, until, busy, onUnlock }: {
  opId: number;
  until: string;
  busy: boolean;
  onUnlock: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onUnlock}
      aria-busy={busy || undefined}
      title={t('operators.loginLock.until', { time: until })}
      data-testid={`operator-login-unlock-${opId}`}
      className="system-action inline-flex max-w-full items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-sans text-[11px] font-semibold accent-amber hover:bg-amber-500/20 max-md:min-h-touch"
    >
      <svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
      </svg>
      <span className="truncate">{t('operators.loginLock.unlock')}</span>
    </button>
  );
}
