import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import * as ui from './uiLocale';
import { EXCEL_LOCALE, pinExcelLocale } from './uiLocale';

// 大王 11-19 問答卡「删掉按钮，Excel 只用日文」: 面板の言語ボタンは無くす。面板・大窓・確認の箱（選品窓の中の Web の部品も）は日本語だけ。
// 選品窓は Web の部品なので Web の store（layout-settings の locale）を読む → 起動のたびに日本語へ固定する（前に中文/EN を選んだ本機も）。
const book = 'book-1';
const KEY = 'xl.wb.book-1:layout-settings';
const src = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
}
let localStorage: Storage;
beforeEach(() => { localStorage = new MemStorage(); });
const locOf = () => JSON.parse(localStorage.getItem(KEY) ?? 'null')?.state?.locale;

describe('Excel は日本語だけ（大王 11-19）', () => {
  it('言語は日本語の 1 つ', () => expect(EXCEL_LOCALE).toBe('ja-JP'));
  it('誰も選んでいない本機 → 日本語', () => {
    pinExcelLocale(localStorage, book);
    expect(locOf()).toBe('ja-JP');
  });
  it('🔴 前に中文・EN を選んだ本機も日本語へ戻す（ボタンが無くなると戻す手段が無い）', () => {
    for (const loc of ['zh-CN', 'en-US']) {
      localStorage.setItem(KEY, JSON.stringify({ state: { locale: loc }, version: 1 }));
      pinExcelLocale(localStorage, book);
      expect(locOf()).toBe('ja-JP');
    }
  });
  it('同じ鍵の他の設定は消さない・壊れた値でも落ちない', () => {
    localStorage.setItem(KEY, JSON.stringify({ state: { locale: 'zh-CN', density: 'compact' }, version: 3 }));
    pinExcelLocale(localStorage, book);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ state: { locale: 'ja-JP', density: 'compact' }, version: 3 });
    localStorage.setItem(KEY, '{壊れ');
    expect(() => pinExcelLocale(localStorage, book)).not.toThrow();
    expect(locOf()).toBe('ja-JP');
  });
  it('第 1 批の印（xl.pickerLocaleInit）も片付ける・他のブックは触らない', () => {
    localStorage.setItem('xl.wb.book-1:xl.pickerLocaleInit', '1');
    localStorage.setItem('xl.wb.book-2:layout-settings', JSON.stringify({ state: { locale: 'zh-CN' } }));
    pinExcelLocale(localStorage, book);
    expect(localStorage.getItem('xl.wb.book-1:xl.pickerLocaleInit')).toBeNull();
    expect(localStorage.getItem('xl.wb.book-2:layout-settings')).toContain('zh-CN');
  });
  it('切り替え・読み出しの口はもう無い（中文の道は Excel だけのものなので消す）', () => {
    expect(Object.keys(ui).sort()).toEqual(['EXCEL_LOCALE', 'LAYOUT_KEY', 'pinExcelLocale']);
  });
});

describe('面板に言語ボタンが無い', () => {
  it('taskpane.html / style.css / main.ts に言語ボタンの跡が無い', () => {
    const html = src('../taskpane.html');
    expect(html).toContain('id="logout"'); // 読めている証拠
    expect(html).not.toMatch(/data-locale|id="langs"|中文|>EN</);
    expect(src('style.css')).not.toMatch(/\.langs/);
    const main = src('main.ts');
    expect(main).toContain('boundDevice'); // 読めている証拠
    expect(main).not.toMatch(/paintLangs|#langs|UiLocale|uiLocale|migrateAutoJa/);
  });
});

describe('選品窓（Web の部品）も日本語に固定', () => {
  it('authShim: Web の store を読み込む前・ブックごとの差し替えの前に日本語へ固定する', () => {
    const shim = src('picker/authShim.ts');
    const i = shim.indexOf('pinExcelLocale(window.localStorage, book)');
    expect(i).toBeGreaterThan(0);
    expect(i).toBeLessThan(shim.indexOf('scopeStorage(window.localStorage, book)'));
    const main = src('picker/main.tsx');
    expect(main.indexOf("import './authShim'")).toBeGreaterThan(-1);
    expect(main.indexOf("import './authShim'")).toBeLessThan(main.indexOf("from '@/"));
  });
  it('大窓 → 選品窓の通信に言語を載せない（日本語しか無いので切り替える物が無い）', () => {
    const dlg = src('dialog.ts');
    expect(dlg).toContain("pickerMsg('open'"); // 読めている証拠
    expect(dlg).not.toMatch(/locale\s*:|BIG_LOCALE|migrateAutoJa/);
    expect(src('pickerBridge.ts')).not.toMatch(/locale/);
    const pm = src('picker/main.tsx');
    expect(pm).toContain('ProductSelector'); // 読めている証拠
    expect(pm).not.toMatch(/m\.locale|setLocale\(/);
  });
});

describe('大秤の仪表も日本語だけ', () => {
  it('scaleMeter.ts に中文・英語の文言と locale の入力が無い', () => {
    const s = src('scaleMeter.ts');
    expect(s).toContain('秤の上は空です'); // 読めている証拠
    expect(s).not.toMatch(/zh-CN|en-US|locale|秤上没有车|Nothing on the scale/);
  });
});
