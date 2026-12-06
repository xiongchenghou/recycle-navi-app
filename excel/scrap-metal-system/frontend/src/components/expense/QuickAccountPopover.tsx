import { useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { toast } from 'sonner';
import { expenseAccountApi } from '../../api/expenseAccounts';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import type { ExpenseAccountOption } from '../../types';
import {
  canSubmitQuickAccount,
  defaultMajorCategory,
  isQuickCreateNoResponse,
  QUICK_ACCOUNT_NAME_MAX,
  selectableMajorCategories,
} from '../../utils/quickAccount';
import { Button } from '../ui';
import ReservedSlot from '../ui/ReservedSlot';
import SelectField from '../ui/SelectField';

/**
 * 小口現金の入力条から、その場で科目を足す弾窓（V6・大王 2026-10-05 問答卡）。
 *
 * <p>既存の大分類を選び、名前だけ打つ。コードは自動・管理者の承認は要らない。作ったらそのまま選ばれ、
 * 金額と摘要は触らない（弾窓は入力条とは別の state）。<b>同名・同義の科目が既にあれば作らず、それを使う</b>
 * と知らせる（後端が判断。2026-08 の「記帳の場で科目を足さない」はこの裁定で置き換わった）。</p>
 *
 * <p>面板は body への portal・入力条の上に開く（入力条は画面の底に固定されるため。{@code AccountSelect} と同じ事情）。</p>
 */
export default function QuickAccountPopover({
  accounts,
  selectedAccountId,
  disabled,
  triggerClassName,
  onCreated,
  onBusyChange,
}: {
  accounts: readonly ExpenseAccountOption[];
  selectedAccountId: number | '';
  disabled?: boolean;
  triggerClassName?: string;
  /** 作った（または既存が返った）科目。呼び出し側が選択肢へ足して選ぶ */
  onCreated: (account: ExpenseAccountOption, created: boolean) => void;
  /** 科目の作成が通信中かどうか。呼び出し側が、通信中は支出の送信を止めるのに使う（途中で科目が差し替わらないように） */
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [major, setMajor] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState<{ bottom: number; left: number }>({ bottom: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const sending = useRef(false);

  const categories = useMemo(() => selectableMajorCategories(accounts), [accounts]);

  const openPanel = () => {
    if (disabled) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const pw = Math.min(380, window.innerWidth - 16);
      let left = rect.left;
      if (left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
      if (left < 8) left = 8;
      setPos({ bottom: window.innerHeight - rect.top + 6, left });
    }
    setName('');
    setError(null);
    setMajor(defaultMajorCategory(categories, accounts, selectedAccountId));
    setOpen(true);
  };

  useEffect(() => { if (open) nameRef.current?.focus(); }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current && !panelRef.current.contains(target) && !busy) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, busy]);

  const submit = async () => {
    if (sending.current || !canSubmitQuickAccount(name, major)) return;
    sending.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    try {
      const res = await expenseAccountApi.quickCreate({ name: name.trim(), majorCategory: major });
      const { account, created } = res.data;
      toast.success(created
        ? t('quickAccount.toast.created', { name: account.name, code: account.code })
        : t('quickAccount.toast.reused', { name: account.name, major: account.majorCategory }));
      setOpen(false);
      onCreated(account, created);
    } catch (e) {
      // 応答が無いときは出口を出す（busy は finally で必ず解け、入力はそのまま残る）
      setError(isQuickCreateNoResponse(e) ? t('quickAccount.error.noResponse') : getApiErrorMessage(e, t('quickAccount.error.create')));
    } finally {
      sending.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openPanel())}
        className={triggerClassName}
      >
        {t('quickAccount.trigger')}
      </button>
      {open && ReactDOM.createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={t('quickAccount.title')}
          className="fixed z-[9999] w-[min(92vw,380px)] rounded-xl border border-line bg-surface p-4 shadow-2xl"
          style={{ bottom: pos.bottom, left: pos.left }}
          onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); setOpen(false); } }}
        >
          <h4 className="mb-3 text-sm font-bold text-content">{t('quickAccount.title')}</h4>
          <label htmlFor="quick-account-major" className="system-label mb-1 block text-xs font-medium text-content-secondary">
            {t('quickAccount.major')}
          </label>
          <SelectField
            id="quick-account-major"
            value={major}
            disabled={busy}
            onChange={(e) => setMajor(e.target.value)}
            className="system-field mb-3 min-h-11 w-full rounded-lg border border-line bg-surface-input px-3 text-sm text-content"
          >
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </SelectField>
          <label htmlFor="quick-account-name" className="system-label mb-1 block text-xs font-medium text-content-secondary">
            {t('quickAccount.name')}
          </label>
          <input
            id="quick-account-name"
            ref={nameRef}
            type="text"
            value={name}
            maxLength={QUICK_ACCOUNT_NAME_MAX}
            disabled={busy}
            onChange={(e) => { setName(e.target.value); setError(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
            className="system-field mb-2 min-h-11 w-full rounded-lg border border-line bg-surface-input px-3 text-sm text-content"
          />
          <p className="mb-3 text-[11px] leading-relaxed text-content-tertiary">{t('quickAccount.help')}</p>
          <ReservedSlot heightClass="h-8">{error && <p data-no-jump="reserved" role="alert" className="mb-3 text-xs font-semibold text-red-700 dark:text-red-300">{error}</p>}</ReservedSlot>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>{t('quickAccount.cancel')}</Button>
            <Button variant="primary" disabled={busy || !canSubmitQuickAccount(name, major)} onClick={() => { void submit(); }}>
              {t(busy ? 'quickAccount.creating' : 'quickAccount.create')}
            </Button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
