import { describe, it, expect } from 'vitest';
import raw from '../data/surnameDict.txt?raw';
import { foldPinyin } from './pinyinFold';
import { buildSurnameIndex, searchSurnameIndex } from './surnameFullDict';

/**
 * 生成済みの全量辞書(約6MB)そのものに対する健全性テスト。
 * 実データを読むのはこのファイル1本だけに集約する(vitest の総時間を抑えるため)。
 *
 * `scripts/generate-surname-dict.mjs` を再実行して辞書を更新するたびに、
 * このテストが「壊れていないか」を検査する。件数の下限は初回生成時の実測
 * (data lines: 218,865 / unique kanji: 97,863)から約 8〜9% のバッファを見て設定 —
 * JMnedict は日々更新されるので、多少の増減はあり得るが、大きく減ったら異常。
 */

const lines = raw.split('\n').filter((l) => l.length > 0 && !l.startsWith('#'));

describe('surnameDict.txt — 署名ヘッダ', () => {
  const headerLines = raw.split('\n').filter((l) => l.startsWith('#'));

  it('先頭行は # で始まる', () => {
    expect(raw.startsWith('#')).toBe(true);
  });

  it('JMnedict / EDRDG / CC BY-SA の署名を含む', () => {
    const header = headerLines.join('\n');
    expect(header).toContain('JMnedict');
    expect(header).toContain('EDRDG');
    expect(header).toContain('CC BY-SA');
  });
});

describe('surnameDict.txt — 件数の下限', () => {
  it('データ行数が大きく減っていない', () => {
    expect(lines.length).toBeGreaterThanOrEqual(200000);
  });

  it('姓(漢字)の種類が大きく減っていない', () => {
    const kanjiSet = new Set(lines.map((l) => l.split('\t')[1]));
    expect(kanjiSet.size).toBeGreaterThanOrEqual(90000);
  });
});

describe('surnameDict.txt — 各行の形式', () => {
  it('全行が foldedKey\\tkanji\\tkana の形', () => {
    const badLines = lines.filter((l) => !/^[a-z]+\t[^\t]+\t[ぁ-ゟー]+$/.test(l));
    expect(badLines.slice(0, 5)).toEqual([]); // 失敗時に最初の5件を見せる
    expect(badLines.length).toBe(0);
  });

  it('漢字欄に半角英数字が混じっていない', () => {
    const bad = lines.filter((l) => /[A-Za-z0-9]/.test(l.split('\t')[1]));
    expect(bad.length).toBe(0);
  });
});

describe('surnameDict.txt — ソート順と重複', () => {
  it('key 昇順にソートされている', () => {
    let prevKey = '';
    let outOfOrder = 0;
    for (const l of lines) {
      const key = l.split('\t')[0];
      if (key < prevKey) outOfOrder++;
      prevKey = key;
    }
    expect(outOfOrder).toBe(0);
  });

  it('(key, kanji) の組に重複が無い', () => {
    const seen = new Set<string>();
    let dup = 0;
    for (const l of lines) {
      const [key, kanji] = l.split('\t');
      const sig = key + '\t' + kanji;
      if (seen.has(sig)) dup++;
      seen.add(sig);
    }
    expect(dup).toBe(0);
  });
});

describe('surnameDict.txt — fold 不動点(生成側と実行時側の乖離検出)', () => {
  // scripts/generate-surname-dict.mjs 内の foldPinyin はこのファイルの実装と
  // 別々に保守されている(Node単体スクリプトなので import できない)。
  // 辞書の全キーに対して「もう一度畳んでも変わらない」ことを確認すれば、
  // 少なくとも「生成側が最後に適用した畳み込みは、今のランタイム側の規則と
  // 同じ結果になる」ことが分かる — 2実装が食い違えば、ここが最初に赤くなる。
  it('全キーが foldPinyin の不動点である', () => {
    const notFixed: string[] = [];
    for (const l of lines) {
      const key = l.split('\t')[0];
      if (foldPinyin(key) !== key) {
        notFixed.push(key);
        if (notFixed.length >= 5) break;
      }
    }
    expect(notFixed).toEqual([]);
  });
});

describe('surnameDict.txt — 大王の実例', () => {
  const ix = buildSurnameIndex(raw);
  const kanjiOf = (key: string) => searchSurnameIndex(ix, key, 50).map((s) => s.kanji);

  it('sibensong → 四本松', () => {
    expect(kanjiOf('sibensong')).toContain('四本松');
  });

  it('浜田 は新字体(bangtian)と旧字体経由(bintian)の両方で引ける', () => {
    expect(kanjiOf('bangtian')).toContain('浜田');
    expect(kanjiOf('bintian')).toContain('浜田');
  });

  it('沢田 → zetian', () => {
    expect(kanjiOf('zetian')).toContain('沢田');
  });

  it('田辺 → tianbian', () => {
    expect(kanjiOf('tianbian')).toContain('田辺');
  });

  it('あいまい音: zhuangsi は zuangsi へ折り畳まれて庄司が引ける', () => {
    expect(kanjiOf(foldPinyin('zhuangsi'))).toContain('庄司');
  });

  it('多音字: 重田 は zhong 側(zongtian) と chong 側(congtian) の両方で引ける', () => {
    expect(kanjiOf('zongtian')).toContain('重田');
    expect(kanjiOf('congtian')).toContain('重田');
  });
});
