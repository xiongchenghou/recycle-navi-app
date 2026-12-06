import { describe, expect, it } from 'vitest';

/**
 * `Modal` は見出しの下に<b>余白を足さない</b>（中身を全幅で使う一覧があるため）。だから中身の最初の要素が
 * 自分で `p-*` / `px-*` を持つ —— 68 個中 53 個はそうしていた。
 *
 * 持っていなかった 13 個は、字・入力欄・選択肢が窓の左端に貼り付いていた（受付の「拿不出证件」
 * 「代为输入」「OCR 无法使用」「iPad へ渡す確認」など・2026-10-23 に本地で実見）。
 * 見た目の欠陥なので、新しい窓が同じ形で入ってきたら赤くする。
 */
const sources = import.meta.glob(['../../**/*.tsx', '!../../**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** 余白を中の子で取っている窓（最初の要素ではなく内側の帯が px を持つ）。足すときは理由を書く */
const INNER_PADDED = new Set([
  'customer-all-slips', // 高さ固定の flex 列。見出し帯・一覧がそれぞれ px-4 を持つ
  'entry-status-details-body', // CSS の .entry-status-details-body { padding: 16px }
  '<DriverManager ', // 左右 2 列の窓。見出し帯 px-4・左の列 p-3・右の列 px-6 がそれぞれ持つ
  'ledger-original-viewer', // 仕切書の原本を見る窓。左は紙を端まで映す台（余白なし）・右の列が p-3 を持つ
  'ledger-document-dialog', // 売上明細書の窓。同じ形（左は紙の台・右の列が p-3）
]);

/** `{` `}` の深さを数えて、属性の中の `>` で止まらないように開始タグの終わりを探す */
function tagEnd(s: string, from: number): number {
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return i;
  }
  return -1;
}

type Finding = { file: string; line: number; head: string };

function scan(): { total: number; bad: Finding[] } {
  let total = 0;
  const bad: Finding[] = [];
  for (const [file, s] of Object.entries(sources)) {
    for (const m of s.matchAll(/<Modal\b/g)) {
      const end = tagEnd(s, m.index! + 6);
      if (end < 0 || s[end - 1] === '/') continue;
      total++;
      // 中身の最初の JSX 要素（条件の `{x ? (` は読み飛ばす）
      const body = s.slice(end + 1);
      const first = /<([A-Za-z][\w.]*)/.exec(body);
      if (!first) continue;
      const openEnd = tagEnd(body, first.index + 1);
      const head = body.slice(first.index, openEnd + 1);
      const ok = /(^|[\s"'`])(p|px)-\S/.test(head) || [...INNER_PADDED].some((k) => head.includes(k));
      if (!ok) bad.push({ file: file.replace('../../', ''), line: s.slice(0, m.index).split('\n').length, head: head.slice(0, 100) });
    }
  }
  return { total, bad };
}

describe('Modal の中身は左右に余白を持つ', () => {
  it('全部の Modal を読めている（母数）', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(200);
    expect(scan().total).toBeGreaterThanOrEqual(60);
  });

  it('最初の要素が p-* / px-* を持たない Modal は無い', () => {
    expect(scan().bad).toEqual([]);
  });
});
