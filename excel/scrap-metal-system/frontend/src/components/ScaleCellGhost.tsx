import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/useI18n';
import { scaleGhostFontPx } from '../utils/scaleBandFace';

/**
 * 行き先の格の中の預填（裁定 238〔仮番〕・D 稿 BWQQB1Ujkupt2B48XzMcK1 の S1 ②）。
 *
 * <p>🔴 <b>見せるだけで値は書かない。</b>書くのはキー（F8・F9・⇧F9・本人のキー）・秤台条・この小札を押したときだけ（10-18「自動で取り込まない」）。</p>
 * <p>表の外（body へ portal・position:fixed）で格の上に重ねる —— 表の中へ入れると行・列が動く（裁定 111）。
 * 格そのものは押せるまま（打てば預填はどく）。押せるのは右端のキーの小札だけ。</p>
 */
interface Props {
  input: HTMLInputElement;
  text: string;
  /** 入れられる（青）か、揺れ・予約（灰）か */
  ready: boolean;
  keyLabel: string;
  onTake: () => void;
}

interface Box { top: number; left: number; width: number; height: number }

const measure = (input: HTMLInputElement): Box | null => {
  if (!input.isConnected) return null;
  const r = input.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
};

export default function ScaleCellGhost({ input, text, ready, keyLabel, onTake }: Props) {
  const { t } = useI18n();
  const [box, setBox] = useState<Box | null>(() => measure(input));
  // 打った瞬間にどく（store の反映を待たない）
  const [typed, setTyped] = useState(() => input.value.trim() !== '' && Number(input.value) !== 0);

  useLayoutEffect(() => {
    // 上の物が後から折り返す・字が替わる等で格が動いても付いて行く（scroll・resize だけでは拾えない・英語 1280 で 49px ずれた実測）。
    // 毎フレーム位置だけ読み、変わったときだけ描き直す
    let raf = 0;
    let last = '';
    const follow = () => {
      const next = measure(input);
      const key = next ? `${next.top}|${next.left}|${next.width}|${next.height}` : '';
      if (key !== last) { last = key; setBox(next); }
      raf = requestAnimationFrame(follow);
    };
    const update = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(follow); };
    const onInput = () => {
      const now = input.value.trim() !== '' && Number(input.value) !== 0;
      setTyped(now);
      if (now) input.removeAttribute('data-scale-ghost'); else input.setAttribute('data-scale-ghost', '');
    };
    update();
    onInput();
    // 格の元の字（placeholder の「0.0」・0）を隠す印。預填と重ねない（CSS: index.css の data-scale-ghost）
    input.setAttribute('data-scale-ghost', '');
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    input.addEventListener('input', onInput);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      input.removeEventListener('input', onInput);
      input.removeAttribute('data-scale-ghost');
    };
  }, [input]);

  if (!box || typed) return null;
  return createPortal(
    <span data-testid="scale-cell-ghost" data-ready={ready ? 'true' : 'false'}
      className="pointer-events-none fixed z-30 flex items-center justify-end pl-1 pr-9"
      style={{ top: box.top, left: box.left, width: box.width, height: box.height }}>
      {/* キーの小札は格の左上の角に掛ける（狭い窓でも隣の品名へはみ出さない） */}
      <button type="button" tabIndex={-1} data-testid="scale-cell-ghost-take" title={t('scale.ghost.take')}
        // 押しても焦点を格から奪わない（続けて Enter・F8／F9 を打てる）
        onMouseDown={(e) => e.preventDefault()}
        onClick={onTake}
        className={`pointer-events-auto absolute -top-2 left-1.5 rounded px-1.5 py-0.5 text-[11px] font-bold leading-none shadow-sm ${ready ? 'bg-[#0071e3] text-white' : 'bg-gray-300 text-gray-700 dark:bg-gray-600 dark:text-gray-100'}`}>
        {keyLabel}
      </button>
      {/* 字は格の幅から決める（狭い窓でも格の外へ出さない）・念のため格の中で切る */}
      <span className={`min-w-0 overflow-hidden whitespace-nowrap tabular-nums font-extrabold ${ready ? 'text-[#0071e3] dark:text-blue-300' : 'text-gray-400 dark:text-gray-500'}`}
        style={{ fontSize: scaleGhostFontPx(box.width, text) }}>{text}</span>
    </span>,
    document.body,
  );
}
