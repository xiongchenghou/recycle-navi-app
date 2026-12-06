/**
 * 要求ごとの番号と、後端が返す「サーバーで何 ms かかったか」（無感監視 第 4 歩・大王 2026-11-20）。
 *
 * <p>開単頁の軌跡（pc-trace）は待ち時間をブラウザの時計でしか持っていなかった。
 * 後端は {@code ServerTimingFilter} が受けた瞬間から返すまでの ms を {@link SERVER_MS_HEADER} で返す
 * （CORS の exposedHeaders に載せてあるので、別オリジンの前端からも読める）。
 * 「総共等了几毫秒，其中服务器几毫秒」を 1 件の API 事象で言えるようにする。</p>
 *
 * <ul>
 *   <li>番号は乱数 12 桁（16 進）だけ。客・伝票・人の情報は混ぜない。</li>
 *   <li>🔴 番号の頭は<b>もともと Authorization を付ける要求にだけ</b>付ける —— 独自の頭は CORS の事前確認（preflight）を呼ぶ。
 *       認証頭の付いた要求は元から事前確認つきなので増えないが、無認証の公開頁（行情の頁など）の GET に付けると往復が 1 回増える。</li>
 * </ul>
 */
export const REQUEST_ID_HEADER = 'X-Request-Id';
export const SERVER_MS_HEADER = 'X-Server-Ms';
/** これより大きい値は壊れた頭として捨てる（nginx は 60 秒で切る・長ポーリングは 26 秒） */
const SERVER_MS_MAX = 600_000;

export function newRequestId(): string {
  try {
    const b = new Uint8Array(6);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  } catch {
    return Math.floor(Math.random() * 0xffffffffffff).toString(16).padStart(12, '0');
  }
}

/** 番号の形（12 桁の 16 進）。外から来た文字列をそのまま記録へ書かないための門 */
export function isRequestId(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{12}$/.test(v);
}

type HeaderBag = { get?: (name: string) => unknown } & Record<string, unknown>;

/** axios の頭（AxiosHeaders か素の物）から 1 つ読む。大文字小文字を問わない。読めなければ undefined */
export function readHeader(headers: unknown, name: string): unknown {
  try {
    if (!headers || typeof headers !== 'object') return undefined;
    const h = headers as HeaderBag;
    if (typeof h.get === 'function') {
      const v = h.get(name);
      if (v !== undefined && v !== null) return v;
    }
    const lower = name.toLowerCase();
    for (const k of Object.keys(h)) if (k.toLowerCase() === lower) return h[k];
    return undefined;
  } catch {
    return undefined;
  }
}

/** 応答の頭から「サーバーの ms」。無い・数字でない・範囲外は undefined（古い後端・頭を通さない経路） */
export function serverMsOf(headers: unknown): number | undefined {
  const raw = readHeader(headers, SERVER_MS_HEADER);
  const s = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{1,6}$/.test(s)) return undefined;
  const n = Number(s);
  return n <= SERVER_MS_MAX ? n : undefined;
}
