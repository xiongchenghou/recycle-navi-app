/**
 * 拼音→日本姓氏 全量辞書(約9.8万姓・22万行)の実行時インデックス。
 *
 * <p><b>何を持つか。</b> `scripts/generate-surname-dict.mjs` が生成した
 * `src/data/surnameDict.txt`（`foldedKey\tkanji\tkana` の平文、key 昇順ソート済み）を
 * 1本の文字列のまま持ち、行の開始オフセットだけを `Uint32Array` で持つ。
 * 22万件を JS オブジェクトの配列にすると数十万個のオブジェクトが生き続けるので、
 * それを避けるための形。</p>
 *
 * <p><b>読み込みのタイミング。</b> このモジュール自体は辞書データを静的 import しない
 * （`loadFullSurnameDict` が動的 import で独立チャンクとして遅延読み込みする）。
 * 日本語入力の操作員はこのチャンクを一度もダウンロードしない。</p>
 */

import type { SurnameSuggestion } from './surnameSuggest';
import { foldPinyin } from './pinyinFold';

export type SurnameDictIndex = { raw: string; starts: Uint32Array };

const SCAN_CAP = 500;

/** '#' 始まりの署名ヘッダ行と空行を飛ばして、データ行の開始位置だけを集める。 */
export function buildSurnameIndex(raw: string): SurnameDictIndex {
  const starts: number[] = [];
  const len = raw.length;
  let i = 0;
  while (i < len) {
    const lineStart = i;
    let nl = raw.indexOf('\n', i);
    if (nl === -1) nl = len;
    if (nl > lineStart && raw.charCodeAt(lineStart) !== 0x23 /* '#' */) {
      starts.push(lineStart);
    }
    i = nl + 1;
  }
  return { raw, starts: Uint32Array.from(starts) };
}

function keyAt(raw: string, start: number): string {
  const tab = raw.indexOf('\t', start);
  return raw.slice(start, tab);
}

function parseLine(raw: string, start: number): { key: string; kanji: string; kana: string } {
  const t1 = raw.indexOf('\t', start);
  const t2 = raw.indexOf('\t', t1 + 1);
  let end = raw.indexOf('\n', t2 + 1);
  if (end === -1) end = raw.length;
  return { key: raw.slice(start, t1), kanji: raw.slice(t1 + 1, t2), kana: raw.slice(t2 + 1, end) };
}

/** foldedQ 以上になる最初の行インデックスを返す(lowerBound)。 */
function lowerBound(ix: SurnameDictIndex, foldedQ: string): number {
  let lo = 0;
  let hi = ix.starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const k = keyAt(ix.raw, ix.starts[mid]);
    if (k < foldedQ) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const byKanji = (a: SurnameSuggestion, b: SurnameSuggestion): number =>
  a.kanji.length !== b.kanji.length ? a.kanji.length - b.kanji.length : a.kanji < b.kanji ? -1 : a.kanji > b.kanji ? 1 : 0;

/**
 * foldedQ の前方一致で候補を引く。完全一致を先頭へ、同率は短い順。
 * SCAN_CAP で頭打ちするので、短い前方一致(候補が多すぎる場合)でも応答は一定時間で返る
 * — 元々 `q.length &gt;= 2` のゲートを呼び出し側が掛けている前提。
 */
export function searchSurnameIndex(ix: SurnameDictIndex, foldedQ: string, max: number): SurnameSuggestion[] {
  if (!foldedQ) return [];
  const startIdx = lowerBound(ix, foldedQ);
  const exact: SurnameSuggestion[] = [];
  const prefix: SurnameSuggestion[] = [];
  const scanEnd = Math.min(ix.starts.length, startIdx + SCAN_CAP);
  for (let i = startIdx; i < scanEnd; i++) {
    const { key, kanji, kana } = parseLine(ix.raw, ix.starts[i]);
    if (!key.startsWith(foldedQ)) break;
    const suggestion: SurnameSuggestion = { kanji, kana, pinyin: key };
    if (key === foldedQ) exact.push(suggestion);
    else prefix.push(suggestion);
  }
  exact.sort(byKanji);
  prefix.sort((a, b) => (a.pinyin.length !== b.pinyin.length ? a.pinyin.length - b.pinyin.length : byKanji(a, b)));

  const seen = new Set<string>();
  const out: SurnameSuggestion[] = [];
  for (const s of [...exact, ...prefix]) {
    if (seen.has(s.kanji)) continue;
    seen.add(s.kanji);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

// ── 遅延読み込み(単例) ──────────────────────────────────

type SurnameDictImporter = () => Promise<{ default: string }>;

const defaultImporter: SurnameDictImporter = () => import('../data/surnameDict.txt?raw');

let indexCache: SurnameDictIndex | null = null;
let inflight: Promise<boolean> | null = null;
let warnedOnce = false;

/**
 * 全量辞書チャンクを読み込む。単例 — 同時に何度呼んでも import は1回だけ。
 * 失敗しても例外は投げない(静的に呼び出し側は tier0=既存200件だけで動き続けられる)。
 * 失敗時は console.warn を1回だけ出し、以後の呼び出しで再挑戦できる(inflight をクリアする)。
 */
export function loadFullSurnameDict(importer: SurnameDictImporter = defaultImporter): Promise<boolean> {
  if (indexCache) return Promise.resolve(true);
  if (inflight) return inflight;
  const p = importer()
    .then((mod) => {
      indexCache = buildSurnameIndex(mod.default);
      return true;
    })
    .catch((err: unknown) => {
      if (!warnedOnce) {
        warnedOnce = true;
        console.warn('姓氏辞書の読み込みに失敗 — 内蔵200件で継続します', err);
      }
      return false;
    })
    .finally(() => {
      inflight = null;
    });
  inflight = p;
  return p;
}

export function isFullSurnameDictReady(): boolean {
  return indexCache !== null;
}

/** looksLikePinyin と同じ形の入力ガードを自前でも掛ける(呼び出し側の実装ミスに耐える)。 */
export function searchFullSurnames(rawInput: string, max = 8): SurnameSuggestion[] {
  if (!indexCache) return [];
  const q = foldPinyin((rawInput ?? '').trim().toLowerCase());
  if (q.length < 2 || !/^[a-z]+$/.test(q)) return [];
  return searchSurnameIndex(indexCache, q, max);
}

export function __resetFullSurnameDictForTest(): void {
  indexCache = null;
  inflight = null;
  warnedOnce = false;
}
