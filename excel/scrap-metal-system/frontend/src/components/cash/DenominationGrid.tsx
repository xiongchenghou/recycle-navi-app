import { DENOMINATIONS, parseSheets, amountOfSheets, type DenominationKey, type SheetInput } from '../../utils/denominations';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { useI18n } from '../../i18n/useI18n';

/**
 * 金種ごとに枚数を入れるグリッド。入金タブと精算タブの共用。
 *
 * <p>同じ「金を数える」動作なのに、入金は 束/バラ の 2 欄、精算は枚数 1 欄と
 * 2 つの流儀が同居していた。部品を 1 つにして、それが構造的に起きないようにする。</p>
 *
 * <p><b>入力は枚数だけ。</b>89 枚を「0束89枚」と言い換えさせない。
 * 束は打った枚数の隣に薄く出すだけ（読めるが、計算させない）。</p>
 *
 * <p>キーボードは Enter/↓ で次の金種、Shift+Enter/↑ で前。最後の欄からは
 * onLastFieldNext（備考など）へ抜ける — 押しても何も起きない状態を作らない。</p>
 */

// Kept as a compatibility prop; input focus is shared across the system.
export type GridAccent = 'emerald' | 'purple';

interface Props {
  value: SheetInput;
  onChange: (key: DenominationKey, raw: string) => void;
  /**
   * ± の増減。<b>差分で渡す</b> — ここで新しい値を計算して onChange に流すと、
   * 素早く連打したとき props がまだ前の値のままで、3 回押しても 1 回分しか増えない。
   * 加算は呼び出し側の関数型更新（setState(prev => …)）に任せる。
   */
  onStep: (key: DenominationKey, delta: number) => void;
  accent: GridAccent;
  /** 帯封の換算（235 → 2束35枚）を出すか。入金は true / 精算は現物を数える作業なので false */
  showBundleHint?: boolean;
  /** 紙幣・硬貨の 2 段組にするか（広い画面の入金タブ）。精算は 1 段 */
  twoColumns?: boolean;
  disabled?: boolean;
  /** 最後の金種で Enter を押したときの行き先 */
  onLastFieldNext?: () => void;
}

export default function DenominationGrid({
  value,
  onChange,
  onStep,
  showBundleHint = false,
  twoColumns = false,
  disabled = false,
  onLastFieldNext,
}: Props) {
  const { t, locale } = useI18n();
  const fmtYen = (n: number) => `¥${n.toLocaleString(locale)}`;
  const denominationLabel = (key: DenominationKey) => t(`cashDialog.denom.${key.slice(3)}` as 'cashDialog.denom.10000');
  const describeBundle = (kind: 'bill' | 'coin', bundleSize: number, sheets: number) => {
    if (!sheets || sheets <= 0) return '';
    const bundles = Math.floor(sheets / bundleSize);
    const loose = sheets % bundleSize;
    if (bundles > 0 && loose > 0) {
      return t(kind === 'bill' ? 'cashDenom.billAndPieces' : 'cashDenom.coinAndPieces', { bundles, pieces: loose });
    }
    if (bundles > 0) return t(kind === 'bill' ? 'cashDenom.billBundle' : 'cashDenom.coinBundle', { count: bundles });
    return t('cashDenom.pieces', { count: loose });
  };
  // Enter/↑↓ は「次の金種／前の金種」。走査は data-denom-input 属性で行う —
  // input[inputmode] だと、行に数値入力を 1 つ足しただけで順序が壊れる
  const nav = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (e.nativeEvent.isComposing) return;
    e.preventDefault();
    const all = Array.from(
      e.currentTarget.closest('[data-denom-grid]')
        ?.querySelectorAll<HTMLInputElement>('input[data-denom-input]') ?? []
    );
    const i = all.indexOf(e.currentTarget);
    const back = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey);
    const next = all[i + (back ? -1 : 1)];
    if (next) {
      next.focus();
      next.select();
      return;
    }
    // 最後（または最初）の欄。Enter で前へ進む向きのときだけ外へ抜ける
    if (!back) onLastFieldNext?.();
  };

  const row = (d: typeof DENOMINATIONS[number]) => {
    const sheets = parseSheets(value[d.key]);
    const sub = amountOfSheets(d, value[d.key]);
    const bundleText = showBundleHint ? describeBundle(d.kind, d.bundleSize, sheets) : '';
    // ボタンは「束/棒」の単位名だけ。数字を書くと 10 行 × ±100/±50 が並び、
    // 画面じゅう数字だらけで肝心の枚数・金額が埋もれる（大王指摘 2026-08-07）。
    // 何枚なのかは列見出しで一度だけ言う（紙幣: 1束=100枚 / 硬貨: 1棒=50枚）
    const step = d.bundleSize;
    const unit = t(d.kind === 'bill' ? 'cashDenom.bundle' : 'cashDenom.roll');
    const label = denominationLabel(d.key);

    return (
      <div key={d.key} className="flex items-center gap-1.5 px-3 py-1.5">
        <span className="system-caption w-16 shrink-0 text-xs font-medium text-content">{label}</span>

        <button
          type="button"
          tabIndex={-1}
          disabled={disabled || sheets === 0}
          aria-label={t('cashDenom.decrease', { label, count: step })}
          onClick={() => onStep(d.key, -step)}
          className="system-action system-number w-11 h-9 max-md:min-w-touch max-md:min-h-touch sm:w-10 sm:h-8 shrink-0 flex items-center justify-center rounded-lg
            text-[11px] font-semibold tabular-nums border border-line bg-surface-card
            text-content-secondary hover:bg-surface-hover active:bg-surface-alt
            disabled:opacity-30 disabled:cursor-not-allowed transition-colors select-none"
        >
          −{unit}
        </button>

        <input
          type="text"
          inputMode="numeric"
          data-denom-input
          aria-label={t('cashDialog.count.piecesAria', { label })}
          placeholder="0"
          disabled={disabled}
          value={value[d.key]}
          onChange={(e) => onChange(d.key, toHalfWidthNum(e.target.value).replace(/[^0-9]/g, ''))}
          onKeyDown={nav}
          className={`system-field system-number w-16 shrink-0 border border-line rounded-md px-2 max-md:min-h-touch text-base md:py-1.5 md:text-sm text-right
            tabular-nums bg-surface-input text-content  disabled:bg-surface-alt
            disabled:cursor-not-allowed`}
        />

        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label={t('cashDenom.increase', { label, count: step })}
          onClick={() => onStep(d.key, step)}
          className="system-action system-number w-11 h-9 max-md:min-w-touch max-md:min-h-touch sm:w-10 sm:h-8 shrink-0 flex items-center justify-center rounded-lg
            text-[11px] font-semibold tabular-nums border border-line bg-surface-card
            text-content-secondary hover:bg-surface-hover active:bg-surface-alt
            disabled:opacity-30 disabled:cursor-not-allowed transition-colors select-none"
        >
          ＋{unit}
        </button>

        <span className="ml-auto text-right min-w-0">
          <span className={`system-number block text-sm tabular-nums ${sub > 0 ? 'text-content font-semibold' : 'text-content-tertiary'}`}>
            {sub > 0 ? fmtYen(sub) : '—'}
          </span>
          {bundleText && (
            <span className="system-caption system-number block text-[10px] leading-tight text-content-tertiary tabular-nums">
              {bundleText}
            </span>
          )}
        </span>
      </div>
    );
  };

  if (!twoColumns) {
    return (
      <div className="divide-y divide-line" data-denom-grid>
        {DENOMINATIONS.map(row)}
      </div>
    );
  }

  // 紙幣・硬貨で切るのは、束の単位が 100 と 50 で違うから見出しで一度に説明でき、
  // 各行に 10 回繰り返していた「束（100枚）」の但し書きを全部消せるため。
  const bills = DENOMINATIONS.filter((d) => d.kind === 'bill');
  const coins = DENOMINATIONS.filter((d) => d.kind === 'coin');

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 sm:divide-x divide-line" data-denom-grid>
      <div>
        <div className="system-caption px-3 py-1.5 text-[10px] font-semibold text-content-secondary bg-surface-alt border-b border-line">
          {t('cashDenom.billsHeading')}
        </div>
        <div className="divide-y divide-line">{bills.map(row)}</div>
      </div>
      <div className="border-t sm:border-t-0 border-line">
        <div className="system-caption px-3 py-1.5 text-[10px] font-semibold text-content-secondary bg-surface-alt border-b border-line">
          {t('cashDenom.coinsHeading')}
        </div>
        <div className="divide-y divide-line">{coins.map(row)}</div>
      </div>
    </div>
  );
}
