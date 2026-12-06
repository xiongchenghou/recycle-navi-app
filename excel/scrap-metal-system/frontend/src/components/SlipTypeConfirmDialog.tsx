import { useEffect, useRef, useState } from 'react';
import type { SlipTypeConfirmCopy } from '../utils/slipTypeGuard';

interface Props {
  open: boolean;
  copy: SlipTypeConfirmCopy | null;
  onConfirm: () => void;
  onCancel: () => void;
  dontAskAgainLabel?: string;
  onDontAskAgain?: () => void;
}

/**
 * 取引区分（仕入/販売）の誤選択を止める大字大確認。
 *
 * 版式は LedgerConfirmDialog を手本にした（520px・標題 text-xl・正文 text-lg・
 * 大ボタン px-10 py-3）が、<b>倒计时による自動確認は絶対に付けない</b> —
 * 「何も押さない」が誤った選択の追認になってはならない。
 * 焦点管理は TabCloseDialog と同じく初期焦点を「やめる」に置く。
 */
export default function SlipTypeConfirmDialog({ open, copy, onConfirm, onCancel, dontAskAgainLabel, onDontAskAgain }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [dontAskAgain, setDontAskAgain] = useState(false);

  useEffect(() => {
    if (open) {
      setDontAskAgain(false);
      setTimeout(() => cancelRef.current?.focus(), 50);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // IME 変換中は変換操作そのもの（SlipForm.handleCellKeyDown と同じ守り）
      if (e.isComposing || e.keyCode === 229) return;
      onCancel();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onCancel]);

  if (!open || !copy) return null;

  const confirmClass = copy.tone === 'sale'
    ? 'bg-orange-600 hover:bg-orange-700'
    : 'bg-blue-600 hover:bg-blue-700';

  return (
    // ⚠️ z-50 は MobileBottomNav の固定フッター（`fixed bottom-0 inset-x-0 z-50`）と
    // 同値で衝突する。z-index が同点だと DOM 順で後にある方が勝つ — ナビは Layout の
    // 末尾でマウントされるため、このダイアログより後になり、ナビが上に描画されて
    // ボタンの下半分を覆っていた（2026-08-24 大王の実機報告で発覚。他の確認ダイアログは
    // 短くてナビの高さまで届かないため、同じ問題を潜在的に抱えていても表に出ていない）。
    // z-[60] でナビより確実に上へ。
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40">
      <div role="presentation" className="absolute inset-0" onClick={onCancel} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="slip-type-confirm-title"
        // ⚠️ 高さの低いビューポート（実測: Browser パネルの実サイズ次第で 400px を切る）で
        // 中央寄せのまま高さ無制限だと、タイトルとボタンが両方とも画面外へ押し出されて
        // 「何のダイアログかも、閉じる手段も画面に無い」まま固まって見えた（2026-08-24 発覚）。
        // ui/Modal.tsx と同じ処方: max-h + overflow-y-auto で自分の中でスクロールさせる。
        className="relative bg-surface-card rounded-2xl shadow-2xl w-[520px] max-w-full mx-4 max-h-[90vh] overflow-y-auto dialog-enter"
      >
        <div className="px-8 py-5 border-b border-line">
          <h3 id="slip-type-confirm-title" className="text-xl font-bold text-content">{copy.title}</h3>
        </div>

        <div className="px-8 py-8 text-center space-y-3">
          {copy.lines.map((line, i) => (
            <p key={i} className={`text-lg text-content ${i === 0 ? '' : 'text-base text-content-secondary'}`}>
              {line}
            </p>
          ))}
        </div>

        {dontAskAgainLabel && onDontAskAgain && (
          <label className="flex items-center gap-3 px-8 pb-5 max-md:min-h-touch text-sm text-content cursor-pointer">
            <input type="checkbox" checked={dontAskAgain} onChange={e => setDontAskAgain(e.target.checked)}
              className="w-5 h-5 accent-blue-600 shrink-0" />
            {dontAskAgainLabel}
          </label>
        )}

        {/* ⚠️ bg-white を足さないこと（ConfirmDialog.tsx の事故と同じ形になる）。
            この配色は ConfirmDialog / TabCloseDialog のキャンセルボタンと同一 —
            両者は WCAG コントラスト比を実測で守っている（ConfirmDialog.render.test.tsx）。 */}
        <div className="px-8 py-5 border-t border-line flex gap-4 justify-center">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="px-10 py-3 max-md:min-h-touch text-content bg-surface-alt border border-line rounded-xl font-medium text-base hover:bg-surface-hover focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-gray-300 transition-colors"
          >
            {copy.cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => { if (dontAskAgain) onDontAskAgain?.(); onConfirm(); }}
            className={`px-10 py-3 max-md:min-h-touch text-white rounded-xl font-medium text-base transition-colors ${confirmClass}`}
          >
            {copy.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
