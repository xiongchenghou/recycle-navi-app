import nodeHttp from 'node:http';
import nodeHttps from 'node:https';
import { URL } from 'node:url';

/**
 * LAN 上の機器（複合機）への HTTP。バイナリの本体をそのまま扱い、
 * リクエストごとにタイムアウトを持つ。
 *
 * 🔴 **`rejectUnauthorized: false` はこのファイルにしか無い。**
 * LAN の機器は自己署名証明書を出すので検証を切る必要があるが、
 * `NODE_TLS_REJECT_UNAUTHORIZED=0` のような**全域**の切り方をすると
 * `api.recycle-navi.co.jp`（免許証の画像が通る経路）まで無防備になる（R12）。
 * クラウド API 側は `api/client.ts` が素の `fetch` を使う ＝ 検証は既定のまま。
 * `tlsScope.test.ts` がこのファイル以外に `rejectUnauthorized` が現れないことを固定している。
 */

export interface LanRequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
  timeoutMs: number;
  /** 応答本体の上限。超えたら中断する（暴走した機器で記憶を食い潰さない）。 */
  maxBytes?: number;
}

export interface LanResponse {
  status: number;
  headers: nodeHttp.IncomingHttpHeaders;
  body: Buffer;
}

export type LanHttp = (opts: LanRequestOptions) => Promise<LanResponse>;

const DEFAULT_MAX_BYTES = 40 * 1024 * 1024;

export const lanHttp: LanHttp = (opts) =>
  new Promise<LanResponse>((resolve, reject) => {
    const url = new URL(opts.url);
    const isHttps = url.protocol === 'https:';
    const transport = isHttps ? nodeHttps : nodeHttp;
    const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
    const body = typeof opts.body === 'string' ? Buffer.from(opts.body, 'utf8') : opts.body;

    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port === '' ? undefined : Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: opts.method ?? 'GET',
        headers: {
          ...(opts.headers ?? {}),
          ...(body ? { 'Content-Length': String(body.length) } : {}),
        },
        // ⚠️ ここだけ。理由はファイル冒頭。
        ...(isHttps ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy();
            reject(Object.assign(new Error(`response larger than ${maxBytes} bytes`), { code: 'EMSGSIZE' }));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
        });
        res.on('error', reject);
      }
    );

    req.setTimeout(opts.timeoutMs, () => {
      req.destroy(Object.assign(new Error(`timeout after ${opts.timeoutMs}ms`), { code: 'ETIMEDOUT' }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

/** ヘッダを1本の文字列にする（node は配列で返すことがある）。 */
export function headerValue(headers: nodeHttp.IncomingHttpHeaders, name: string): string | undefined {
  const v = headers[name.toLowerCase()];
  if (Array.isArray(v)) return v[0];
  return v;
}
