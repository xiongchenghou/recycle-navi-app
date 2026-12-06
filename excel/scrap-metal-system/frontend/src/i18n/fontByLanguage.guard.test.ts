import { describe, it, expect } from 'vitest';
import { HTML_LANG, LOCALES } from './types';

/**
 * <b>書体は画面の言語に従う</b>ことの守衛。
 *
 * <p>中日は同じ Unicode の漢字を共有するが<b>字形が違い</b>（直・骨・今・化・海・真…）、
 * さらに日本語フォントには簡体字（专・业・买・卖・发…）が<b>そもそも無い</b>。
 * だから中文画面を日本語フォントで出すと、無い字だけ別フォントへ落ちて
 * 1 行の中で太さと大きさが揃わなくなる。</p>
 *
 * <p>2026-09-17 の実測（大王の iPhone の「驾照 未复印」が発端）:
 * 中文画面が使う 929 字のうち <b>252 字が脱落・378 字が日本語字形</b>＝ 68% が誤り。
 * 原因は 2 つで、どちらか片方でも戻ると再発する ——
 * ① `&lt;html lang&gt;` が `ja` に固定されていた ② 書体の先頭が日本語フォントだった。</p>
 *
 * <p>この守衛が見るのは<b>接続</b>だけ。「どの書体名を並べるか」は好みで動いてよいが、
 * <b>言語で切り替わる仕組みそのもの</b>が外れたら落ちる。</p>
 */

const HTML = Object.values(
  import.meta.glob('../../index.html', { query: '?raw', import: 'default', eager: true }),
)[0] as string | undefined;

const CSS = Object.values(
  import.meta.glob('../styles/index.css', { query: '?raw', import: 'default', eager: true }),
)[0] as string | undefined;

const TAILWIND = Object.values(
  import.meta.glob('../../tailwind.config.js', { query: '?raw', import: 'default', eager: true }),
)[0] as string | undefined;

const PROVIDER = Object.values(
  import.meta.glob('./LanguageProvider.tsx', { query: '?raw', import: 'default', eager: true }),
)[0] as string | undefined;

describe('書体は画面の言語に従う', () => {
  // ⚠️ 本体の前に「材料が空でない」を確かめる —— glob が空を返しているのに
  //    全部緑になる罠は、このリポジトリで実際に踏まれている。
  it('読み込む材料が 4 つとも空でない', () => {
    expect(HTML, 'index.html を読めていない').toBeTruthy();
    expect(CSS, 'styles/index.css を読めていない').toBeTruthy();
    expect(TAILWIND, 'tailwind.config.js を読めていない').toBeTruthy();
    expect(PROVIDER, 'LanguageProvider.tsx を読めていない').toBeTruthy();
    // 検出器が働くことの陽性対照（実在すると分かっている語で引く）
    expect(CSS).toContain('--font-sans');
    expect(HTML).toContain('layout-settings');
  });

  it('CSS が言語ごとに --font-sans を持つ（日本語・英文の分岐が在る）', () => {
    expect(CSS).toMatch(/html\[lang\^="ja"\]\s*\{[^}]*--font-sans/);
    expect(CSS).toMatch(/html\[lang\^="en"\]\s*\{[^}]*--font-sans/);
    // 既定（:root）は中文 —— DEFAULT_LOCALE が中文だから
    expect(CSS).toMatch(/:root\s*\{[\s\S]*?--font-sans:\s*'PingFang SC'/);
  });

  it('body は書体名を直接持たず、変数を通す', () => {
    const bodyRule = CSS!.match(/\nbody\s*\{[\s\S]*?\}/);
    expect(bodyRule, 'body 規則が見つからない').toBeTruthy();
    expect(bodyRule![0]).toContain('font-family: var(--font-sans)');
    expect(bodyRule![0]).not.toContain('Noto Sans JP');
  });

  it('Tailwind の font-sans も同じ変数を通す（書体名を並べ直さない）', () => {
    expect(TAILWIND).toMatch(/sans:\s*\['var\(--font-sans\)'\]/);
  });

  it('印刷は言語で動かさない（客が受け取る紙は日本語で固定）', () => {
    const printBlocks = CSS!.match(/@media print\s*\{[\s\S]*?\n\}/g) ?? [];
    const pinned = printBlocks.some(
      (b) => b.includes('font-family: var(--font-ja)') && b.includes('.print-area'),
    );
    expect(pinned, '印刷の書体が --font-ja に釘付けされていない').toBe(true);
  });

  it('LanguageProvider が <html lang> を書く', () => {
    expect(PROVIDER).toContain('document.documentElement.lang');
    expect(PROVIDER).toContain('HTML_LANG');
  });

  it('index.html の初回描画ぶんが HTML_LANG と同じ対応を持つ', () => {
    // React 起動前のちらつき止め。ここと HTML_LANG が食い違うと初回だけ別の字形が出る。
    for (const locale of LOCALES) {
      const lang = HTML_LANG[locale];
      if (lang === 'zh-CN') {
        // 既定なので分岐に現れず、初期値として置かれる
        expect(HTML).toContain("var lang = 'zh-CN'");
      } else {
        expect(
          HTML,
          `index.html に ${locale} → ${lang} の対応が無い（LanguageProvider と食い違う）`,
        ).toContain(`=== '${locale}'`);
        expect(HTML).toContain(`lang = '${lang}'`);
      }
    }
  });

  it('HTML_LANG は全ロケールを覆う', () => {
    for (const locale of LOCALES) {
      expect(HTML_LANG[locale], `${locale} の lang が無い`).toBeTruthy();
    }
  });
});
