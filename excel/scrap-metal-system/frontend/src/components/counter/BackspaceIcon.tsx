/**
 * 削除キーの印（大王 2026-10-16 草稿 D1 採用）: 塗りつぶしの「札」の形、× は札の<b>四角い胴</b>の真ん中。
 *
 * <p>× を図形全体の中心に置くと、左の尖りの分だけ左へ寄って見える（大王「x 一定要上下居中」）。
 * 胴は x=9.7〜30・y=2.5〜21.5 なので、× の中心は (20.5, 12)。</p>
 *
 * <p>色は currentColor（札）と白（×）。キー側は薄い灰の地（slate-200）に置く。</p>
 */
export function BackspaceIcon({ className = 'h-9 w-12' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 24" className={className} aria-hidden="true" focusable="false">
      <path d="M11.2 2.5H27a3 3 0 0 1 3 3v13a3 3 0 0 1-3 3H11.2a2 2 0 0 1-1.5-.68L3.3 13.3a2 2 0 0 1 0-2.6l6.4-7.52A2 2 0 0 1 11.2 2.5z"
        fill="currentColor" />
      <path d="M16.9 8.4l7.2 7.2M24.1 8.4l-7.2 7.2" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" />
    </svg>
  );
}
