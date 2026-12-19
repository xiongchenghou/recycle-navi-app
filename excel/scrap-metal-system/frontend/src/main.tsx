// ⚠️ 最初に読む: 戻る／進むの関所は BrowserRouter より先に登録しないと効かない（utils/popGate.ts）
import './utils/popGate';
import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/index.css';
import { startLongTaskBreadcrumbs } from './utils/printBreadcrumbs';
import { LOCALES, loadLocale, resolveLocale } from './i18n';
import { useLayoutStore } from './stores/useLayoutStore';
import { startApp } from './boot/startApp';
import { installStaleChunkRecovery } from './utils/staleChunk';

// 1 秒を超えて主線程が占有されたら、固まりが解けた時点で面包屑へ 1 行残す（2026-09-25 本番の固まり調査）
startLongTaskBreadcrumbs();

// 発布で消えた塊を古い画面が読みに行ったら一度だけ読み直す（App の塊を読む前に付ける・utils/staleChunk.ts）
installStaleChunkRecovery(window);

/**
 * B6（2026-11-18）: 言語表は言語ごとの塊。今の言語の表を読んでから描く —— 先に描くと一瞬日本語が出て中文へ跳ぶ。
 * 段取り（App と言語表を並行に取る・3 秒で見切る・App が落ちてこなければ「再読み込み」の出口）は boot/startApp.ts。
 * 描いた後、手が空いたら残りの言語も読んでおく（切替・柜台の中日併記で待たせない）。
 */
const firstLocale = resolveLocale(useLayoutStore.getState().locale);
const root = document.getElementById('root')!;
void startApp({
  importApp: () => import('./App'),
  loadFirstLocale: () => loadLocale(firstLocale),
  root,
  render: ({ default: App }) => {
    ReactDOM.createRoot(root).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
    const idle = (fn: () => void) =>
      'requestIdleCallback' in window ? window.requestIdleCallback(fn, { timeout: 5000 }) : setTimeout(fn, 1500);
    idle(() => { LOCALES.forEach(l => { void loadLocale(l); }); });
  },
});
