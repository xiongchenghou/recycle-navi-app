import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // 注文システムの前端（5173）と同時に動かすので 1 つずらす
    port: 5174,
    proxy: {
      '/api': {
        // 同じ機で複数の後端を並べて動かす窓があるので、向き先は環境変数で差し替えられるようにする
        target: process.env.API_PROXY_TARGET || 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  test: {
    // 並行作業の git worktree は .claude/worktrees/ 配下にこのディレクトリの中で作られる。
    // vitest の既定 include はそこまで歩いて別ブランチのテストを一緒に走らせてしまう（frontend/ と同じ理由）。
    exclude: ['**/node_modules/**', '**/dist/**', '**/.claude/**'],
    // jsdom 30 + vitest 4 では localStorage が無い。メモリ上の Storage を差す（frontend/ の手当てと同じ）
    setupFiles: ['./src/test/setup.ts'],
    css: true,
  },
})
