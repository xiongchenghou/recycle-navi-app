interface Props {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  /** 見える文言と結ぶとき（`<label htmlFor>` の代わり） */
  ariaLabelledBy?: string;
  id?: string;
  disabled?: boolean;
  testId?: string;
}

/**
 * 原生 checkbox の置き換え（/evolve v1 F1）。オン／オフの設定は全部これで揃える。
 * 大きさは常に同じ（切り替えても周りを動かさない・裁定 111）。
 */
export default function Switch({ checked, onChange, ariaLabel, ariaLabelledBy, id, disabled, testId }: Props) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 flex-none items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 disabled:cursor-not-allowed disabled:opacity-50 ${checked ? 'bg-emerald-600' : 'bg-gray-300 dark:bg-gray-600'}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[22px]' : 'translate-x-[2px]'}`}
      />
    </button>
  );
}
