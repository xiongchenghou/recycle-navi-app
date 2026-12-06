import { useEffect, useState } from 'react';
import { Toaster } from 'sonner';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useNavMenuStore } from '../stores/useNavMenuStore';
import {
  TOAST_DESKTOP_QUERY, TOAST_DURATION_MS, TOAST_POSITION, TOAST_POSITION_DESKTOP, toastOffset, toastTopOffset,
} from '../utils/toastPlacement';

/** 机上かどうかと、開単頁タブバーの下端（無ければ null）。タブバーは頁ごとに現れる・消えるので軽く見張る */
function useToastAnchor() {
  const [state, setState] = useState<{ desktop: boolean; top: number }>({ desktop: false, top: toastTopOffset(null) });
  useEffect(() => {
    const measure = () => {
      const desktop = typeof window.matchMedia === 'function' && window.matchMedia(TOAST_DESKTOP_QUERY).matches;
      // `.entry-tabbar` は机上用と触屏用の 2 本が DOM に在る。見えている（display:none でない）方だけを測る。fixed の要素は offsetParent が null なので getClientRects で見る
      const bar = Array.from(document.querySelectorAll<HTMLElement>('.entry-tabbar')).find(el => el.getClientRects().length > 0);
      // 署名到着の札（右上に重ねて出る）の下に知らせを置く。札が無ければ高さ 0
      const cards = document.querySelector('[data-testid="ipad-arrival-cards"]');
      const cardsBottom = cards instanceof HTMLElement && cards.getClientRects().length > 0 ? cards.getBoundingClientRect().bottom : 0;
      const bottom = Math.max(bar ? bar.getBoundingClientRect().bottom : 0, cardsBottom);
      const top = toastTopOffset(bottom > 0 ? bottom : null);
      setState(prev => (prev.desktop === desktop && prev.top === top ? prev : { desktop, top }));
    };
    measure();
    const timer = window.setInterval(measure, 1000);
    window.addEventListener('resize', measure);
    return () => { window.clearInterval(timer); window.removeEventListener('resize', measure); };
  }, []);
  return state;
}

/**
 * アプリ全体の Toast。App ルートに配置することで
 * /login・/change-password など Layout 外のページでも toast が表示される。
 */
export default function GlobalToaster() {
  // ⚠️ resolvedTheme（sonner は 'system' も解釈するが、こちらの解決結果に揃える）
  const resolvedTheme = useLayoutStore(s => s.resolvedTheme);
  const sidebar = useLayoutStore(s => s.position);
  // 縦サイドバーが頁を押すのは「いつも開く」のときだけ（自動で開いた板は頁の上に浮く）
  const pinned = useNavMenuStore(s => s.prefs.mode === 'pinned');
  // 🔴 上の中央はタブバーと顧客名に被って入力を止めていた（Q-20260927-13）。置き場所の根拠は toastPlacement.ts
  const anchor = useToastAnchor();
  return (
    <Toaster
      position={anchor.desktop ? TOAST_POSITION_DESKTOP : TOAST_POSITION}
      offset={anchor.desktop ? { top: anchor.top, right: 16 } : toastOffset(sidebar, pinned)}
      duration={TOAST_DURATION_MS}
      richColors
      closeButton
      theme={resolvedTheme}
      toastOptions={{
        style: {
          borderRadius: '12px',
          fontSize: '14px',
          padding: '12px 16px',
        },
      }}
    />
  );
}
