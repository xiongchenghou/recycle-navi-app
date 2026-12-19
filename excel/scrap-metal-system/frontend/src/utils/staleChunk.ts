/**
 * 発布の後、開いたままの古い画面が「もう無い塊（assets の JS・CSS）」を読みに行って落ちたときの立て直し。
 *
 * <p>読み込みに失敗した塊は、新しい版を読み直せば手に入る。だから<b>一度だけ自動で再読み込み</b>する。
 * 再読み込みしても同じ失敗が 2 分以内にまた起きたら、もう自動では読み直さない（読み直しの輪にしない）。
 * そのときは呼んだ側が「読み込めませんでした」と出口を出す。</p>
 *
 * <p>判断はこの 1 か所だけ。呼ぶのは 3 か所: 起動（boot/startApp.ts）・Vite の
 * vite:preloadError（main.tsx）・画面の ErrorBoundary（App.tsx）。</p>
 */

export const STALE_CHUNK_RELOAD_KEY = 'jinwa.staleChunkReloadAt';
export const STALE_CHUNK_RETRY_WINDOW_MS = 120_000;

/** Chrome・Safari・Firefox と Vite が「塊を読めなかった」ときに出す文言 */
const STALE_CHUNK_PATTERN =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError|is not a valid JavaScript MIME type/i;

export function isStaleChunkError(err: unknown): boolean {
  if (err == null) return false;
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return STALE_CHUNK_PATTERN.test(text);
}

export type StaleChunkOutcome = 'reloading' | 'gave-up';

export interface StaleChunkDeps {
  /** sessionStorage。使えない（private mode 等）なら null —— 輪を止められないので自動では読み直さない */
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  reload: () => void;
  now?: () => number;
}

let reloadPending = false;

export function reloadOnceForStaleChunk(deps: StaleChunkDeps): StaleChunkOutcome {
  // 同じ画面で何個も塊が落ちても、読み直しは 1 回だけ頼む
  if (reloadPending) return 'reloading';
  if (!deps.storage) return 'gave-up';
  const now = (deps.now ?? Date.now)();
  try {
    const last = Number(deps.storage.getItem(STALE_CHUNK_RELOAD_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < STALE_CHUNK_RETRY_WINDOW_MS) return 'gave-up';
    deps.storage.setItem(STALE_CHUNK_RELOAD_KEY, String(now));
  } catch {
    return 'gave-up';
  }
  reloadPending = true;
  deps.reload();
  return 'reloading';
}

/** 本物のブラウザの道具立て */
export function browserStaleChunkDeps(): StaleChunkDeps {
  let storage: Storage | null = null;
  try { storage = window.sessionStorage; } catch { storage = null; }
  return { storage, reload: () => window.location.reload() };
}

/** 失敗が塊の読み込みなら一度だけ読み直す。塊でない失敗は 'not-chunk' */
export function recoverFromStaleChunk(err: unknown, deps: StaleChunkDeps = browserStaleChunkDeps()): StaleChunkOutcome | 'not-chunk' {
  // 読み直しを頼んだ後の失敗は、その巻き添え（vite:preloadError を止めると import は undefined を返す）
  if (reloadPending) return 'reloading';
  return isStaleChunkError(err) ? reloadOnceForStaleChunk(deps) : 'not-chunk';
}

/** 読み直しを頼んだ後か（画面はもう消えるので、エラー画面を描かない） */
export function staleChunkReloadPending(): boolean {
  return reloadPending;
}

/**
 * 画面の ErrorBoundary が何を描くか。'stale' = 新しい版の案内（説明と「再読み込み」）・'generic' = 塊と関係ない失敗（従来の画面）。
 *
 * <p>🔴 読み直しを頼んだ後（'reloading'）も 'stale' を描く。何も描かないと、未保存の伝票などで
 * 「このページを離れますか」に「留まる」を押されたとき読み直しが起きず、出口の無い白画面になる
 * （A 審査 2026-12-20）。読み直しが通れば、この画面はすぐ消える。</p>
 */
export function staleChunkErrorView(error: unknown, outcome: StaleChunkOutcome | 'not-chunk'): 'stale' | 'generic' {
  if (outcome === 'reloading') return 'stale';
  return isStaleChunkError(error) ? 'stale' : 'generic';
}

/** Vite が動的 import の失敗を知らせる vite:preloadError を受ける。読み直すときだけ例外を止める */
export function installStaleChunkRecovery(target: Pick<Window, 'addEventListener'>, deps: () => StaleChunkDeps = browserStaleChunkDeps): void {
  target.addEventListener('vite:preloadError', (event: Event) => {
    const payload = (event as Event & { payload?: unknown }).payload;
    if (reloadOnceForStaleChunk(deps()) === 'reloading') event.preventDefault();
    else console.error('[stale-chunk] 読み直しても塊を読めませんでした', payload);
  });
}

/** テスト専用 */
export function __resetStaleChunkForTest(): void {
  reloadPending = false;
}
