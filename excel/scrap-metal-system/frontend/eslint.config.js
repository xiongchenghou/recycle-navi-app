import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import unusedImports from 'eslint-plugin-unused-imports';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  { ignores: ['dist/', 'node_modules/', 'figma_code/', 'src/field/protocol/**/*.mjs'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'jsx-a11y': jsxA11y,
      'unused-imports': unusedImports,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      'unused-imports/no-unused-imports': 'error',
      // 現場のタッチ入力UXとして意図的に使用しているため無効化
      'jsx-a11y/no-autofocus': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // 既存コードベースの現状に合わせて段階的に厳格化する
      '@typescript-eslint/no-explicit-any': 'warn',
      'jsx-a11y/label-has-associated-control': 'warn',
      'jsx-a11y/click-events-have-key-events': 'warn',
      'jsx-a11y/no-static-element-interactions': 'warn',
      'jsx-a11y/no-noninteractive-element-interactions': 'warn',
    },
  },
  // 原生の部品を増やさない（UI 横切清扫 第 6 批・稿 Q5H12HDiUehjaxayZPRVqz・裁定 199）
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/**/*.guard.test.{ts,tsx}'],
    rules: {
      // window.confirm / alert / prompt（画面の中の確認は useConfirm）
      'no-alert': 'error',
      'no-restricted-syntax': ['error',
        {
          selector: "JSXOpeningElement[name.name='select']",
          message: '原生の <select> は使わない。SelectField / SelectMenu / Segmented を使う。',
        },
        {
          selector: "JSXOpeningElement[name.name=/^(input|Input)$/] > JSXAttribute[name.name='type'][value.value=/^(date|month|week|time|datetime-local)$/]",
          message: '原生の日付・時刻入力は使わない。DateField / MonthButton を使う。',
        },
        {
          selector: "JSXOpeningElement[name.name=/^(input|Input)$/] > JSXAttribute[name.name='type'] > JSXExpressionContainer",
          message: 'input の type を式で渡さない（date が素通りする）。固定の文字で書く。',
        },
      ],
    },
  },
  // 🔴 例外は理由つきでここにだけ足す
  {
    files: [
      'src/components/SlipForm.tsx', // 日付 1・下拉 1。開単画面の改版が持っている（11-06 時点）。あの便で外す
      'src/components/SlipSplitBoard.tsx', // 下拉 1。拆单 B2-4 の合流待ち。あの便で外す
      'src/pages/CounterScreenPage.tsx', // ADMIN の録画再生の開始時刻。時刻の部品がまだ無い
      'src/components/ui/Input.tsx', // 部品そのもの。type を受け渡す。上の 2 条が呼び出し側を見る
    ],
    rules: { 'no-restricted-syntax': 'off' },
  },
  prettier,
);
