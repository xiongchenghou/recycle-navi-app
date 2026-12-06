/**
 * 「印刷・出納帳へ記入」→ 保存 → 印刷 の各段で、<b>どこまで進んだか</b>を localStorage に残す。
 *
 * <h2>なぜ要るか（2026-09-25 本番・受付 4ef62cc3）</h2>
 * <p>商用初日、第 3 単で「印刷・記入」を押した瞬間にそのタブが回り続け、強制終了するしかなかった。
 * 後端のログは 0 件、nginx には保存の要求が 1 本も来ていない —— <b>前端のどこで止まったかを
 * 示す痕跡がどこにも無かった</b>。本地で 3 通り再現しても起きなかった。</p>
 *
 * <p>localStorage への書き込みは<b>同期</b>なので、主線程が直後に固まっても・タブを強制終了しても
 * 残る。次に起きたら、最後の 1 行が「止まった段」を指す。</p>
 *
 * <h2>取り出し方（読むだけ・画面のコードを動かさない）</h2>
 * <p>同じオリジンの静的ファイル（{@code https://www.recycle-navi.co.jp/favicon.ico}）を新しいタブで開き、
 * {@code JSON.parse(localStorage.getItem('slip-print-breadcrumbs'))} を読む。
 * 伝票画面を開かないので、固まった状態を再発させない。</p>
 *
 * <h2>🔴 守ること</h2>
 * <ul>
 *   <li><b>個人情報を入れない。</b>残すのは段の名前・時刻・タブ id・伝票 id だけ。段の名前は
 *       {@link BreadcrumbStep} の閉じた一覧からしか選べない（自由文を受けないので、名前や電話が紛れ込めない）。</li>
 *   <li><b>記録の失敗で保存を止めない。</b>全体を try/catch で包み、何があっても投げない
 *       （容量超過・壊れた JSON・localStorage の無い環境）。</li>
 *   <li><b>環形 200 件。</b>古い物から捨てる。</li>
 * </ul>
 */

export const BREADCRUMB_KEY = 'slip-print-breadcrumbs';
export const BREADCRUMB_MAX = 200;
/** これより長い longtask だけ残す（ミリ秒） */
export const LONGTASK_THRESHOLD_MS = 1000;

/** 残してよい段の名前（閉じた一覧）。ここに無い文字列は型で弾く */
export type BreadcrumbStep =
  | 'exec.start'
  | 'exec.dropDuplicate'
  | 'exec.save.begin'
  | 'exec.save.end'
  | 'exec.continue'
  | 'save.start'
  | 'save.counter.read.begin'
  | 'save.counter.read.end'
  | 'save.profileChoice.fallback'
  | 'counter.pointer.recovered.poll'
  | 'counter.pointer.recovered.save'
  | 'save.counter.collectFirst.failed'
  | 'save.counter.checked'
  | 'save.validated'
  | 'save.customer.create.begin'
  | 'save.customer.create.end'
  | 'save.request.begin'
  | 'save.request.end'
  | 'scale.link.failed'
  | 'save.draft'
  | 'save.error'
  | 'print.start'
  | 'print.pdf.begin'
  | 'print.pdf.end'
  | 'print.error'
  | 'print.signature.wait.begin'
  | 'print.signature.wait.end'
  | 'print.forced.begin'
  | 'print.forced.end'
  | 'longtask';

export interface Breadcrumb {
  /** 段の名前 */
  s: BreadcrumbStep;
  /** 壁時計（ms since epoch）—— 本番ログと突き合わせる用 */
  t: number;
  /** performance.now()（ms）—— 同じページ内の前後関係と間隔を正確に見る用 */
  p: number;
  /** 伝票タブの id（ランダムな鍵。個人情報ではない） */
  tab?: string;
  /** 伝票 id */
  slip?: number;
  /** longtask の長さ（ms） */
  dur?: number;
}

export interface BreadcrumbContext {
  tabId?: string | null;
  slipId?: number | null;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function now(): number {
  try {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? Math.round(performance.now() * 10) / 10
      : 0;
  } catch {
    return 0;
  }
}

/** 残っている記録を古い順に返す。壊れていれば空。<b>投げない</b> */
export function readBreadcrumbs(): Breadcrumb[] {
  try {
    const raw = storage()?.getItem(BREADCRUMB_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Breadcrumb[]) : [];
  } catch {
    return [];
  }
}

function write(entry: Breadcrumb): void {
  const s = storage();
  if (!s) return;
  const list = readBreadcrumbs();
  list.push(entry);
  const kept = list.length > BREADCRUMB_MAX ? list.slice(list.length - BREADCRUMB_MAX) : list;
  s.setItem(BREADCRUMB_KEY, JSON.stringify(kept));
}

/**
 * 1 段を残す。<b>同期</b>で書く（直後に主線程が固まっても残るように）。<b>何があっても投げない。</b>
 */
export function crumb(step: BreadcrumbStep, ctx?: BreadcrumbContext): void {
  try {
    const entry: Breadcrumb = { s: step, t: Date.now(), p: now() };
    if (ctx?.tabId) entry.tab = String(ctx.tabId);
    if (typeof ctx?.slipId === 'number' && Number.isFinite(ctx.slipId)) entry.slip = ctx.slipId;
    write(entry);
  } catch {
    /* 記録の失敗で保存・印刷を止めない */
  }
}

let observing = false;

/** 長い仕事の知らせ先（無感監視 第 4 歩: 本機だけに残っていた分を開単頁の軌跡からも送る）。長さ ms だけを渡す */
const longTaskListeners = new Set<(ms: number) => void>();

/**
 * 1 秒を超える longtask を聞く。戻り値で外す。<b>観測は {@link startLongTaskBreadcrumbs} の 1 つを共有する</b>（2 つ目を作らない）。
 * 聞き手が投げても記録・他の聞き手は止めない
 */
export function onLongTask(listener: (ms: number) => void): () => void {
  longTaskListeners.add(listener);
  return () => { longTaskListeners.delete(listener); };
}

/**
 * 1 秒を超える longtask を同じ記録へ残す（アプリ起動時に 1 回呼ぶ）。
 *
 * <p>⚠️ 主線程が占有されている<b>最中</b>には何も書けない。固まりが解けたときに 1 行補記される。
 * 解けないまま強制終了された場合は残らない —— それは直前の段の記録が「最後の 1 行」として示す。</p>
 */
export function startLongTaskBreadcrumbs(): void {
  try {
    if (observing || typeof PerformanceObserver === 'undefined') return;
    const supported = (PerformanceObserver as unknown as { supportedEntryTypes?: readonly string[] })
      .supportedEntryTypes;
    if (supported && !supported.includes('longtask')) return;
    const observer = new PerformanceObserver((list) => {
      try {
        for (const e of list.getEntries()) {
          if (e.duration <= LONGTASK_THRESHOLD_MS) continue;
          const entry: Breadcrumb = {
            s: 'longtask',
            t: Math.round(performance.timeOrigin + e.startTime),
            p: Math.round(e.startTime * 10) / 10,
            dur: Math.round(e.duration),
          };
          try { write(entry); } catch { /* 書けなくても知らせる */ }
          for (const fn of longTaskListeners) {
            try { fn(entry.dur ?? 0); } catch { /* 聞き手の失敗で他を止めない */ }
          }
        }
      } catch {
        /* 記録の失敗で画面を止めない */
      }
    });
    observer.observe({ type: 'longtask', buffered: true });
    observing = true;
  } catch {
    /* 観測できない環境では何もしない */
  }
}
