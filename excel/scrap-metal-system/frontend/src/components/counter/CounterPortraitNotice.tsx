import { useEffect, useState } from 'react';

/**
 * 🔴 裁定 71-18「縦置きは作らない。横置きだけ＋『横にしてください』の兜底」。
 *
 * <p>カメラも証件も署名も横で、iPad は架台に固定（09-18）—— 縦の版面は作らない。縦にされたら
 * 全画面で「画面を横にしてください」だけを<b>三語同時</b>に出す（この面だけ一屏一語の例外・
 * 客がまだ言語を選べない向きなので、画面の言語に従わない）。</p>
 *
 * <p>受付頁の版面（counter-shell）の外に fixed で重ねるだけ —— 下の頁は 1px も動かさず、
 * 横へ戻せばそのまま続きから使える（裁定 111）。</p>
 */
export function isCounterPortrait(width: number, height: number): boolean {
  return width > 0 && height > width;
}

function readPortrait(): boolean {
  return typeof window !== 'undefined' && isCounterPortrait(window.innerWidth, window.innerHeight);
}

export default function CounterPortraitNotice() {
  const [portrait, setPortrait] = useState(readPortrait);
  useEffect(() => {
    const update = () => setPortrait(readPortrait());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    update();
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  if (!portrait) return null;
  return (
    <div
      className="fixed inset-0 z-[1000] flex flex-col items-center justify-center gap-6 bg-white px-8 text-center text-neutral-900"
      role="alert"
      data-testid="counter-portrait-notice"
    >
      <svg width="96" height="96" viewBox="0 0 96 96" fill="none" aria-hidden="true" className="text-[#0071e3]">
        <rect x="30" y="14" width="36" height="58" rx="6" stroke="currentColor" strokeWidth="4" opacity="0.35" />
        <rect x="14" y="40" width="68" height="40" rx="6" stroke="currentColor" strokeWidth="4" />
        <path d="M72 20a22 22 0 0 1 8 18" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
        <path d="M74 36l6 4 3-7" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p className="text-4xl font-bold leading-tight" lang="ja">画面を横にしてください</p>
      <p className="text-2xl font-semibold text-neutral-600" lang="en">Please turn the screen sideways</p>
      <p className="text-2xl font-semibold text-neutral-600" lang="zh-CN">请把屏幕横过来</p>
    </div>
  );
}
