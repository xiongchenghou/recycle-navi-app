import { useEffect, useRef, type RefObject } from 'react';
import { isPlainLeftMouse, shouldEnterRange } from '../utils/dragRangeSelect';

/**
 * 表の中で「左ボタンを押したまま別のセルへ」で矩形選択に入る、通用の状態機械。
 * 選択そのものや統計は持たない（呼び出し側が onStart／onMove で自分の状態を更新する）。
 *
 * - 押した瞬間は何もしない（既定動作も止めない）＝点一下の編集・起点セル内の文字選択はそのまま
 * - 別のセルへ出たら矩形へ入る: 文字選択を消し、入力欄の焦点を外し、直後の click を 1 回だけ吞む
 * - 動きの追従は rAF で間引き、**落ちるセルが変わったときだけ** onMove を呼ぶ
 * - 表の外へ出たら座標から最も近いセルへ寄せる（`cellAtPoint`）
 * - Esc／ウィンドウの焦点外れ／コンポーネントの無効化・アンマウントで解除（全タブ常駐なので `enabled` は
 *   「いま見えているタブ」だけを真にすること）
 */
export function useDragRangeSelect<C>(opts: {
  enabled: boolean;
  containerRef: RefObject<HTMLElement | null>;
  cellOf: (target: EventTarget | null) => C | null;
  /** 座標の下のセル。表の外なら最も近いセル */
  cellAtPoint: (x: number, y: number) => C | null;
  same: (a: C, b: C) => boolean;
  onStart: (anchor: C, focus: C) => void;
  onMove: (anchor: C, focus: C) => void;
  /** 離したとき（矩形に入っていた場合だけ）。最後の位置を渡す */
  onEnd?: (anchor: C, focus: C) => void;
  onCancel: () => void;
}): void {
  const o = useRef(opts);
  o.current = opts;

  useEffect(() => {
    if (!opts.enabled) return;
    const root = opts.containerRef.current;
    if (!root) return;

    let press: { cell: C; x: number; y: number; pointerId: number } | null = null;
    let ranging = false;
    let last: C | null = null;
    let raf: number | null = null;
    let fb: number | null = null;     // rAF が来ない環境（背面・間引き）の保険
    let pt = { x: 0, y: 0 };
    const un: Array<() => void> = [];
    // 離した後の click を吞む口と、それを 60ms 後に外す定時器。アンマウントでその場で片付ける
    // （残すと外れた後に window を触る —— CI で環境を壊した後に発火し「window is not defined」#1941）
    let swallowOff: (() => void) | null = null;
    const dropSwallow = () => { if (swallowOff) { const f = swallowOff; swallowOff = null; f(); } };

    const stopListening = () => {
      while (un.length) (un.pop() as () => void)();
      if (raf !== null) { cancelAnimationFrame(raf); raf = null; }
      if (fb !== null) { window.clearTimeout(fb); fb = null; }
    };
    const end = () => {
      const wasRanging = ranging;
      press = null; ranging = false; last = null;
      stopListening();
      if (wasRanging) {
        // 離したあとに出る click を 1 回だけ吞む（終点のセルを編集に入れない）。mousedown の preventDefault には頼らない
        dropSwallow();
        const swallow = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
        window.addEventListener('click', swallow, { capture: true, once: true });
        const timer = window.setTimeout(dropSwallow, 60);
        swallowOff = () => { window.clearTimeout(timer); window.removeEventListener('click', swallow, { capture: true }); };
      }
    };
    const step = () => {
      if (raf !== null) { cancelAnimationFrame(raf); raf = null; }
      if (fb !== null) { window.clearTimeout(fb); fb = null; }
      if (!press) return;
      const under = o.current.cellAtPoint(pt.x, pt.y);
      if (!under) return;
      if (!ranging) {
        if (!shouldEnterRange({ pressCell: press.cell, cellUnderPointer: under, press: { x: press.x, y: press.y }, point: pt, same: o.current.same })) return;
        ranging = true;
        window.getSelection?.()?.removeAllRanges();
        const ae = document.activeElement;
        if (ae instanceof HTMLElement && root.contains(ae)) ae.blur();   // 以後のキー入力が起点セルの値を変えない
        last = under;
        o.current.onStart(press.cell, under);
        return;
      }
      if (last && o.current.same(last, under)) return;                    // 落ちるセルが変わったときだけ
      last = under;
      o.current.onMove(press.cell, under);
    };

    const onDown = (e: PointerEvent) => {
      if (!isPlainLeftMouse(e)) return;
      const cell = o.current.cellOf(e.target);
      if (!cell) return;
      press = { cell, x: e.clientX, y: e.clientY, pointerId: e.pointerId };
      pt = { x: e.clientX, y: e.clientY };
      const move = (m: PointerEvent) => {
        if (m.pointerId !== press?.pointerId) return;
        pt = { x: m.clientX, y: m.clientY };
        if (raf === null) raf = requestAnimationFrame(step);
        if (fb === null) fb = window.setTimeout(step, 48);
      };
      const up = () => {
        step();
        const a = press?.cell; const f = last;
        const wasRanging = ranging;
        end();
        if (wasRanging && a && f) o.current.onEnd?.(a, f);
      };
      // 矩形の途中で止まった（Esc・ウィンドウの焦点外れ・pointercancel）→ 呼び出し側にも必ず知らせる。
      // end() だけだと呼び出し側の「拖している」印と塗った枠が残り、以後の Shift／Ctrl の選択が塗られなくなる（Codex 審査 #1013）
      const cancel = () => { const w = ranging; end(); if (w) o.current.onCancel(); };
      const key = (k: KeyboardEvent) => { if (k.key === 'Escape' && ranging) { k.stopPropagation(); cancel(); } };
      const sel = (s: Event) => { if (ranging) s.preventDefault(); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('blur', cancel);
      window.addEventListener('keydown', key, true);
      document.addEventListener('selectstart', sel);
      un.push(
        () => window.removeEventListener('pointermove', move),
        () => window.removeEventListener('pointerup', up),
        () => window.removeEventListener('pointercancel', cancel),
        () => window.removeEventListener('blur', cancel),
        () => window.removeEventListener('keydown', key, true),
        () => document.removeEventListener('selectstart', sel),
      );
    };

    root.addEventListener('pointerdown', onDown, true);
    return () => {
      root.removeEventListener('pointerdown', onDown, true);
      const wasRanging = ranging;
      press = null; ranging = false;
      stopListening();
      dropSwallow();
      if (wasRanging) o.current.onCancel();
    };
    // opts.enabled と containerRef だけで張り直す（他は ref 経由で常に最新を読む）
  }, [opts.enabled, opts.containerRef]);
}
