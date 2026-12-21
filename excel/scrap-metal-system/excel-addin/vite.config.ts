import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertFrontendDeps } from './scripts/frontendDeps.mjs';
import { hostedPlugin } from './scripts/hosted.mjs';

// 商品選択は frontend/node_modules で組む。無い・react の版違いなら別の node_modules を拾う前に止める（vite build・dev・vitest 共通）
assertFrontendDeps();

// Office は加载项を https でしか読まない。本地は office-addin-dev-certs の証明書（npm run certs）を使う。
const certDir = path.join(os.homedir(), '.office-addin-dev-certs');
// NO_HTTPS=1 PORT=3101: 浏览器だけで画面を見る用（Excel には使えない）
const https = !process.env.NO_HTTPS && fs.existsSync(path.join(certDir, 'localhost.crt'))
  ? { cert: fs.readFileSync(path.join(certDir, 'localhost.crt')), key: fs.readFileSync(path.join(certDir, 'localhost.key')) }
  : undefined;

/** dev 限定: 面板が測った所要時間を受け取り、終端と logs/metrics.jsonl に残す（Mac の Excel 内は devtools が見えないため） */
function metricsSink() {
  return {
    name: 'excel-addin-metrics-sink',
    configureServer(server: { middlewares: { use: (p: string, h: (req: any, res: any) => void) => void } }) {
      const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'logs', 'metrics.jsonl');
      server.middlewares.use('/__metrics', (req, res) => {
        let body = '';
        req.on('data', (c: Buffer) => { body += c; });
        req.on('end', () => {
          fs.mkdirSync(path.dirname(out), { recursive: true });
          fs.appendFileSync(out, body.trim() + '\n');
          console.log('[metrics]', body.trim());
          res.statusCode = 204;
          res.end();
        });
      });
    },
  };
}

export default defineConfig({
  // 商品選択（picker.html）は Web の ProductSelector そのもの。frontend の書き方（自動 JSX・@ 別名・__APP_VERSION__）に合わせる
  esbuild: { jsx: 'automatic' },
  define: { __APP_VERSION__: JSON.stringify('excel-addin') },
  resolve: {
    alias: [
      // React 等は frontend/node_modules の 1 本だけ（版は frontend の锁文件のまま・2 本あると hooks が壊れる）
      { find: /^(react|react-dom)(\/.*)?$/, replacement: fileURLToPath(new URL('../frontend/node_modules/', import.meta.url)) + '$1$2' },
      { find: /^@\//, replacement: fileURLToPath(new URL('../frontend/src/', import.meta.url)) },
      // 金額の口径は Web と同じ 1 本（複製しない）。後端 SlipTaxCalculator と同値で守られている
      { find: '@calc', replacement: fileURLToPath(new URL('../frontend/src/utils/calculation.ts', import.meta.url)) },
      // 品名の検索も Web と同じ 1 本（かな・ローマ字・拼音・頭文字）。複製しない
      { find: '@search', replacement: fileURLToPath(new URL('../frontend/src/utils/productSearch.ts', import.meta.url)) },
      // 画面の言語の種類と既定（中文）も Web と同じ 1 本（大王 09-01・11-18）
      { find: '@locales', replacement: fileURLToPath(new URL('../frontend/src/i18n/types.ts', import.meta.url)) },
      // 照合テスト専用（cash.web.test.ts）: 面板の「渡す現金」が Web の cashHandOverFace と同じかを毎回比べる
      { find: '@cash', replacement: fileURLToPath(new URL('../frontend/src/utils/slipCashAdjustments.ts', import.meta.url)) },
    ],
  },
  // https の面板から http の本地後端は混在内容で止まる（Excel の WKWebView: "Load failed"）。
  // dev では同じ https の /api を本地後端へ転送する（VITE_API_BASE=/api）。転送先は API_PROXY（既定 8080）
  server: {
    port: Number(process.env.PORT) || 3100, strictPort: true, https,
    proxy: {
      // 後端に届かないときは本番の local-host/server.mjs と同じ 502 を返す（vite の既定は空の 500 →「後端が返事した」と見えて離線にならない）
      '/api': {
        target: process.env.API_PROXY || 'http://localhost:8080', changeOrigin: true,
        configure: (proxy: any) => proxy.on('error', (_e: unknown, _req: unknown, res: any) => {
          if (res.headersSent || typeof res.writeHead !== 'function') return;
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          res.end('api unreachable');
        }),
      },
      // office.js は本機の /office/ から読む（本番は local-host/server.mjs が写しを出す）。dev は微軟 CDN へそのまま転送
      '/office': { target: 'https://appsforoffice.microsoft.com', changeOrigin: true, rewrite: (p: string) => p.replace(/^\/office\//, '/lib/1/hosted/') },
    },
  },
  preview: { port: 3100, strictPort: true, https },
  build: {
    rollupOptions: { input: { taskpane: fileURLToPath(new URL('taskpane.html', import.meta.url)), dialog: fileURLToPath(new URL('dialog.html', import.meta.url)), picker: fileURLToPath(new URL('picker.html', import.meta.url)), notice: fileURLToPath(new URL('notice.html', import.meta.url)) } },
  },
  // 正式版（VITE_HOSTED=1・npm run build:hosted）は office.js を微軟 CDN から・後端は VITE_API_BASE（scripts/hosted.mjs）
  plugins: [metricsSink(), hostedPlugin()],
  test: { environment: 'jsdom', include: ['src/**/*.test.ts', 'local-host/**/*.test.mjs', 'scripts/**/*.test.mjs'] },
} as any);
