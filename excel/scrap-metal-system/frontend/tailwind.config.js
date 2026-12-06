/** @type {import('tailwindcss').Config} */

/** index.css の CSS 変数を Tailwind の一等トークンとして登録するヘルパー */
const cssVar = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
    // テストファイルはスキャンしない。テストの文字列（*.test.ts が raw import で
    // 読む JSX の断片や、アサーション用のテンプレートリテラル `[@media${cond}]:...` 等）
    // は実際に描画されるクラス名ではないのに、Tailwind の候補抽出は JS を評価せず
    // 生テキストを見るだけなので拾ってしまう。`${cond}` の `$` を含む断片が
    // 壊れた `@media$` ルールとして生成され、本番ビルドで esbuild の CSS minify が
    // 構文エラー警告を出していた（2026-09-02 実測）。
    "!./src/**/*.test.{js,ts,jsx,tsx}",
  ],
  darkMode: 'selector',
  theme: {
    extend: {
      fontFamily: {
        // 書体の実体は index.css の `--font-sans`（`<html lang>` で中文/日本語/英文に切り替わる）。
        // ここに書体名を並べ直すと lang の切替を素通りするので、変数のまま渡すこと。
        sans: ['var(--font-sans)'],
      },
      // ─── 押下寸法（index.css の --touch-min と同期）───
      // `max-md:min-h-touch` の形で使う。手機だけ持ち上げ、PC は従来のまま。
      // ⚠️ `min-h-touch md:min-h-0` の対は禁じ手 — PC 側に `min-height:0` が出力され、
      //    呼び出し側の寸法を打ち消す（実測事故 2 件。守衛は touchTargetIdiom.guard.test.ts）。
      // 値を変えるときは index.css の --touch-min 1 行で全部動く。
      minHeight: {
        touch: 'var(--touch-min)',
      },
      minWidth: {
        touch: 'var(--touch-min)',
      },
      // ⚠️ `<tr>` には min-height が効かない（表の行は高さの解決が別系統）。
      //    行そのものが押下対象になる表のために height 版も要る。
      height: {
        touch: 'var(--touch-min)',
      },
      width: {
        touch: 'var(--touch-min)',
      },
      // ─── セマンティックカラー（index.css の CSS 変数と同期、light/dark 自動追従） ───
      // 例: bg-surface-card / text-content-secondary / border-line
      colors: {
        surface: {
          DEFAULT: cssVar('layout-bg'),
          content: cssVar('content-bg'),
          card: cssVar('card-bg'),
          alt: cssVar('card-alt'),
          hover: cssVar('hover-bg'),
          input: cssVar('input-bg'),
          'table-header': cssVar('table-header'),
          'table-stripe': cssVar('table-stripe'),
          badge: cssVar('badge-bg'),
          skeleton: cssVar('skeleton'),
        },
        content: {
          DEFAULT: cssVar('text-primary'),
          secondary: cssVar('text-secondary'),
          tertiary: cssVar('text-tertiary'),
          heading: cssVar('text-heading'),
        },
        line: {
          DEFAULT: cssVar('border-color'),
          strong: cssVar('border-strong'),
        },
        // Apple 蓝（大王 2026-10-08）: `blue-*` の一括置換。600=#0071e3（白字 4.6:1）、深色は 400=#2997ff
        blue: { 50: '#f0f7ff', 100: '#e1efff', 200: '#c2dfff', 300: '#85bfff', 400: '#2997ff', 500: '#0071e3', 600: '#0071e3', 700: '#0066cc', 800: '#0058b0', 900: '#004a94', 950: '#002e5c' },
        // 日本ナンバープレート緑（ブランド語義色 — PlateCard 参照）
        plate: {
          frame: '#1B6B3A',
          num: '#0a5020',
        },
      },
      // ─── 字階: text-[10px]×172 / text-[11px]×39 / text-[9px]×12 を正規トークン化 ───
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '0.875rem' }],  // 11px
        '3xs': ['0.625rem', { lineHeight: '0.75rem' }],    // 10px
        '4xs': ['0.5625rem', { lineHeight: '0.6875rem' }], // 9px
      },
      // ─── z-index 令牌表: z-[9999] 等の任意値増殖を止める ───
      zIndex: {
        dropdown: '30',
        sticky: '40',
        overlay: '50',
        modal: '60',
        popover: '70',
        toast: '80',
        max: '90',
      },
    },
  },
  plugins: [],
}
