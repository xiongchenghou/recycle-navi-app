/**
 * 入口（大王 11-19 草稿 GBVx6REfHqGVhnCNWnWRtx）の判定だけ。Office に触る本体は main.ts の wireEntry。
 * 共有ランタイム＝面板・大窓・タブのボタン・近道が同じ JS。無い古い Excel（Win 2102 / Mac 16.55 より前）は自動で開かず、面板の「開単」で開く
 */
export function sharedRuntime(o: any): boolean {
  try { return !!o?.context?.requirements?.isSetSupported?.('SharedRuntime', '1.1'); } catch { return false; }
}

/** Excel を開いてから大窓を自動で出すまで（面板の読み込みが落ち着くのを待つ） */
export const AUTO_OPEN_MS = 600;

/** 配信役（本機 https://localhost:3100）が止まっていると、大窓は Office の黄色い「アドイン エラー」だけになる。開く前に確かめる */
export const SERVER_DOWN = 'この PC の開単パネル（配信役）が応答しません。10 秒ほど待って もう一度「開単」を押してください。直らなければ スタート →「Excel パネル修復」';
export async function reachable(url: string, f: typeof fetch = fetch, ms = 2500): Promise<boolean> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try { return (await f(url, { method: 'HEAD', cache: 'no-store', signal: c.signal })).ok; } catch { return false; } finally { clearTimeout(t); }
}
