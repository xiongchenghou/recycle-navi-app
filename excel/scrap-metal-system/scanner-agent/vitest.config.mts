import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',

    // 並行作業の git worktree は .claude/worktrees/ 配下にこのディレクトリの中で作られる。
    // vitest の既定 include はそこまで歩いて別ブランチのテストを一緒に走らせてしまい、
    // 件数が化けて「緑かどうか」の判断が意味を失う（frontend/vite.config.ts に同じ罠の記録がある）。
    exclude: ['**/node_modules/**', '**/dist/**', '**/.claude/**'],
  },
});
