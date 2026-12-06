/** @type {import('tailwindcss').Config} */

/** src/styles/index.css の CSS 変数を Tailwind の一等トークンとして登録する（frontend/ と同じ作法） */
const cssVar = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
    // テストの文字列（raw import・アサーション用のテンプレート）を候補として拾わない（frontend/ と同じ理由）
    '!./src/**/*.test.{js,ts,jsx,tsx}',
  ],
  // 老板娘の端末の設定に従う（切替 UI は持たない）
  darkMode: 'media',
  theme: {
    extend: {
      fontFamily: {
        sans: ['"BIZ UDPGothic"', '"Noto Sans SC"', 'Hiragino Sans', 'Meiryo', '"Microsoft YaHei"', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'Menlo', 'monospace'],
      },
      // 押下寸法。手機だけ持ち上げる: `max-md:min-h-touch`（`md:min-h-0` の対は禁じ手 — frontend/ の事故と同じ）
      minHeight: { touch: 'var(--touch-min)' },
      minWidth: { touch: 'var(--touch-min)' },
      colors: {
        surface: {
          DEFAULT: cssVar('ground'),
          card: cssVar('paper'),
          alt: cssVar('paper-2'),
        },
        content: {
          DEFAULT: cssVar('ink'),
          secondary: cssVar('ink-2'),
          muted: cssVar('muted'),
        },
        line: {
          DEFAULT: cssVar('line'),
          strong: cssVar('line-2'),
        },
        accent: {
          DEFAULT: cssVar('accent'),
          ink: cssVar('accent-ink'),
          soft: cssVar('accent-soft'),
          line: cssVar('accent-line'),
        },
        ok: { DEFAULT: cssVar('ok'), soft: cssVar('ok-bg') },
        none: { DEFAULT: cssVar('none'), soft: cssVar('none-bg') },
        warn: { DEFAULT: cssVar('warn'), soft: cssVar('warn-bg') },
        note: { DEFAULT: cssVar('note'), soft: cssVar('note-bg'), line: cssVar('note-line') },
      },
    },
  },
  plugins: [],
};
