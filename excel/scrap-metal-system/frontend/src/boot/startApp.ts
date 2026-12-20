/**
 * B6（2026-11-18）: 起動の段取り。main.tsx から切り出してあるのはテストで失敗の道を踏むため。
 *
 * <p>App と今の言語表を<b>並行</b>に取り、揃ってから描く。言語表は 3 秒で見切る（日本語で出る）。</p>
 *
 * <p>🔴 App の塊が落ちてこない（網が一瞬切れた・発布の切替で古い index が消えた塊を指す）と、
 * 以前の静的 import と違って<b>何も描かれない白い画面</b>になる。そのときは React も言語表も使わずに
 * #root へ一行と「再読み込み」を直接書く —— 出口の無い白画面にしない。</p>
 *
 * <p>2026-12-18: 発布で消えた塊なら、まず一度だけ自動で読み直す（utils/staleChunk.ts）。
 * 読み直しても 2 分以内にまた落ちたら、上の出口を出す。</p>
 */
import { browserStaleChunkDeps, recoverFromStaleChunk, type StaleChunkOutcome } from '../utils/staleChunk';

export interface StartAppDeps<T> {
  importApp: () => Promise<T>;
  loadFirstLocale: () => Promise<unknown>;
  render: (app: T) => void;
  root: HTMLElement;
  reload?: () => void;
  localeCutoffMs?: number;
  /** 塊の読み込み失敗なら一度だけ読み直す（既定は utils/staleChunk.ts・reload は上の reload を使う） */
  recoverStaleChunk?: (err: unknown) => StaleChunkOutcome | 'not-chunk';
}

export function startApp<T>(deps: StartAppDeps<T>): Promise<void> {
  const cutoff = deps.localeCutoffMs ?? 3000;
  const localeReady = Promise.race([
    // loadLocale は失敗しても resolve する。それでも万一 reject したら日本語で描く（止めない）
    deps.loadFirstLocale().catch(() => undefined),
    new Promise(resolve => setTimeout(resolve, cutoff)),
  ]);
  return Promise.all([deps.importApp(), localeReady])
    .then(([app]) => { deps.render(app); })
    .catch(err => {
      const reload = deps.reload ?? (() => window.location.reload());
      const recover = deps.recoverStaleChunk ?? (e => recoverFromStaleChunk(e, { ...browserStaleChunkDeps(), reload }));
      if (recover(err) === 'reloading') return;
      console.error('[boot] 画面の本体を読めませんでした', err);
      showBootFailure(deps.root, reload);
    });
}

/** React も i18n も使わない、最後の出口（中日併記。言語表が読めていない前提なので固定文言） */
export function showBootFailure(root: HTMLElement, reload: () => void): void {
  const box = document.createElement('div');
  box.setAttribute('data-testid', 'boot-failed');
  box.setAttribute('role', 'alert');
  box.style.cssText = 'min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;font:16px/1.6 system-ui,sans-serif;color:#1f2937;background:#f8fafc;padding:24px;text-align:center';
  const msg = document.createElement('p');
  msg.textContent = '画面を読み込めませんでした／页面加载失败';
  msg.style.margin = '0';
  const hint = document.createElement('p');
  hint.setAttribute('data-testid', 'boot-failed-hint');
  hint.textContent = '直らないときは Ctrl＋Shift＋R（Mac は ⌘＋Shift＋R）／仍不行请按 Ctrl＋Shift＋R（Mac 为 ⌘＋Shift＋R）';
  hint.style.cssText = 'margin:0;font-size:14px;color:#4b5563';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = '再読み込み／重新加载';
  btn.style.cssText = 'min-height:48px;padding:0 24px;font-size:16px;border-radius:8px;border:1px solid #1f2937;background:#1f2937;color:#fff;cursor:pointer';
  btn.addEventListener('click', () => reload());
  box.append(msg, hint, btn);
  root.replaceChildren(box);
}
