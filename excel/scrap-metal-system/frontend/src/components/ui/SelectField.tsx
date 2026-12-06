import { Children, Fragment, isValidElement, type KeyboardEvent, type ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';
import SelectMenu, { type SelectMenuOption } from './SelectMenu';

/** 原生 select の onChange と同じ読み方（e.target.value）で値を渡す */
export interface SelectFieldChange {
  target: { value: string };
  currentTarget: { value: string };
}

interface OptionProps {
  value?: string | number | readonly string[];
  disabled?: boolean;
  hidden?: boolean;
  children?: ReactNode;
  'data-search'?: string;
}

interface SelectFieldProps {
  value: string | number | null | undefined;
  onChange: (e: SelectFieldChange) => void;
  /** 中身は原生と同じ `<option>`（map・条件・Fragment 可）。描かずに読むだけ */
  children: ReactNode;
  id?: string;
  disabled?: boolean;
  title?: string;
  className?: string;
  placeholder?: string;
  /** 「選んだら実行」の釦（字は placeholder のまま・印なし） */
  action?: boolean;
  onKeyDown?: (e: KeyboardEvent<HTMLButtonElement>) => void;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'data-testid'?: string;
}

function textOf(node: ReactNode): string {
  return Children.toArray(node).map(n => (typeof n === 'string' || typeof n === 'number' ? String(n) : '')).join('');
}

/** `<option>` の並びを選択肢へ読む。Fragment は開く。`hidden` は載せない（原生でも一覧に出ない） */
export function readOptions(children: ReactNode): SelectMenuOption<string>[] {
  const out: SelectMenuOption<string>[] = [];
  Children.forEach(children, child => {
    if (!isValidElement(child)) return;
    if (child.type === Fragment) {
      out.push(...readOptions((child.props as { children?: ReactNode }).children));
      return;
    }
    if (child.type !== 'option') return;
    const p = child.props as OptionProps;
    if (p.hidden) return;
    const label = textOf(p.children);
    out.push({ value: p.value === undefined ? label : String(p.value), label, disabled: p.disabled, search: p['data-search'] });
  });
  return out;
}

/**
 * 原生 `<select>` を中身も onChange もそのままで差し替える部品（横切り清掃・裁定 199）。
 * 呼び出し側の金額・流れの判断に触らずに見た目と一覧だけを SelectMenu へ替えるためのもの。
 * 釦は親の flex／grid の直接の子になり（`contents`）、`w-full`・`mt-1` は原生のときと同じ効き方をする。
 * 幅はいちばん長い名前で取るので、選び直しても隣を押さない（裁定 111）。
 */
/**
 * 幅を親に任せる指定。無ければ原生の select と同じく「いちばん長い名前」より細くならない
 * （min-w-0 を一律に付けると、幅を書いていない横並びの欄が 18px まで潰れた）。
 */
const FLUID = /(^|\s)(w-full|flex-1|grow|min-w-0)(\s|$)/;

/**
 * 原生 select の表示指定（`block` など）は釦へ持ち込まない。残すと釦の inline-flex が消え、字と矢印が 2 行に割れる。
 * `sm:flex` のような画面幅つきは接頭辞を残して inline-flex にする。`hidden` は隠す指定なので触らない。
 */
const DISPLAY = /(^|\s)((?:[a-z0-9-]+:)*)(block|inline-block|inline|flex|grid|table)(?=\s|$)/g;
const keepButtonFlex = (className?: string) => className?.replace(DISPLAY, '$1$2inline-flex');

export default function SelectField({
  value, onChange, children, id, disabled, title, className, placeholder, action, onKeyDown,
  'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy, 'data-testid': testId,
}: SelectFieldProps) {
  return (
    <SelectMenu<string>
      value={value == null ? '' : String(value)}
      options={readOptions(children)}
      onChange={v => onChange({ target: { value: v }, currentTarget: { value: v } })}
      ariaLabel={ariaLabel}
      ariaLabelledBy={ariaLabelledBy}
      id={id}
      disabled={disabled}
      title={title}
      testId={testId}
      placeholder={placeholder}
      action={action}
      reserveWidth={!action}
      onTriggerKeyDown={onKeyDown}
      rootClassName="contents"
      className={twMerge('h-auto px-2 py-1.5 shadow-none', FLUID.test(className ?? '') ? 'min-w-0' : 'shrink-0', keepButtonFlex(className))}
    />
  );
}
