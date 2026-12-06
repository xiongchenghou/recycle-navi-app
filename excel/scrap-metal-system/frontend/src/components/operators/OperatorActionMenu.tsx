import { useCallback, useRef, useState } from 'react';
import type { ManagedOperator } from '../../api/operators';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import AnchoredOverlay from '../common/AnchoredOverlay';
import { ACTION_LABEL_KEY, actionPlan, isDangerAction, type OperatorAction } from '../../utils/operatorAdmin';

/**
 * 行の「⋯」菜单（D 稿 ①・改 2）。出す操作は actionPlan だけが決める。
 * 押せない物は灰色にせず並べない。特別アカウントを別の人が開いたときは「詳細を開く」と理由の一行だけ。
 */
export default function OperatorActionMenu({ op, myId, onAction, touch = false }: {
  op: ManagedOperator;
  myId: number | null;
  onAction: (action: OperatorAction) => void;
  /** 手機のカード（48px の的） */
  touch?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const getAnchor = useCallback(() => anchorRef.current, []);
  useLayer(`operator-menu-${op.id}`, open);
  const plan = actionPlan(op, myId);
  const safe = plan.actions.filter(a => !isDangerAction(a));
  const danger = plan.actions.filter(isDangerAction);

  const pick = (a: OperatorAction) => {
    setOpen(false);
    onAction(a);
  };

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('operators.menu.aria', { name: op.name })}
        data-testid={`operator-menu-${op.id}`}
        onClick={() => setOpen(o => !o)}
        className={`system-action inline-flex items-center justify-center rounded-lg text-content-secondary hover:bg-surface-hover ${touch ? 'h-12 w-12' : 'h-8 w-8'}`}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      {open && (
        <AnchoredOverlay getAnchor={getAnchor} width={260} maxHeight={360} align="end" backdrop focusOnOpen
          label={t('operators.menu.aria', { name: op.name })}
          onDismiss={() => setOpen(false)}
          className="rounded-xl border border-line bg-surface-card p-1 shadow-xl">
          <div role="menu" data-testid={`operator-menu-panel-${op.id}`}>
            {safe.map(a => (
              <MenuItem key={a} label={t(ACTION_LABEL_KEY[a])} onClick={() => pick(a)} testId={`operator-menu-item-${a}`} />
            ))}
            {plan.reasonKey && (
              <p data-no-jump="initial" className="px-3 pb-2 pt-1 text-xs leading-relaxed text-content-tertiary" data-testid="operator-menu-reason">
                {t('operators.special.menuNote')}
              </p>
            )}
            {danger.length > 0 && <div role="separator" className="my-1 border-t border-line" />}
            {danger.map(a => (
              <MenuItem key={a} label={t(ACTION_LABEL_KEY[a])} danger onClick={() => pick(a)} testId={`operator-menu-item-${a}`} />
            ))}
          </div>
        </AnchoredOverlay>
      )}
    </>
  );
}

function MenuItem({ label, onClick, danger = false, testId }: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  testId: string;
}) {
  return (
    <button type="button" role="menuitem" onClick={onClick} data-testid={testId}
      className={`flex w-full items-center rounded-lg px-3 py-2 text-left text-sm max-md:min-h-touch hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-none ${danger ? 'accent-red' : 'text-content'}`}>
      {label}
    </button>
  );
}
