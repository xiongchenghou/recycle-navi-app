/**
 * Web の選品窓テスト（frontend の 30 ファイル）を、加載項と同じ「ブックごとの本機」で走らせる前準備。
 * 加載項の iframe は pickerStorage.scopeStorage で localStorage の 3 つの口を差し替える。Web 源码が
 * key()/length や鍵の数え上げを当てにしていたら、ここで赤になる（＝加載項で壊れる）。
 * Web のテストは用例ごとに vi.stubGlobal('localStorage', 偽物) で差し替えるので、jsdom の本物だけでなく
 * その偽物にも同じ差し替えをかける（かけないと scope は一度も通らず、緑でも何も見ていない）。
 * 走らせ方: excel-addin で `npm run test:web-picker`
 */
import { appendFileSync } from 'node:fs';
import { afterAll, vi } from 'vitest';
import { bookPrefix, scopeStorage } from '../src/pickerStorage';

const book = 'Book-test';
const g = globalThis as { __xlScopedCount?: number; __xlPre?: string };
// テストが背後の Map を直に触る行で使う前置き（vitest.web-picker.config.ts の書き換えが参照する）
g.__xlPre = bookPrefix(book);
g.__xlScopedCount = 0;
const scope = (s: unknown) => {
  if (s && typeof s === 'object' && typeof (s as Storage).getItem === 'function') { scopeStorage(s as Storage, book); g.__xlScopedCount!++; }
};
if (typeof window !== 'undefined' && window.localStorage) scope(window.localStorage);
const stub = vi.stubGlobal.bind(vi);
vi.stubGlobal = ((name: string | symbol | number, value: unknown) => {
  if (name === 'localStorage') scope(value);
  return stub(name, value);
}) as typeof vi.stubGlobal;
// 母数を外へ: このファイルで何回差し替えたか（scripts/webPickerTests.mjs が XL_SCOPE_LOG の合計を読む）
afterAll(() => { const f = process.env.XL_SCOPE_LOG; if (f) appendFileSync(f, `${g.__xlScopedCount ?? 0}\n`); });
