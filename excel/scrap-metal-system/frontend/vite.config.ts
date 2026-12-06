import { defineConfig, type HtmlTagDescriptor, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { execSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { buildReleaseNotes } from './src/utils/releaseNotes'

/**
 * 前端の版（OCR 使用統計の「版の前後比較」に使う・V159）。後端の白名单（小文字の機械の語・数字 5 つ以上の連続は不可）に合わせる。
 * 形: `b2026-10-18.0215.g<sha7>`。sha は Vercel の環境変数 → git の順に取り、取れなければ時刻だけ（Vercel CLI の上げ荷は .git を持たない）。
 */
function appVersion(): string {
  const d = new Date(Date.now() + 9 * 3600_000).toISOString();   // JST
  const stamp = `${d.slice(0, 10)}.${d.slice(11, 13)}${d.slice(14, 16)}`;
  let sha = (process.env.VERCEL_GIT_COMMIT_SHA ?? '').slice(0, 7);
  if (!sha) {
    try { sha = execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { sha = ''; }
  }
  // 数字の 5 連続は番号とみなされて弾かれるので、4 桁ごとに区切る
  const safe = sha.toLowerCase().replace(/[^a-f0-9]/g, '').replace(/([0-9]{4})(?=[0-9])/g, '$1-');
  return safe ? `b${stamp}.g${safe}` : `b${stamp}`;
}

/**
 * B6（2026-11-18）: 本体（App）と「今の言語の表」を HTML の時点で先に取りに行かせる。
 *
 * <p>main.tsx は両方を import() で読む。何もしないと入口の塊を実行し終えてから
 * ようやく取りに行く滝になり、中文（既定）の初回表示がほとんど速くならない
 * （限速 10MB/s・往復 40ms の実測で 649→620ms）。ここで modulepreload を差しておくと入口と並んで落ちてくる。</p>
 *
 * <p>言語の判定は index.html の lang 決めと同じ（'layout-settings' の locale、読めなければ中文）。
 * 日本語は入口に入っている（代替言語）ので差さない。外れても損は先読み 1 本だけで、表示は変わらない。</p>
 */
function preloadAppAndLocale(): Plugin {
  return {
    name: 'preload-app-and-locale',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return;
        const chunks = Object.values(bundle).filter((c) => c.type === 'chunk');
        // facadeModuleId は塊が他の模块と合わさると null になる（App がそう）ので、中身の模块で探す
        const byModule = (suffix: string) => chunks.find((c) => c.moduleIds.some((id) => id.endsWith(suffix)));
        const base = '/';
        const app = byModule('/src/App.tsx');
        const tags: HtmlTagDescriptor[] = [];
        if (app) {
          // App と、App が静的に読む塊。入口とその依存は Vite がもう差しているので除く
          const already = new Set<string>();
          chunks.filter((c) => c.isEntry).forEach((c) => { already.add(c.fileName); c.imports.forEach((f) => already.add(f)); });
          const seen = new Set<string>();
          const css = new Set<string>();
          const walk = (file: string) => {
            if (seen.has(file) || already.has(file)) return;
            const c = chunks.find((x) => x.fileName === file);
            if (!c) return;
            seen.add(file);
            c.viteMetadata?.importedCss.forEach((f) => css.add(f));
            c.imports.forEach(walk);
          };
          walk(app.fileName);
          seen.forEach((file) => tags.push({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: base + file }, injectTo: 'head' }));
          // CSS も Vite は crossOrigin='' で差す。合わせないと先読みが使い回されず 2 回落ちてくる
          css.forEach((file) => tags.push({ tag: 'link', attrs: { rel: 'preload', as: 'style', crossorigin: true, href: base + file }, injectTo: 'head' }));
        }
        const zh = byModule('/src/i18n/locales/zh-CN.ts');
        const en = byModule('/src/i18n/locales/en-US.ts');
        if (zh && en) {
          const map = JSON.stringify({ 'zh-CN': base + zh.fileName, 'en-US': base + en.fileName });
          // 🔴 head の先頭へ。stylesheet の後ろに置くと、CSS が落ち切るまでこの script が走らず先読みが 200ms 遅れる（実測）
          tags.push({
            tag: 'script',
            injectTo: 'head-prepend',
            children: `(function(){var m=${map},l='zh-CN';try{var s=JSON.parse(localStorage.getItem('layout-settings')||'{}');var v=s&&s.state&&s.state.locale;if(v==='ja-JP'||v==='en-US')l=v;}catch(e){}if(!m[l])return;var k=document.createElement('link');k.rel='modulepreload';k.crossOrigin='';k.href=m[l];document.head.appendChild(k);})();`,
          });
        }
        return tags;
      },
    },
  };
}

/**
 * 操作員に見せる「今回の更新内容」（大王 2026-11-19・書き方は `release-notes/README.md`・判断は `src/utils/releaseNotes.ts`）。
 *
 * <p>`release-notes/*.json` を 1 つにまとめ、①配る物の横へ `/release-notes.json` として置き、
 * ②この版が持っている id の一覧を `__RELEASE_NOTE_IDS__` として JS へ焼く。
 * 置きっぱなしの画面は「配られている一覧 − 自分が持っている id」を今回の更新として出す。</p>
 *
 * <p>🔴 ①と②は同じ 1 回の読み取りから作る（別々に読むと、焼いた id と配る一覧が食い違う）。
 * 🔴 書き損じの 1 枚で配布を止めない —— その 1 枚だけ外して警告を出す（形の検査は CI の守衛テスト）。
 * git は見ない（Vercel CLI の上げ荷は .git を持たない）。</p>
 */
function releaseNotesPlugin(): Plugin {
  const dir = fileURLToPath(new URL('./release-notes', import.meta.url));
  const read = () => {
    let names: string[] = [];
    try { names = readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { names = []; }
    const files = names.map((name) => {
      let raw: unknown = null;
      try { raw = JSON.parse(readFileSync(`${dir}/${name}`, 'utf-8')); } catch { raw = null; }
      return { id: name.replace(/\.json$/, ''), raw };
    });
    return buildReleaseNotes(files, Date.now());
  };
  const built = read();
  if (built.skipped.length) console.warn(`[release-notes] 形が崩れているので外した: ${built.skipped.join(', ')}`);
  const body = (notes: unknown) => JSON.stringify({ notes });
  return {
    name: 'release-notes',
    config: () => ({ define: { __RELEASE_NOTE_IDS__: JSON.stringify(built.notes.map((n) => n.id)) } }),
    // 開発サーバでも同じ URL で返す（その場で読み直すので、書いた 1 枚をすぐ確かめられる）
    configureServer(server) {
      server.middlewares.use('/release-notes.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(body(read().notes));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'release-notes.json', source: body(built.notes) });
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadAppAndLocale(), releaseNotesPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion()),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // 並行作業の窓が同時に dev server を立てるので、ポートと後端の宛先を環境変数で
    // 上書きできるようにしてある。**既定は従来どおり**（何も設定しなければ 5173 → 8080）。
    // 例: `VITE_DEV_PORT=5175 VITE_API_TARGET=http://localhost:8082 npm run dev -- --host`
    port: Number(process.env.VITE_DEV_PORT) || 5173,
    /**
     * トンネル越し（`*.trycloudflare.com` 等）に開くときの Host 検査。
     *
     * <p>Vite は既定で localhost 以外の Host を拒む（DNS リバインディング対策）。
     * 実機検収でトンネルを使う日だけ `VITE_ALLOWED_HOSTS` を渡して緩める。
     * ⚠️ <b>既定は据え置き</b> —— 何も設定しなければ従来どおり localhost だけ。
     * 例: `VITE_ALLOWED_HOSTS='.trycloudflare.com' npm run dev -- --host`</p>
     */
    allowedHosts: process.env.VITE_ALLOWED_HOSTS
      ? process.env.VITE_ALLOWED_HOSTS.split(',').map((h) => h.trim()).filter(Boolean)
      : undefined,
    // `--host` で LAN へ開くと iPad の実機から叩ける（受付端末の検収に要る）
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET || 'http://localhost:8080',
        changeOrigin: true,
        /**
         * 🔴 代理を通すときは `Origin` を捨てる（開発サーバー限定）。
         *
         * <p>`changeOrigin` が書き換えるのは `Host` だけで、`Origin` は
         * ブラウザが付けたまま後端へ届く。トンネル越し（`*.trycloudflare.com`）や
         * LAN の IP で開くと、その Origin は後端の白名単
         * （`app.cors.origins`、既定 `http://localhost:*`）に当たらないので
         * Spring が <b>403 Invalid CORS request</b> を返す。</p>
         *
         * <p>画面には「登录请求被拒绝」としか出ず、パスワードの誤りと
         * 見分けがつかない —— 2026-09-15 の実機検収で実際に 30 分溶かした
         * （curl は Origin を付けないので 200 が返り、「後端は正常」と誤診した）。</p>
         *
         * <p>代理が転送する時点でこれは<b>サーバー間の通信</b>であって
         * ブラウザの同一生成元方針の対象ではないので、Origin を落とすのが正しい。
         * こうしておくと<b>トンネルの URL が毎回変わっても後端を再起動しなくてよい</b>。</p>
         *
         * <p>⚠️ これは `vite.config.ts` の dev server だけの話。本番は Vercel が
         * 静的配信し、API は `api.recycle-navi.co.jp` を直に叩くので
         * 後端の CORS 白名単がそのまま効く（この設定は本番へ 1 バイトも出ない）。</p>
         */
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            proxyReq.removeHeader('origin');
          });
        },
      },
    },
  },
  test: {
    // 並行作業の git worktree は .claude/worktrees/ 配下にこのディレクトリの中で作られる。
    // vitest の既定 include はそこまで歩いて別ブランチのテストを一緒に走らせてしまい、
    // 「393 例」が「790 例」に化けて、緑かどうかの判断が意味を失う。
    exclude: ['**/node_modules/**', '**/dist/**', '**/.claude/**'],

    // B6（2026-11-18）: 本番の言語表は中文・英語が遅延読込（i18n/localeSource.ts）。テストは 3 語とも最初から持つ版へ
    // 差し替える —— 既存のテストは「言語を切り替えたらその場で訳が出る」前提。遅延そのものは i18n/lazyLocale.test.ts が見る
    alias: [{ find: /^\.\/localeSource$/, replacement: fileURLToPath(new URL('./src/i18n/localeSource.eager.ts', import.meta.url)) }],

    // vitest は既定で CSS の取り込みを空文字へ差し替える。そのため
    // `import css from '../styles/index.css?raw'` が **黙って空** になり、
    // CSS を読む guard テストが「何も見ていないのに緑」になっていた
    // （lockedStateFace.guard.test.ts の .not.toContain 2本が実際にその状態だった）。
    // 実際に処理させて、CSS を見るテストが本当に見るようにする。
    css: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'ui-vendor': ['@dnd-kit/core', '@dnd-kit/sortable', '@dnd-kit/utilities', 'sonner'],
          'data-vendor': ['axios', 'zustand'],
        },
      },
    },
  },
})
