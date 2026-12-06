import { useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import AccountPickerPanel from './AccountPickerPanel';
import { useI18n } from '../../i18n/useI18n';

/**
 * 科目セレクトが必要とする最小限の形。
 *
 * <p>経費科目管理ページは全項目を持つ {@code ExpenseAccount} を、
 * 小口現金ページは選択肢用に絞った 4 項目だけを渡す。
 * 共通なのはこの 4 つ（＋無効表示のための任意の isActive）。</p>
 */
export interface AccountOption {
  id: number;
  code: string;
  name: string;
  majorCategory: string;
  /** 管理画面だけが渡す。省略時は有効扱い */
  isActive?: boolean;
}

export interface AccountGroup {
  majorCategory: string;
  accounts: AccountOption[];
}

/**
 * 大分類ごとに束ねる。<b>並べ替えはしない</b> — 後端が正典順
 * （大分類の最小 sort_order → 科目の sort_order → code）で返しているので、
 * 前端で並べ直すと二つの順序規則が並存して食い違いの元になる。
 * ここでやるのは「出てきた順に大分類でまとめる」だけ。
 */
export function groupPreservingOrder(accounts: AccountOption[]): AccountGroup[] {
  const groups: AccountGroup[] = [];
  const index = new Map<string, AccountGroup>();
  for (const a of accounts) {
    const key = a.majorCategory?.trim() ? a.majorCategory.trim() : 'その他';
    let g = index.get(key);
    if (!g) {
      g = { majorCategory: key, accounts: [] };
      index.set(key, g);
      groups.push(g);
    }
    g.accounts.push(a);
  }
  return groups;
}

/**
 * パネルの寸法（定位の翻転計算に使う）。
 * 高さは `AccountPickerPanel` の `max-h-[70vh]` が上限なので、<b>見積もりも 70vh で取る</b>。
 * 固定値 480 のままだと、27 科目が並ぶ実寸（70vh＝945px の画面で 661px）より小さく見積もり、
 * 画面の底に置いた入力条（小口現金 V6）の上へ開いたとき、面板の下が入力条に被って画面外へ出る。
 */
const PANEL_W = 640;
const PANEL_MAX_VH = 0.7;

/**
 * 経費科目を選ぶピッカー。<b>商品選択(ProductSelector)風のポップアップ</b>。
 *
 * <p>元は原生 select + optgroup だったが、大王の要望(2026-08-07)で
 * 「分類カード + 検索 + 鍵盤導航」の面板に置き換えた — 27 科目を一望して
 * 大きいクリック面積で速く選ぶため。<b>props 签名は select 時代と不変</b>なので、
 * 6 つの使用点(小口現金 3 + 経費科目管理 3)は無改動でこの UI になる。</p>
 *
 * <p>面板は document.body への portal — 使用点のうち 2 つは親に
 * overflow-x-auto が居るため、その場の絶対定位では裁ち切られる
 * (MiniRegionPicker が portal である理由と同じ)。定位は
 * MiniRegionPicker の「右/下の越界で翻転」算法を踏襲。</p>
 *
 * <p>コード付き表示の理由(select 時代からの引き継ぎ): 似た名前の科目
 * (飲料代 / 昼食・飲料代、手数料 / 行政手数料)を名前だけで平積みすると
 * 一段ずれて選んでも気づけない。</p>
 */
export default function AccountSelect({
  accounts,
  value,
  onChange,
  ariaLabel,
  className = '',
  disabled,
  placeholder,
  // 既定は経費科目管理ページが元から使っていた形。min-h-[44px] は指で押す前提の高さで、
  // 抽出のついでに縮めない（小さい画面でこの一覧を触るのは現場の人）
  inputClass = 'w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content ' +
    'focus:ring-2 focus:ring-blue-500 outline-none min-h-[44px]',
}: {
  accounts: AccountOption[];
  value: number | '';
  onChange: (v: number | '') => void;
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
  inputClass?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  /** 下へ開くときは top、上へ開くときは bottom（トリガーの上辺に貼る＝実寸が見積もりと違っても被らない） */
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // 無効科目は選ばせない。ただし現在選択中の科目だけは残す
  // — 選択値だけが残って表示が空になるのを防ぐため
  const visible = useMemo(
    () => accounts.filter((a) => a.isActive !== false || a.id === value),
    [accounts, value]
  );

  const selected = useMemo(
    () => (value === '' ? null : (accounts.find((a) => a.id === value) ?? null)),
    [accounts, value]
  );

  const openPanel = () => {
    if (disabled) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      // MiniRegionPicker と同じ翻転定位: まず下、入らなければ上。左右は端に寄せる
      const pw = Math.min(PANEL_W, window.innerWidth - 16);
      const ph = Math.min(Math.round(window.innerHeight * PANEL_MAX_VH), window.innerHeight - 16);
      let left = rect.left;
      let top = rect.bottom + 4;
      if (left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
      if (left < 8) left = 8;
      if (top + ph > window.innerHeight - 8) {
        if (rect.top - ph - 4 >= 8) {
          // 上に収まる: トリガーの上辺へ下端を貼る。面板が見積もりより低くても、離れて浮かない
          setPos({ bottom: window.innerHeight - rect.top + 4, left });
          setOpen(true);
          return;
        }
        top = 8; // 上にも収まらない: 画面の上端へ寄せる（従来どおり）
      }
      setPos({ top, left });
    }
    setOpen(true);
  };

  // 外点関閉(trigger と面板の中は除外)
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t)) return;
      if (panelRef.current && !panelRef.current.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openPanel())}
        className={`${inputClass} ${className} flex items-center justify-between gap-2 text-left disabled:opacity-50 disabled:cursor-not-allowed`}
      >
        <span className={selected ? 'text-content truncate' : 'text-content-tertiary truncate'}>
          {selected ? (
            <>
              <span className="font-mono text-xs text-content-tertiary mr-1.5">
                {selected.code}
              </span>
              {selected.name}
              {selected.isActive === false ? t('accountPicker.inactiveSuffix') : ''}
            </>
          ) : (
            placeholder ?? t('accountPicker.placeholder')
          )}
        </span>
        <svg
          className="w-3.5 h-3.5 text-content-tertiary shrink-0"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open &&
        ReactDOM.createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={ariaLabel}
            className="fixed z-[9999] w-[min(92vw,640px)] bg-surface rounded-xl shadow-2xl border border-line overflow-hidden"
            style={{ top: pos.top, bottom: pos.bottom, left: pos.left }}
          >
            <AccountPickerPanel
              accounts={visible}
              value={value}
              onSelect={(id) => {
                setOpen(false);
                onChange(id);
              }}
              onClose={() => setOpen(false)}
            />
          </div>,
          document.body
        )}
    </>
  );
}
