import { describe, it, expect } from 'vitest';

/**
 * 表記規約: <b>日本語のところは記号を全角、数字は半角</b>（オーナー指示 2026-08-07）。
 *
 * <p>数字を半角に保つ理由は 3 つ:</p>
 * <ul>
 *   <li>システム自身が入力欄で {@code toHalfWidthNum} により全角数字を半角へ寄せている
 *       （22 ファイルが使用）。品名や文言だけ全角にすると自分の処理と逆行する</li>
 *   <li>「16」で検索して「１６インチ」が引っかからない（別の文字コード）</li>
 *   <li>表で 2 倍幅を食って読みにくい</li>
 * </ul>
 * <p>括弧を全角にするのは、半角括弧が漢字に密着して窮屈に見えるため。
 * 日本語の文章中で算用数字を半角にするのは日本の組版慣行でもある。</p>
 *
 * <p>このテストは<b>画面に出る日本語</b>だけを見る。除外するもの:</p>
 * <ul>
 *   <li>テストファイル — 開発者しか読まない</li>
 *   <li>コメント行 — 同上</li>
 *   <li>CSV の見出しなど<b>対外の取り決め</b> — Excel と逐字一致させる必要があり、
 *       組版の都合で変えてはいけない（{@code SALES_CSV_HEADER} が実例）</li>
 * </ul>
 */

// node:fs を使わず Vite の glob で読む — @types/node が無い構成でも
// `tsc -b --noEmit`（typecheck 門禁）が通る。走査対象は同じ src/**。
const SOURCES = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const JAPANESE = /[ぁ-んァ-ヶ一-龥]/;
const HALF_SYMBOL = /[():]/;

// 2026-10-01 の例外（OCR 明細の見出し「単価(税込)」等 4 値）は 10-18 に撤去: 見出しは「単価」「金額」、税込／税抜は表の上の一行で言う（D 草稿 v1・大王点頭）。

/** 対外の取り決めで半角のまま固定するもの。増やすときは理由を添えること */
const EXTERNAL_CONTRACTS = [
  'SALES_CSV_HEADER',   // Excel「売鉄記録」の見出しと逐字一致させる
];

/**
 * ファイルごと対象外にするもの。<b>増やすときは理由を添えること</b>。
 *
 * <p>この規約が守っているのは「<b>日本語の文章</b>の見た目」——
 * 半角括弧が漢字に密着して窮屈になるのを避けることであって、
 * 英語の文章の組版まで曲げる話ではない。</p>
 */
const EXCLUDED_FILES: ReadonlyArray<{ suffix: string; why: string }> = [
  {
    suffix: 'i18n/locales/en-US.ts',
    why:
      '英語の文言ファイル。文そのものは英語で、日本語は業務用語（月結・振込・売り）を' +
      '意図して残しているだけ —— 操作員が画面と伝票で<b>同じ語</b>を探せるようにするため。' +
      '英文で括弧を全角にすると "mark as 売り（sale）" となり、英語としてかえって読めない。',
  },
];

function sourceEntries(): Array<[string, string]> {
  return Object.entries(SOURCES).filter(
    ([path]) =>
      !path.includes('.test.') && !EXCLUDED_FILES.some((e) => path.endsWith(e.suffix))
  );
}

describe('表記規約: 日本語の記号は全角', () => {
  it('画面に出る日本語の文字列に半角の括弧・コロンが無い', () => {
    const violations: string[] = [];

    for (const [file, src] of sourceEntries()) {
      const lines = src.split('\n');
      let inExternalContract = false;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        // 対外の取り決めのブロックは丸ごと飛ばす（宣言から `] as const;` まで）
        if (EXTERNAL_CONTRACTS.some(n => line.includes(n))) inExternalContract = true;
        if (inExternalContract) {
          if (/\]\s*as const;|\];/.test(line)) inExternalContract = false;
          continue;
        }
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;

        for (const m of line.matchAll(/(["'])([^"'\n]{2,90})\1/g)) {
          const body = m[2];
          if (!JAPANESE.test(body)) continue;
          if (!HALF_SYMBOL.test(body)) continue;
          // テンプレート式・エスケープを含むものは機械判定に向かないので対象外
          if (body.includes('${') || body.includes('\\')) continue;
          violations.push(`${file}:${i + 1}  ${body}`);
        }
      }
    }

    expect(violations, `日本語の文字列に半角記号が残っている（全角へ）:\n${violations.join('\n')}`)
      .toEqual([]);
  });

  it('数字は半角のまま — 全角数字を含む日本語の文字列が無い', () => {
    const violations: string[] = [];
    for (const [file, src] of sourceEntries()) {
      const lines = src.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
        for (const m of lines[i].matchAll(/(["'])([^"'\n]{2,90})\1/g)) {
          const body = m[2];
          if (JAPANESE.test(body) && /[０-９]/.test(body)) {
            violations.push(`${file}:${i + 1}  ${body}`);
          }
        }
      }
    }
    expect(violations, `全角数字が使われている（半角へ）:\n${violations.join('\n')}`).toEqual([]);
  });
});
