import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { comboParts, type ShortcutActionId } from '../utils/orderShortcuts';
import '../styles/order-shortcuts.css';

/** キーの帽（「Ctrl」「Shift」「O」を 1 つずつ） */
export function ComboCaps({ combo, className = 'order-shortcut-caps' }: { combo: string; className?: string }) {
  return (
    <span className={className}>
      {comboParts(combo).map((part, i) => (
        <span key={i} className="order-shortcut-caps__part">
          {i > 0 && <span className="order-shortcut-caps__plus" aria-hidden="true">+</span>}
          <kbd>{part}</kbd>
        </span>
      ))}
    </span>
  );
}

/**
 * ☰ 菜単の行の右に出す、その操作のキー（本人の設定）。Windows の菜単と同じく右寄せの字で出す
 * （帽を並べると Ctrl+Alt+Shift+F12 で 183px になり出納帳の行からはみ出した・2026-10-26 実測）。
 * 未設定なら空の枠だけ置く —— 枠は常にあり菜単の幅は固定なので、キーが出入りしても行も菜単も動かない（最高指示 111）。
 */
export default function OrderShortcutCaps({ action }: { action: ShortcutActionId }) {
  const combo = useOrderShortcutStore((s) => s.bindings[action]);
  return (
    <span className="order-tool__keys" data-testid={`order-shortcut-caps-${action}`}>
      {combo && <span className="order-tool__keytext">{combo}</span>}
    </span>
  );
}
