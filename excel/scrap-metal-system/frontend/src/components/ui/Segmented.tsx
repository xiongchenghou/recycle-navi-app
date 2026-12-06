export interface SegmentedOption<V extends string | number> {
  value: V;
  label: string;
}

interface Props<V extends string | number> {
  value: V;
  options: readonly SegmentedOption<V>[];
  onChange: (value: V) => void;
  ariaLabel: string;
  disabled?: boolean;
  testId?: string;
  /** 録画の再生のような常に暗い面の上で使う */
  dark?: boolean;
  /** 手機（md 未満）だけ押す的を 48px にする（タッチターゲット規則）。PC は今までの 28px のまま */
  touch?: boolean;
}

/**
 * 選べる数が少ない（〜5）ときの原生 `<select>` の置き換え（/evolve v1 F1）。一押しで選べて、今の値が常に見える。
 * 手本は `cashDaily/CashViewSwitch`。幅は選んでも変わらない（裁定 111）。
 */
export default function Segmented<V extends string | number>({
  value, options, onChange, ariaLabel, disabled, testId, dark, touch,
}: Props<V>) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} data-testid={testId}
      className={`inline-flex flex-none rounded-lg p-[3px] ${dark ? 'bg-gray-800' : 'bg-surface-alt'}`}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <button key={String(o.value)} type="button" role="radio" aria-checked={on} disabled={disabled}
            data-testid={testId ? `${testId}-${o.value}` : undefined}
            onClick={() => { if (!on) onChange(o.value); }}
            className={`h-7 ${touch ? 'max-md:h-auto max-md:min-h-touch max-md:min-w-touch ' : ''}min-w-[2.75rem] rounded-md px-2.5 text-xs font-semibold tabular-nums disabled:opacity-50 ${on
              ? (dark ? 'bg-gray-600 text-white' : 'bg-surface-card text-content shadow-sm ring-1 ring-black/5 dark:ring-white/20')
              : (dark ? 'text-gray-300 hover:text-white' : 'text-content-secondary hover:text-content')}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
