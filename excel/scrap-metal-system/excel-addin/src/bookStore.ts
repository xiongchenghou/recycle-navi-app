/**
 * ブックごとのブラウザ保存。アドインのブラウザ保存（localStorage）は同じ PC の Excel 全部で 1 つなので、
 * 開いていた標签（xl.tabs）や Web の印（xl.webSeen）を共用の鍵に置くと、2 冊目が 1 冊目の標签を戻した（11-18 実機）。
 * 鍵に端末ID（_端末 B1・ブックごと・コピーすると取り直す deviceIdentity.ts）を付けて分ける。
 * ログイン（xl.session）・品目の缓存・この PC の印（xl.machine）は PC で 1 つのままでよい。
 */
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

/** 端末ID が分からない（まだ取れていない・ブラウザ版）時は前の共用の鍵 */
export const bookKey = (base: string, deviceId: string) => (deviceId ? `${base}@${deviceId}` : base);

/** このブックの分を読む。無くて前の版の共用の分があれば、最初に開いたこの 1 冊が引き取る（共用の鍵は消す） */
export function loadForBook<T>(s: Store, base: string, deviceId: string, fallback: T): T {
  try {
    const key = bookKey(base, deviceId);
    let raw = s.getItem(key);
    if (raw == null && key !== base) {
      const old = s.getItem(base);
      if (old != null) { s.setItem(key, old); s.removeItem(base); raw = old; }
    }
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
