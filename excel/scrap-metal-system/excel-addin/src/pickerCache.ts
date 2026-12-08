/**
 * 商品選択（iframe）の断網用の写し。localStorage は pickerStorage.ts でブックごとに分かれている。
 * - 品目（価格を含む）は Web の productApi.getAll の結果をそのまま残す
 * - 模板・並びは Web の組件が自分で写しを持つ（productSelectorTemplates.ts）。ここは「いつ取れたか」だけ記録する
 * - 断網の一言は古い方の時刻で言う（新しく見せない）。一度も取れていなければそう言う
 */
const PRODUCTS = 'xl.pickerProducts';
const SYNCED = 'xl.pickerSyncedAt.';
export type SyncKind = 'products' | 'templates';

export function saveProducts<T>(ls: Storage, list: T[], at: number): void {
  try { ls.setItem(PRODUCTS, JSON.stringify({ at, list })); } catch { /* 書けない環境: 写しを諦めるだけ */ }
  stampSync(ls, 'products', at);
}

export function loadProducts<T = unknown>(ls: Storage): { at: number; list: T[] } | null {
  try {
    const v = JSON.parse(ls.getItem(PRODUCTS) ?? 'null') as { at?: unknown; list?: unknown } | null;
    return v && typeof v.at === 'number' && Array.isArray(v.list) ? { at: v.at, list: v.list as T[] } : null;
  } catch { return null; }
}

export function stampSync(ls: Storage, kind: SyncKind, at: number): void {
  try { ls.setItem(SYNCED + kind, String(at)); } catch { /* 同上 */ }
}

function stampOf(ls: Storage, kind: SyncKind): number | null {
  try { const n = Number(ls.getItem(SYNCED + kind)); return Number.isFinite(n) && n > 0 ? n : null; } catch { return null; }
}

const p2 = (n: number) => String(n).padStart(2, '0');
export function clockLabel(at: number, now: number): string {
  const d = new Date(at), n = new Date(now);
  const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  return d.toDateString() === n.toDateString() ? hm : `${d.getMonth() + 1}/${p2(d.getDate())} ${hm}`;
}

export function offlineNote(ls: Storage, now: number): string {
  const ts = [stampOf(ls, 'products'), stampOf(ls, 'templates')];
  if (ts[0] == null) return 'ネットにつながりません。この本機にはまだ品目の写しがありません';
  const oldest = Math.min(...ts.filter((t): t is number => t != null));
  return `ネットにつながりません。${clockLabel(oldest, now)} の内容（品目・価格・並び）で表示しています`;
}

/** 届かなかった（axios の誤り）: 応答なし、または本機の小服務（local-host/server.mjs は上流不通で 502）や関所が 502・503・504。
 *  面板の sync.ts unreachable と同じ口径。後端が答えた 401/404/500 は断網ではない */
export function cutOff(e: { response?: { status?: number } } | null | undefined): boolean {
  const s = e?.response?.status;
  return !e?.response || s === 502 || s === 503 || s === 504;
}

/* 分類・★（GET）の写し。断網だと Web の組件は分類が取れず、品目の文字で組み直して並びが変わる
   （11-18 真 Excel: 断網 63 件・「真鍮・砲金」組が出た／つながると 62 件）。帯の「○時○分の内容」を本当にする */
const KEPT_GET = [/^\/product-categories$/, /^\/favorites\/\d+$/];
export function keptGetKey(method: string | undefined, url: string | undefined): string | null {
  if (String(method).toLowerCase() !== 'get' || !url) return null;
  const path = url.split('?')[0];
  return KEPT_GET.some((r) => r.test(path)) ? `xl.pickerGet.${path}` : null;
}
export function keepGet(ls: Storage, method: string | undefined, url: string | undefined, data: unknown): void {
  const k = keptGetKey(method, url);
  if (!k) return;
  try { ls.setItem(k, JSON.stringify(data)); } catch { /* 容量切れ: 写さないだけ */ }
}
export function recallGet(ls: Storage, method: string | undefined, url: string | undefined): unknown {
  const k = keptGetKey(method, url);
  if (!k) return null;
  try { const v = ls.getItem(k); return v == null ? null : JSON.parse(v); } catch { return null; }
}
