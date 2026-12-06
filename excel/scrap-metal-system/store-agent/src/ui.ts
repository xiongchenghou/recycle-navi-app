import http from 'node:http';
import { ApiError } from './api';
import type { DaemonView } from './daemon';

/**
 * 本機だけの画面（http://127.0.0.1:47820/）。登録の 6 桁を打つ・いまの様子を見る。
 *
 * <ul>
 *   <li>🔴 127.0.0.1 だけで待つ（社内 LAN からも見えない）。Host が本機でない要求は断る（DNS rebinding 対策）。
 *       POST は Origin が本機の時だけ（よそのページから勝手に送らせない）</li>
 *   <li>鍵はこの画面のどこにも出さない</li>
 * </ul>
 */
export interface UiDeps {
  port: number;
  view: () => DaemonView;
  enroll: (code: string) => Promise<void>;
}

const STATE_LABEL: Record<string, string> = {
  OFF: '使わない', STANDBY: '待機中（別の PC が担当）', RUNNING: '動作中', STARTING: '起動中', RESTARTING: '起こし直し中',
  STOPPED: '停止', BLOCKED_LEGACY: '止めています（旧来の代理）', CONFIG_MISSING: '設定が足りません',
  NOT_INSTALLED: 'この版には未収録', OFFLINE: 'サーバーにつながりません',
};
const MODULE_LABEL: Record<string, string> = { PRINT_SCAN: '印刷・スキャン', YARD: '来場カメラ', CAMERA: '監視カメラ', SCALE: '秤' };

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function renderPage(v: DaemonView, notice: string | null = null): string {
  const body = v.enrolled
    ? `<h1>店舗アプリ</h1>
<p class="ok">登録済み: <b>${esc(v.terminalName ?? '（名前を読み込み中）')}</b></p>
<table>${Object.entries(v.modules).map(([m, s]) => `<tr><th>${esc(MODULE_LABEL[m] ?? m)}</th><td>${esc(STATE_LABEL[s.state] ?? s.state)}${s.message ? `<div class="sub">${esc(s.message)}</div>` : ''}</td></tr>`).join('') || '<tr><td>読み込み中…</td></tr>'}</table>
<p class="sub">最後の接続: ${v.lastHeartbeatAt ? esc(new Date(v.lastHeartbeatAt).toLocaleString('ja-JP')) : 'まだ'}</p>`
    : `<h1>店舗アプリの登録</h1>
<p>事務所の画面「設定 → 店舗アプリ」で出した <b>6 桁のコード</b>を入れてください。</p>
<form method="post" action="/enroll"><input name="code" inputmode="numeric" pattern="[0-9 ]*" maxlength="7" autofocus autocomplete="off" aria-label="6 桁のコード"><button>登録する</button></form>`;
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="10"><title>店舗アプリ</title><style>
body{font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#1f2937}
input{font-size:28px;letter-spacing:.3em;width:8em;padding:6px 10px}button{font-size:20px;padding:8px 20px;margin-left:8px}
table{border-collapse:collapse;width:100%}th,td{text-align:left;border-bottom:1px solid #e5e7eb;padding:8px}
.sub{color:#6b7280;font-size:13px}.ok{color:#047857}.err{color:#b91c1c;font-weight:600}</style></head><body>
${notice ? `<p class="err" role="alert">${esc(notice)}</p>` : v.lastError ? `<p class="err" role="alert">${esc(v.lastError)}</p>` : ''}${body}</body></html>`;
}

export function isLocalRequest(req: Pick<http.IncomingMessage, 'headers' | 'method'>, port: number): boolean {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(String(req.headers.host ?? ''))) return false;
  if (req.method === 'POST') {
    const origin = req.headers.origin;
    if (origin !== undefined && !hosts.map(h => `http://${h}`).includes(String(origin))) return false;
  }
  return true;
}

export function startUi(deps: UiDeps): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const send = (status: number, html: string) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
      res.end(html);
    };
    if (!isLocalRequest(req, deps.port)) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === 'GET' && (req.url === '/' || req.url === '')) {
      send(200, renderPage(deps.view()));
      return;
    }
    if (req.method === 'POST' && req.url === '/enroll') {
      let raw = '';
      req.setEncoding('utf8');
      req.on('data', (c: string) => { if (raw.length < 1024) raw += c; });
      req.on('end', () => {
        const code = new URLSearchParams(raw).get('code') ?? '';
        deps.enroll(code).then(
          () => { res.writeHead(303, { Location: '/' }).end(); },
          (e: unknown) => send(e instanceof ApiError && e.status !== 0 ? 400 : 502,
            renderPage(deps.view(), e instanceof Error ? e.message : '登録できませんでした')),
        );
      });
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: deps.port, exclusive: true }, () => resolve(server));
  });
}
