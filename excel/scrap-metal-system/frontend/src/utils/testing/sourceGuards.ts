/**
 * 守衛テスト（ソースの字面を固定するテスト）の共通土台。
 *
 * <p>この前端は jsdom で全画面を描けないので、JSX の書き方そのものを
 * `?raw` で読んで字面で固定する守衛が 14 本ある。その全部が同じ 2 つの罠を
 * 踏みうるため、道具をここ 1 本に集約する。</p>
 *
 * <p><b>罠① 材料が空</b> — `?raw` は読めなければ空文字を返し、
 * 否定断言（`.not.toContain`）は空文字に対して必ず通る。
 * `lockedStateFace.guard.test.ts` の CSS 断言は、これで書いた日から
 * 何も守っていなかった。</p>
 *
 * <p><b>罠② コメント除去がコードを食う</b> — 素朴な
 * <code>/\/\*[\s\S]*?\*\//g</code> は JSX 属性 <code>accept="image/*"</code> の
 * <code>/*</code> をコメント開始と誤認し、次の閉じ記号まで<b>真のコードを丸ごと</b>食べる。
 * 2026-08-16 の実測では CustomerSearchDropdown.tsx で 5,932 文字、
 * TransactionHistory.tsx で 448 文字、CustomerManagement.tsx で 176 文字、
 * CustomerDetailModal.tsx で 173 文字が消えていた。
 * 食われた区間に掛かる否定断言は全部「合格」に化ける。</p>
 *
 * <p><b>この土台に寄りかかる守衛は、必ず変異テストで赤くなることを確かめてから数える。</b>
 * 通っているだけの守衛は、守っている証拠にならない。</p>
 */

/**
 * ブロックコメントの開始は「行頭・空白の直後・`{` の直後」に限る。
 * これを付けないと `accept="image/*"` を開始と誤認する。
 */
const BLOCK_COMMENT = /(^|[\s{])\/\*[\s\S]*?\*\//g;

/** 行コメント。`https://` の `//` は落とさない。 */
const LINE_COMMENT = /(^|[^:])\/\/[^\n]*/g;

/** 素朴版が誤認する形。誤食の検出にだけ使う。 */
const NAIVE_BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;

/** 誤食区間の直後から取る「生き残っていることを確かめる」標本の長さ */
const PROBE_LENGTH = 80;

/** これより短い標本は当てにならないので判定に使わない */
const MIN_PROBE_LENGTH = 24;

/**
 * TS / TSX からコメントだけを落とす。
 *
 * <p>守衛が「壊れた書き方」を注意書きとしてソースに残せるようにするための処理。
 * これを忘れると、不具合を説明したコメント自身に否定断言が当たって偽陽性になる。</p>
 */
export function codeOnly(src: string): string {
  return src.replace(BLOCK_COMMENT, '$1 ').replace(LINE_COMMENT, '$1');
}

/**
 * CSS からコメントを落とす。CSS に行コメントは無いので `//` は触らない
 * （`url(//example.com)` を壊さないため）。
 */
export function cssOnly(src: string): string {
  return src.replace(BLOCK_COMMENT, '$1 ');
}

/** marker を含む前後を切り出す。断言が無関係な場所に当たるのを防ぐ。 */
export function sliceAround(src: string, marker: string, before = 200, after = 900): string {
  const i = src.indexOf(marker);
  if (i < 0) throw new Error(`sliceAround の marker が見つからない： ${marker}`);
  return src.slice(Math.max(0, i - before), i + after);
}

/** 素朴なコメント除去が食ってしまう区間。 */
export interface SwallowedRegion {
  /** 誤認された `/*` の位置 */
  start: number;
  /** 素朴版が食い終わる位置 */
  end: number;
  /** 1 始まりの行番号 */
  line: number;
  /** 誤認位置の直後から取った標本。除去後も残っていなければ誤食している */
  probe: string;
}

/**
 * 素朴なコメント除去なら食ってしまう区間を返す。
 *
 * <p>「`/*` の直前が空白でも `{` でもない」＝コメント開始のはずがない、を根拠に判定する。
 * 返る区間が空でないこと自体は異常ではない（`accept="image/*"` は正しいコードなので）。
 * 異常なのは、この区間の中身が {@link codeOnly} の後に残っていないとき。</p>
 */
export function findSwallowedRegions(src: string): SwallowedRegion[] {
  const re = new RegExp(NAIVE_BLOCK_COMMENT.source, 'g');
  const out: SwallowedRegion[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const start = m.index;
    if (start === 0 || /[\s{]/.test(src[start - 1])) continue; // 本物のコメント
    out.push({
      start,
      end: start + m[0].length,
      line: src.slice(0, start).split('\n').length,
      probe: probeAfter(src, start),
    });
  }
  return out;
}

/**
 * 誤認位置の直後から、コメント記号を跨がない範囲で標本を取る。
 * 跨ぐと「正しく消えたコメント」を誤食と誤判定してしまう。
 */
function probeAfter(src: string, start: number): string {
  const raw = src.slice(start + 2, start + 2 + PROBE_LENGTH);
  const cuts = [raw.indexOf('//'), raw.indexOf('/*')].filter(i => i >= 0);
  return cuts.length > 0 ? raw.slice(0, Math.min(...cuts)) : raw;
}

/** {@link sourceMaterialProblems} の調整つまみ。既定で足りることがほとんど。 */
export interface MaterialOptions {
  /** これ未満なら「読めていない」とみなす文字数 */
  minLength?: number;
  /** コメント除去後に最低限残っているべき割合 */
  minKeepRatio?: number;
  /** 除去のしかた。CSS を渡すときは {@link cssOnly} を指定する */
  strip?: (src: string) => string;
}

/**
 * 断言を書く前に、材料とコメント除去が壊れていないかを確かめる。
 *
 * <p>問題が無ければ空配列を返す。呼ぶ側は
 * <code>expect(sourceMaterialProblems(name, src)).toEqual([])</code> と書けばよい。
 * 文字列で返すのは、落ちたときに<b>何がどう壊れたか</b>をそのまま読ませるため。</p>
 */
export function sourceMaterialProblems(
  name: string,
  src: string,
  opts: MaterialOptions = {},
): string[] {
  const minLength = opts.minLength ?? 1000;
  const minKeepRatio = opts.minKeepRatio ?? 0.5;
  const strip = opts.strip ?? codeOnly;
  const problems: string[] = [];

  if (src.length < minLength) {
    problems.push(
      `${name}： ?raw が ${src.length} 文字しかない。読めていない疑い` +
        `（空文字だと否定断言は全部「合格」に化ける）`,
    );
    return problems; // 材料が無いなら以降の判定に意味が無い
  }

  const code = strip(src);
  if (code.length < minLength) {
    problems.push(`${name}： コメント除去後が ${code.length} 文字しか残らない`);
    return problems;
  }
  if (code.length < src.length * minKeepRatio) {
    problems.push(
      `${name}： コメント除去で ${src.length} → ${code.length} 文字まで減った` +
        `（${Math.round(minKeepRatio * 100)}% 未満。コードごと消している疑い）`,
    );
  }

  for (const r of findSwallowedRegions(src)) {
    if (r.probe.length < MIN_PROBE_LENGTH) continue; // 標本が短すぎて判定できない
    if (!code.includes(r.probe)) {
      problems.push(
        `${name}:${r.line}： コメントでない \`/*\` の直後 ${r.end - r.start} 文字が` +
          `除去で消えている。ここに掛かる否定断言は空転する。標本＝ ${JSON.stringify(r.probe.slice(0, 40))}`,
      );
    }
  }

  return problems;
}
