import { describe, it, expect } from 'vitest';
import { jaJP } from './locales/ja-JP';
import { zhCN } from './locales/zh-CN';
import { enUS } from './locales/en-US';

/**
 * 見出しと値の区切りを<b>半角の「: 」で直書きしない</b>ことの守衛（2026-10-15・開単の「最終住所: 」が発端）。
 *
 * <p>日本語・中文の画面で「最終住所: 東京都…」と半角が混じると、全角の本文の中で区切りだけ詰まって見える。
 * 区切りは言語の物なので {@code t('common.colon')}（日中＝「：」・英＝「: 」）を使う。</p>
 *
 * <p>見るのは画面の部品（components / pages）の<b>翻訳した見出しの直後</b>だけ。
 * 時刻の「10:00」や URL のような、見出しでない半角コロンには触れない。</p>
 */

const SOURCES = import.meta.glob(['../components/**/*.tsx', '../pages/**/*.tsx', '!../**/*.test.tsx'],
  { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** t('…') の呼び出し（引数付き t('…', { n }) も。引数は「)}」を跨がない） */
const T_CALL = String.raw`\{t\('[A-Za-z0-9_.]+'(?:\s*,(?:(?!\)\})[^\n])*?)?\)\}`;
/** t を最後の引数に取る訳語の道具（getTabLabelT(tab, t) など）。t の呼び出しではないが見出しを返す（A 2026-10-15 P3・NewSlip の漏れ） */
const T_HELPER = String.raw`\$\{[A-Za-z_][\w.]*\((?:[^{}()\n]|\([^()\n]*\))*,\s*t\)\}`;
/**
 * ① JSX の {t('…')}: ／ テンプレートの ${t('…')}: ／ テンプレートの ${道具(…, t)}:
 * ② 要素で包んだ {t('…')}</span>: —— 三項演算子の「</span>:null」「</span>: <b/>」だけは見出しではないので外す。
 *    三項かどうかは<b>包んでいる要素のすぐ前が「?」か</b>で決める（{@link insideTernary}）
 */
const HARD_COLON = new RegExp(String.raw`\$?${T_CALL}:|${T_HELPER}:|${T_CALL}(?:</[A-Za-z][\w.]*>)+:`, 'g');

/**
 * 要素で包んだ一致が三項の「:」か。一致が閉じている要素の<b>いちばん外の開きタグ</b>まで遡り、
 * その直前（空白と「(」を飛ばして）が三項の「?」のときだけ三項とみなす。
 * 同じ行のどこかに「?」があるか、で決めていた頃は、三項の分岐の<b>中</b>にある本物の見出し
 * （{@code ok ? <p><span>{t(…)}</span>: …</p> : null}）や属性文字列の「?」で漏れていた（Codex 2026-10-16 P2）。
 */
function insideTernary(src: string, at: number, closers: number): boolean {
  let need = closers;
  let i = at - 1;
  for (; i >= 0 && need > 0; i -= 1) {
    if (src[i] !== '<') continue;
    if (src[i + 1] === '/') { need += 1; continue; }
    if (!/[A-Za-z]/.test(src[i + 1] ?? '')) continue;
    const end = src.indexOf('>', i);
    if (end > 0 && src[end - 1] === '/') continue; // <i/> は自分で閉じる
    need -= 1;
  }
  if (need > 0) return false;
  let j = i;
  while (j >= 0 && /[\s(]/.test(src[j])) j -= 1;
  return src[j] === '?' && src[j - 1] !== '?' && src[j + 1] !== '.';
}

function offenders(files: Record<string, string>): string[] {
  return Object.entries(files).flatMap(([path, src]) =>
    [...src.matchAll(HARD_COLON)]
      .filter(m => !(m[0].includes('</') && insideTernary(src, m.index ?? 0, (m[0].match(/<\//g) ?? []).length)))
      .map(m => `${path}: ${m[0]}`));
}

describe('見出しの区切りは t(common.colon)', () => {
  it('陽性対照: 半角の直書きを拾える（JSX・テンプレート・要素で包んだ形・引数付き t）／三項の : と他の式の後ろの : は拾わない', () => {
    expect(offenders({
      'a.tsx': "<p>{t('transactionProfileChoice.finalAddress')}: {address}</p>",
      'b.tsx': "toast(`${t('x.failed')}: ${e}`)",
      'c.tsx': "<p>{t('x.label')}{t('common.colon')}{v} 10:00</p>",
      'd.tsx': "<p><span>{t('x.label')}</span>: {v}</p>",
      'e.tsx': "<p>{t('x.count', { n: rows.length })}: {v}</p>",
      'f.tsx': "const b = ok ? <span>{t('x.until', { date })}</span>:null; const c = ok ? <b>{t('x.y')}</b>: <i/>;",
      'g.tsx': "<p>{t('x.a', { n })} {fmt(v)}: {w}</p>",
      // A 2026-10-15 P3 の 2 件: 値も要素で包んだ形／t を受け取る訳語の道具
      'h.tsx': "<p><span>{t('x.label')}</span>: <span>{v}</span></p>",
      'i.tsx': "toast.error(`${getTabLabelT(tab, t)}: ${t('x.rows', { count: String(n) })}`)",
      // 三項は複数行でも外す／?. と ?? は三項ではない
      'j.tsx': "{ok\n  ? <span>{t('x.y')}</span>: <i/>}",
      'k.tsx': "<p>{a?.b ?? 0}<span>{t('x.z')}</span>: <b>{v}</b></p>",
      'l.tsx': "toast(`${getTabLabelT(tab, t)}${t('common.colon')}${v}`)",
      // Codex 2026-10-16 P2: 三項の分岐の中にある本物の見出し／属性の「?」
      'm.tsx': "{ok ? <p><span>{t('x.m')}</span>: <span>{v}</span></p> : null}",
      'n.tsx': "<p title=\"why?\"><span>{t('x.n')}</span>: {v}</p>",
      'o.tsx': "{ok ? (<span>{t('x.o')}</span>): null}",
    })).toEqual([
      "a.tsx: {t('transactionProfileChoice.finalAddress')}:",
      "b.tsx: ${t('x.failed')}:",
      "d.tsx: {t('x.label')}</span>:",
      "e.tsx: {t('x.count', { n: rows.length })}:",
      "h.tsx: {t('x.label')}</span>:",
      "i.tsx: ${getTabLabelT(tab, t)}:",
      "k.tsx: {t('x.z')}</span>:",
      "m.tsx: {t('x.m')}</span>:",
      "n.tsx: {t('x.n')}</span>:",
    ]);
  });

  it('画面の部品を実際に読めている（母数）', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
    expect(Object.values(SOURCES).some(src => src.includes("t('transactionProfileChoice.finalAddress')"))).toBe(true);
  });

  it('components / pages に半角の直書きが無い', () => {
    expect(offenders(SOURCES)).toEqual([]);
  });

  it('区切りは日中が全角「：」、英語は「: 」', () => {
    expect(jaJP['common.colon']).toBe('：');
    expect(zhCN['common.colon']).toBe('：');
    expect(enUS['common.colon']).toBe(': ');
  });
});
