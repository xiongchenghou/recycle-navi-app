/**
 * 開単軌跡（PC）の DOM 側の純関数。React にも axios にも触れない（試験しやすさのため）。
 * 🔴 ここで作る名前・パスは meta に入る。入力値・請求書の中身は一切読まない。
 */

export type PcTraceMilestone =
  | 'CUSTOMER_PICKED' | 'PRODUCT_PICKED' | 'CONFIRMED' | 'SAVED' | 'PRINT_START' | 'PRINT_END'
  | 'ACTIONS_EXECUTED' | 'SPLIT_CONTINUED' | 'OCR_DISPATCHED' | 'OCR_RETURNED' | 'VOIDED'
  /** 画面の下の知らせ（sonner）が 1 つ出た。meta.kind = error / warning / success / info / default だけ（文言は残さない） */
  | 'TOAST'
  /** 主線程が 1 秒を超えて塞がった（printBreadcrumbs の longtask と同じ門）。meta.ms = 長さだけ */
  | 'LONG_TASK';

const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, [role="button"], [tabindex]';

/** 押せる物か。tabindex は 0 以上だけ（-1 は「押せない目印」ではなく単なる焦点除外なので対象外） */
function isInteractiveEl(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (['button', 'a', 'input', 'select', 'textarea'].includes(tag)) return true;
  if (el.getAttribute('role') === 'button') return true;
  const ti = el.getAttribute('tabindex');
  return ti !== null && Number(ti) >= 0;
}

/** 名前を取る要素: 自分→祖先の順で最初に見つかった trace 名 / testid / aria-label / 押せる要素。無ければ自分 */
function namedElementOf(el: Element): Element {
  for (let cur: Element | null = el; cur; cur = cur.parentElement) {
    if (cur.getAttribute('data-trace-name') || cur.getAttribute('data-testid') || cur.getAttribute('aria-label')) return cur;
    if (cur.matches?.(INTERACTIVE_SELECTOR)) return cur;
  }
  return el;
}

/**
 * 押した点が、名前の付いた要素（describeTarget と同じ要素）の中のどこか。左上 0・右下 100 の整数 %。
 * 位置の数字だけで、文字・内容は持たない。取れなければ null（記録器は黙って位置なしで記録する）。
 */
export function clickOffset(el: Element, x: number, y: number): { rx: number; ry: number } | null {
  try {
    const r = namedElementOf(el).getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return null;
    const pct = (v: number) => Math.min(100, Math.max(0, Math.round(v * 100)));
    return { rx: pct((x - r.left) / r.width), ry: pct((y - r.top) / r.height) };
  } catch {
    return null;
  }
}

/** 押された要素の名前（testid → aria-label → 見える文字の先頭 40 字 → タグ名）と、押せる物か */
export function describeTarget(el: Element): { target: string; interactive: boolean } {
  let interactive = false;
  try {
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      if (isInteractiveEl(cur)) { interactive = true; break; }
    }
  } catch { /* 捨てる */ }
  const n = namedElementOf(el);
  // 記録用の固定名（aria-label に客の名前が入る部品＝候補の行などはこれで名乗る）
  const traceName = n.getAttribute('data-trace-name');
  if (traceName) return { target: traceName.slice(0, 40), interactive };
  const testid = n.getAttribute('data-testid');
  if (testid) return { target: testid, interactive };
  const aria = n.getAttribute('aria-label');
  if (aria) return { target: aria.slice(0, 40), interactive };
  // 大きな容器の textContent は重いので、子が少ない（葉に近い）要素だけ文字を読む
  const text = n.childElementCount > 3 ? '' : (n.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (text) return { target: Array.from(text).slice(0, 40).join(''), interactive };
  return { target: el.tagName.toLowerCase(), interactive };
}

/** 入力欄の名前。値は読まない */
export function fieldNameOf(el: Element): string {
  // React の useId は描画のたびに変わる（`_r_1s_` / `:r5:`）。欄の名前に使うと別の伝票と突き合わせられない
  const id = el.getAttribute('id');
  const stableId = id && !AUTO_ID.test(id) ? id : null;
  return (
    el.getAttribute('data-entry-field') ||
    // 明細の外の欄（車号・客名）は data-entry-field を持たない（持たせると明細の Enter 送り・焦点の復元に混ざる）。記録の名前だけここで付ける
    el.getAttribute('data-trace-field') ||
    el.getAttribute('data-testid') ||
    el.getAttribute('name') ||
    stableId ||
    el.getAttribute('data-tour') ||
    el.getAttribute('aria-label') ||
    el.getAttribute('placeholder') ||
    el.tagName.toLowerCase()
  );
}

const AUTO_ID = /^(_r_[0-9a-z]+_|:r[0-9a-z]+:)$/i;

/** 明細の何行目か（0 始まり）。明細の欄・その中の釦は data-entry-row を持つ。明細の外なら undefined */
export function fieldRowOf(el: Element): number | undefined {
  try {
    const raw = el.closest('[data-entry-row]')?.getAttribute('data-entry-row');
    if (raw == null || !/^\d{1,3}$/.test(raw)) return undefined;
    return Number(raw);
  } catch {
    return undefined;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** API の URL を路径テンプレートへ（query を落とし、数字だけ／UUID の段を {id} に） */
export function apiPathTemplate(url: string): string {
  let path = url;
  try {
    const q = path.search(/[?#]/);
    if (q >= 0) path = path.slice(0, q);
    path = path.replace(/^https?:\/\/[^/]+/i, '');
    return path
      .split('/')
      .map((seg) => (/^\d+$/.test(seg) || UUID.test(seg) ? '{id}' : seg))
      .join('/');
  } catch {
    return '';
  }
}

/** これ以上かかった API は成功した GET でも記録する（遅さの調査材料） */
export const API_SLOW_MS = 1000;

/**
 * API 計時を残すか。行の大半は成功した速い GET（ポーリング）なので外す。
 * 残す: GET 以外／失敗（4xx・5xx・通信失敗=0）／遅い（API_SLOW_MS 以上）
 */
export function shouldRecordApi(method: string, status: number, ms: number | undefined): boolean {
  if (method.toUpperCase() !== 'GET') return true;
  if (status === 0 || status >= 400) return true;
  return ms !== undefined && ms >= API_SLOW_MS;
}

/** 軌跡自身の通信は API 計時から外す（記録が記録を呼ぶ循環を避ける） */
export function isPcTracePath(path: string): boolean {
  return /(^|\/)pc-trace(\/|$)/.test(path);
}

/** 同じ target を 1 秒に 3 回目から連打とする。状態は小さな Map だけ */
export function createRageDetector(windowMs = 1000, threshold = 3) {
  const hits = new Map<string, number[]>();
  return (target: string, now: number): boolean => {
    const arr = (hits.get(target) ?? []).filter((t) => now - t <= windowMs);
    arr.push(now);
    hits.set(target, arr);
    if (hits.size > 50) {
      for (const [k, v] of hits) if (now - v[v.length - 1] > windowMs) hits.delete(k);
    }
    return arr.length >= threshold;
  };
}

/** KEY イベントにする物（F1〜F12 / Enter / Escape） */
export function traceKeyName(key: string): string | null {
  if (key === 'Enter' || key === 'Escape') return key;
  return /^F([1-9]|1[0-2])$/.test(key) ? key : null;
}

export type OverflowSide = 'right' | 'bottom' | 'left' | 'top';
export interface LayoutSnapshot {
  vw: number; vh: number; dpr: number; zoom: number; clipped: string[]; scrollbars: boolean;
  /** 出た区画ごとの辺と、出た量（px・整数）。区画の名前と数字だけ */
  overflow: { region: string; side: OverflowSide; px: number }[];
  /** 開単頁がいま描いている配置（右栏＝rail／元の配置＝classic・大王 2026-11-18 問答卡「先に開関を出して、軌跡で新旧を比べてから改める」） */
  entryLayout: EntryLayoutTrace;
  /** 開単頁左側の見た目（utils/entrySkin の 5 種。属性なし＝classic・大王 2026-11-19） */
  entrySkin: string;
}

export type EntryLayoutTrace = 'rail' | 'classic';

/** 見えている開単頁が右栏で描かれているか（隠れた別タブの開単頁は数えない） */
export function entryLayoutOf(root: ParentNode): EntryLayoutTrace {
  try {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('.entry-form--rail'))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) return 'rail';
    }
  } catch { /* 捨てる */ }
  return 'classic';
}

/** 見えている開単頁の見た目（根の data-entry-skin。無ければ元のまま＝classic） */
export function entrySkinOf(root: ParentNode): string {
  try {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('.entry-form'))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        const v = el.getAttribute('data-entry-skin');
        return v && /^[a-z0-9]{1,16}$/.test(v) ? v : 'classic';
      }
    }
  } catch { /* 捨てる */ }
  return 'classic';
}

/** 画面の寸法と、視口から出ている区画の名前。`data-trace-region` の区画だけを見る */
export function measureLayout(root: ParentNode, win: Window = window): LayoutSnapshot {
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  const clipped: string[] = [];
  const overflow: LayoutSnapshot['overflow'] = [];
  try {
    root.querySelectorAll<HTMLElement>('[data-trace-region]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      if (r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1) {
        const name = el.getAttribute('data-trace-region');
        if (name && !clipped.includes(name)) {
          clipped.push(name);
          const sides: [OverflowSide, number][] = [['right', r.right - vw], ['bottom', r.bottom - vh], ['left', -r.left], ['top', -r.top]];
          for (const [side, d] of sides) if (d > 1) overflow.push({ region: name, side, px: Math.round(d) });
        }
      }
    });
  } catch { /* 捨てる */ }
  const de = win.document.documentElement;
  return {
    vw, vh,
    dpr: win.devicePixelRatio || 1,
    zoom: win.outerWidth > 0 ? Math.round((win.outerWidth / vw) * 100) / 100 : 1,
    clipped,
    overflow,
    scrollbars: de.scrollHeight > vh + 1 || de.scrollWidth > vw + 1,
    entryLayout: entryLayoutOf(root),
    entrySkin: entrySkinOf(root),
  };
}
