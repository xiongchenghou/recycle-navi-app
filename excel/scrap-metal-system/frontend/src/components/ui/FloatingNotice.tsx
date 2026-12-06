import { Children, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { twMerge } from 'tailwind-merge';

const STACK_ID = 'floating-notice-stack';

/** 浮かぶ知らせを縦に積む器（body 直下に 1 つだけ）。複数が同じ場所に重なって片方が読めなくなるのを防ぐ */
function stackHost(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  let host = document.getElementById(STACK_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = STACK_ID;
    host.className = 'pointer-events-none fixed inset-x-0 top-20 z-[70] flex flex-col items-center gap-2 px-4';
    document.body.appendChild(host);
  }
  return host;
}

/**
 * 🔴 最高指示 111 の浮かぶ知らせ（大王 2026-10-23「出た／消えたで他が動かない」）。
 *
 * 画面が出た<b>後</b>に分かる知らせ（読み込みの失敗・受付から届いた切替など）を、流れの中へ差し込まずに
 * 画面の上に重ねる。席を常に空けておくほどではないが、出たときに表や釦を押し下げてはいけないもの向け。
 * - body 直下の共通の器へ portal で出す: 何枚出ても縦に並び重ならない／窓（Modal・z-60）の中から出しても窓の上に見える
 * - 外枠は押せない層にして、知らせ本体だけ押せる（閉じる・再試行の出口は残る）。地は不透明
 * - 右上の × で閉じられる（常駐の知らせが頁頭や表頭を塞ぎ続けないため）。条件が一度消えてまた立てば再び出る
 */
export default function FloatingNotice({ children, className, testId }: {
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const [closed, setClosed] = useState(false);
  const empty = Children.toArray(children).length === 0;
  // 条件が消えたら「閉じた」を忘れる —— 次に立ったときは再び出る
  useEffect(() => { if (empty) setClosed(false); }, [empty]);
  if (empty || closed) return null;
  const host = stackHost();
  if (!host) return null;
  return createPortal(
    <div className={twMerge('pointer-events-auto relative w-full max-w-xl rounded-xl bg-surface-card pr-9 shadow-lg', className)}
      data-floating-notice="" data-testid={testId}>
      {children}
      <button type="button" aria-label="閉じる" data-testid="floating-notice-close" onClick={() => setClosed(true)}
        className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none text-content-secondary hover:bg-surface-hover">×</button>
    </div>,
    host,
  );
}
