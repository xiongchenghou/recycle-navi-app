import { flushSync } from 'react-dom';
import { fireEvent } from '@testing-library/react';

/** 描画テスト用: SelectMenu の浮き層を開いて、値が value の選択肢を押す（原生 select の fireEvent.change の代わり） */
export function pickSelectMenu(trigger: HTMLElement, value: string | number): void {
  clickNow(trigger);
  const option = optionsOf(trigger).find(o => o.dataset.value === String(value));
  if (!option) throw new Error(`SelectMenu に値 ${String(value)} の選択肢が無い`);
  clickNow(option);
}

/** 描画テスト用: SelectMenu の選択肢の値を並び順で返す（開いて読み、閉じる） */
export function selectMenuValues(trigger: HTMLElement): string[] {
  clickNow(trigger);
  const values = optionsOf(trigger).map(o => o.dataset.value ?? '');
  clickNow(trigger);
  return values;
}

/** 外側の act の中でも、押した結果をその場で描く（act は描画を外へ溜めるので一覧がまだ無くなる） */
function clickNow(el: HTMLElement): void {
  flushSync(() => { fireEvent.click(el); });
}

function optionsOf(trigger: HTMLElement): HTMLElement[] {
  const id = trigger.getAttribute('aria-controls');
  const list = id ? document.getElementById(id) : null;
  if (!list) throw new Error('SelectMenu の一覧が開いていない');
  return Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
}
