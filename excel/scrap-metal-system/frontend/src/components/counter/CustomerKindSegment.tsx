import { useI18n } from '../../i18n/useI18n';
import type { CustomerKind } from '../../utils/customerKind';
import type { CounterKindHint } from '../../utils/counterCustomerKind';

/**
 * 開単の「個人｜法人｜その他」（大王 2026-10-14 草稿批准）。「OCR へ渡す」の<b>上の空き行</b>（26px）に置き、区の高さを変えない。
 *
 * <p>何が既定で選ばれ、渡せるかは `utils/counterCustomerKind.ts` が決める（JSX に条件を書かない）。
 * ここは見せることと、押された区分を返すことだけ。</p>
 */
const ORDER: readonly CustomerKind[] = ['INDIVIDUAL', 'CORPORATE', 'SOLE_PROPRIETOR'];

export default function CustomerKindSegment({ value, hint, disabled, onChange, part = 'both', children }: {
  /** 実際に使う区分。主档の読み込み中は null（どれも点けない） */
  value: CustomerKind | null;
  hint: CounterKindHint | null;
  /** 受付が OCR を押さえている間は変えさせない（送った後に区分だけ変わるのを防ぐ）。取消・収下で手を離したら戻す */
  disabled?: boolean;
  onChange: (kind: CustomerKind) => void;
  /**
   * 開単の客区（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN）: 切替は「顧客名」の見出しの直後（toggle）、
   * 「法人ですか？」等の提示は「OCR へ渡す」の上の行に残す（hint・高さ 26px のまま）。both は従来の 1 か所の形
   */
  part?: 'both' | 'toggle' | 'hint';
  /** hint の行に並べる小札（会社名義の車 🚚）。提示の後ろ */
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const toggle = (
      <div role="radiogroup" aria-label={t('counterKind.label')} data-testid={part === 'toggle' ? 'customer-kind' : undefined}
        className={`${part === 'toggle' ? 'slip-kind-toggle ' : ''}inline-flex shrink-0 overflow-hidden rounded-md border border-line bg-surface-card`}>
        {ORDER.map(kind => (
          <button key={kind} type="button" role="radio" aria-checked={value === kind} disabled={disabled}
            data-testid={`customer-kind-${kind}`}
            title={disabled ? t('counterKind.locked') : kind === 'SOLE_PROPRIETOR' ? t('counterKind.SOLE_PROPRIETOR.title') : t(`counterKind.${kind}`)}
            onClick={() => onChange(kind)}
            className={`h-6 border-r border-line px-2.5 text-xs font-semibold last:border-r-0 disabled:cursor-not-allowed
              ${value === kind ? 'bg-[#0071e3] text-white' : 'text-content-secondary hover:bg-surface-hover disabled:opacity-50 disabled:hover:bg-transparent'}`}>
            {/* 開単の見出し行が狭い（1280 幅）ときだけ 個｜法｜他（#1257 意見③・大王 2026-11-01 問答卡）。出し分けは entry-compact.css の container query */}
            {part === 'toggle'
              ? <><span className="badge-label__full">{t(`counterKind.${kind}`)}</span><span className="badge-label__short" aria-hidden="true">{t(`counterKind.${kind}.short`)}</span></>
              : t(`counterKind.${kind}`)}
          </button>
        ))}
      </div>
  );
  if (part === 'toggle') return toggle;
  const hintNode = hint === 'maybeCorporate' ? (
        /* 注意の字と釦を 1 つに合成（区は 300px 固定で、日・英は字と釦を並べると切れた・大王 2026-10-18 夜）。px-1.5: 英語は px-2 だと区の右端ちょうど（T 実測・余り 0）で、柜台の Windows の字幅の揺れに備えて 4px 空ける */
        <button type="button" data-testid="customer-kind-make-corporate" disabled={disabled}
          title={t('counterKind.maybeCorporateHint')} onClick={() => onChange('CORPORATE')}
          className="h-5 shrink-0 whitespace-nowrap rounded border border-amber-400 bg-amber-50 px-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-500/60 dark:bg-amber-900/30 dark:text-amber-200 dark:hover:bg-amber-900/50">
          {t('counterKind.maybeCorporate')}
        </button>
      ) : hint && (
        <span data-no-jump="replace" data-testid="customer-kind-hint" data-hint={hint}
          title={t(hint === 'corporateNeedsName' ? 'counterKind.corporateNeedsNameHint' : 'counterKind.corporateNoMarkHint')}
          className={`min-w-0 truncate text-xs font-bold ${hint === 'corporateNeedsName' ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-300'}`}>
          {t(hint === 'corporateNeedsName' ? 'counterKind.corporateNeedsName' : 'counterKind.corporateNoMark')}
        </span>
      );
  if (part === 'hint') {
    return (
      <div className="entry-zone-c__kind flex min-w-0 items-center gap-2" data-testid="customer-kind-hints">
        {hintNode}
        {children}
      </div>
    );
  }
  return (
    <div className="entry-zone-c__kind flex min-w-0 items-center gap-2" data-testid="customer-kind">
      {toggle}
      {hintNode}
      {children}
    </div>
  );
}
