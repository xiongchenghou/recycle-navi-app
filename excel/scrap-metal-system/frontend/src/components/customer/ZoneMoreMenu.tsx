import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';

/**
 * 客人確認の区の「更多」（D v4・Q-20261008-09）。
 *
 * <p>🔴 <b>中身は常に描く</b>（閉じている間は PC では CSS で隠すだけ）。受付の操作釦は
 * `CounterSessionStrip` が {@code createPortal} でここの {@code data-zone-more-host} へ描くので、
 * 開閉で子を消すと、押した釦の確認（取消の 2 段目など）や portal 先そのものが消えて、
 * 走っている受付の中断・取消へ届かなくなる。</p>
 *
 * <p>手機（&lt;md）は従来どおり釦をそのまま並べる（「更多」釦は出さない・隠さない）。PC だけ、
 * 区の高さを増やさないために popover にする（「条が高くなって下が押し下がる」の根治）。</p>
 *
 * <p>中を押しても閉じないのが基本。確認の窓（ConfirmDialog）を開く項目だけ {@code data-closes-menu} を付ける:
 * 押したら閉じ、光標を「更多」釦へ戻す —— 窓が後から閉じたときの戻り先（隠れた項目では戻れない）。</p>
 */
export default function ZoneMoreMenu({ token, label, children }: { token: string; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const [empty, setEmpty] = useState(false);
  useLayer(token, open);

  /* 使える項が 1 つも無い状態では「更多」釦を出さない（D v10: 無いものは出さない）。受付の操作釦は portal で後から来るので観察する */
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const check = () => setEmpty(el.querySelector('button, a, [role="menuitem"]') == null);
    check();
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const items = () => Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? []);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopLayer(token)) { e.stopPropagation(); setOpen(false); btn.current?.focus(); return; }
      // ↑↓ で使える項の間を移動（開いている間だけ・押せない項は飛ばす）。Enter／Space は釦の標準動作
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && isTopLayer(token)) {
        const list = items();
        if (!list.length) return;
        const i = list.indexOf(document.activeElement as HTMLElement);
        const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i <= 0 ? list.length - 1 : i - 1);
        list[next].focus();
        e.preventDefault();
      }
    };
    // 項目の onClick（窓を開く）より先に光標を戻す —— 窓は開いた瞬間の光標を戻り先として覚える
    const el = panel.current;
    const onPick = (e: MouseEvent) => {
      if ((e.target as Element).closest('[data-closes-menu]')) { setOpen(false); btn.current?.focus(); }
    };
    el?.addEventListener('click', onPick);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      el?.removeEventListener('click', onPick);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, token]);

  return (
    <div ref={root} className="entry-zone-more" data-open={open ? 'true' : 'false'} data-empty={empty ? 'true' : 'false'} data-testid="entry-zone-more">
      <button
        ref={btn}
        type="button"
        className="entry-zone-more__btn hidden md:inline-flex"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="entry-zone-more-btn"
        onClick={() => setOpen((v) => !v)}
      >
        {label}<span aria-hidden="true"> ▾</span>
      </button>
      <div ref={panel} role="menu" className="entry-zone-more__panel" data-testid="entry-zone-more-panel">{children}</div>
    </div>
  );
}
