// frontend/eslint.config.js の写し（react / jsx-a11y を除いたもの）。
// このパッケージは CommonJS（package.json に "type": "module" が無い）なので、
// flat config も require で書く。依存4つはすべて CJS エントリを持つ。
const js = require('@eslint/js');
const tseslint = require('typescript-eslint');
const unusedImports = require('eslint-plugin-unused-imports');
const prettier = require('eslint-config-prettier');

module.exports = tseslint.config(
  { ignores: ['dist/', 'node_modules/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      globals: {
        // Node の実行環境。@types/node と重複するが eslint は型を見ないので別途要る。
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        fetch: 'readonly',
        AbortController: 'readonly',
        AbortSignal: 'readonly',
        URL: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
      },
    },
    plugins: {
      'unused-imports': unusedImports,
    },
    rules: {
      'unused-imports/no-unused-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // 新規コードなので frontend より 1 段きつい: any は書かない。
      // 外部から来る JSON / XML / IPP は unknown で受けて手で絞る。
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': 'off',
    },
  },
  prettier
);
