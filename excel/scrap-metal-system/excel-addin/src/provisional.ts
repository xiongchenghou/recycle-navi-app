/**
 * 仮番（統括窗 11-17・設計 excel-v4-provisional-no-design.md）。
 * 大王 11-18「断网一律仮番」: 有網はサーバーが番号を振る。送れない・時間切れのときに開単を止めずに付ける番号（号池は撤去）。
 *   形: 「仮-」＋端末記号 6 字＋「-」＋連番 3 桁（例 仮-K7Q2M9-001）。続き伝票の 2 枚目から「-2」「-3」
 *   - 「仮-」と字母が入る → 正式番号（整数）とは絶対に重ならない
 *   - 端末記号は端末ID（副本では新しく発行される）から 30 ビット → 副本どうしは確率でしか避けられない。
 *     撞いたら後端が両方収めて要確認にする（1 枚も落とさない）
 *   - 連番は台帳に残っている同じ記号の仮番の次（同期後も「仮番」列に残るので戻らない）
 * 来網後の補発で後端が正式番号を振り、台帳の伝票番号を書き換える（ledger.ts / sync.ts）。
 */

/** 見間違えやすい 0・O・1・I を抜いた 32 字 */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export const PROVISIONAL_BAR = '仮番で開単中・接続後に正式番号へ';

const KEY_RE = /^仮-([2-9A-HJ-NP-Z]{6})-(\d{3,})(?:-(\d+))?$/;

export type SlipKey = number | string;

/** 端末ID（UUID）の先頭 30 ビット → 6 字 */
export function deviceMark(deviceId: string): string {
  const hex = deviceId.replace(/[^0-9a-f]/gi, '').slice(0, 8).padEnd(8, '0');
  let v = parseInt(hex, 16) >>> 2;
  let out = '';
  for (let i = 0; i < 6; i++) { out = ALPHABET[v & 31] + out; v >>>= 5; }
  return out;
}

/**
 * 面板が開けず台帳に手で書いた伝票の仮番（大王 11-18）。台帳 A1 の式（formulas.ts F_NEXT_HAND）が出す。
 *   形: 「仮-」＋端末記号＋「-H」＋年月日 6 桁＋「-」＋その日の連番 2 桁（例 仮-K7Q2M9-H261118-01）
 *   「H」が入るので面板の仮番（仮-K7Q2M9-001）とは文字も連番も別。1 枚 7 行まで（続き伝票は面板か Web で）
 */
const HAND_RE = /^仮-([2-9A-HJ-NP-Z]{6})-H(\d{6})-(\d{2,})$/;

export function isHandKey(v: unknown): v is string {
  return typeof v === 'string' && HAND_RE.test(v.trim());
}

export function isProvisionalKey(v: unknown): v is string {
  return typeof v === 'string' && (KEY_RE.test(v.trim()) || HAND_RE.test(v.trim()));
}

/** 式 F_NEXT_HAND と同じ答え（date は 'YYYY-MM-DD'）。台帳の伝票番号と仮番列の両方から、同じ記号・同じ日の最大の次 */
export function nextHandKey(mark: string, rows: Array<{ 伝票番号?: unknown; 仮番?: unknown }>, date: string): string {
  const ymd = date.slice(2, 4) + date.slice(5, 7) + date.slice(8, 10);
  let max = 0;
  for (const r of rows) {
    for (const v of [r.伝票番号, r.仮番]) {
      const m = HAND_RE.exec(String(v ?? '').trim());
      if (m && m[1] === mark && m[2] === ymd) max = Math.max(max, Number(m[3]));
    }
  }
  return `仮-${mark}-H${ymd}-${String(max + 1).padStart(2, '0')}`;
}

/**
 * 式 F_HAND_OVERFLOW と同じ答え: 今日この端末のいちばん新しい手書き仮番（伝票番号の列だけ）が 7 行・8 行以上のときの注意。
 * 「次の番号」は A1（F_NEXT_HAND・nextHandKey）と同じ口径＝伝票番号と仮番の両方の最大 + 1（A 予審）
 */
export function handOverflowNote(mark: string, rows: Array<{ 伝票番号?: unknown; 仮番?: unknown }>, date: string): string {
  if (!mark) return '';
  const ymd = date.slice(2, 4) + date.slice(5, 7) + date.slice(8, 10);
  const p = `仮-${mark}-H${ymd}-`;
  const vals = rows.map((r) => String(r.伝票番号 ?? ''));
  let n = 0;
  for (const v of vals) if (v.startsWith(p)) { const d = Number(v.slice(p.length, p.length + 9)); if (Number.isFinite(d)) n = Math.max(n, d); }
  if (n === 0) return '';
  const k = p + String(n).padStart(2, '0'), nx = nextHandKey(mark, rows, date);
  const c = vals.filter((v) => v === k).length;
  if (c > 7) return `⚠ ${k} が ${c} 行。1 枚は 7 行まで：8 行目からは番号を ${nx} に`;
  if (c === 7) return `${k} は 7 行目まで入りました。次の行からは ${nx}`;
  return '';
}

/** 枚の鍵（仮-…-001-2）→ 組の仮番（仮-…-001） */
export function baseOf(key: string): string {
  const m = KEY_RE.exec(key.trim());
  return m ? `仮-${m[1]}-${m[2]}` : key.trim();
}

/** この端末の次の仮番。台帳の伝票番号と「仮番」列の両方から、同じ記号の最大の連番を探す */
export function nextProvisional(deviceId: string, rows: Array<{ 伝票番号?: unknown; 仮番?: unknown }>): string {
  const mark = deviceMark(deviceId);
  let max = 0;
  for (const r of rows) {
    for (const v of [r.伝票番号, r.仮番]) {
      const m = KEY_RE.exec(String(v ?? '').trim());
      if (m && m[1] === mark) max = Math.max(max, Number(m[2]));
    }
  }
  return `仮-${mark}-${String(max + 1).padStart(3, '0')}`;
}

/** 組の仮番 → 枚ごとの鍵（1 枚目は仮番そのもの） */
export function provisionalKeys(base: string, count: number): string[] {
  return Array.from({ length: Math.max(count, 1) }, (_, k) => (k === 0 ? base : `${base}-${k + 1}`));
}

/** 仮番に倒した訳。server＝届いたがサーバーが 500 番台（ネットは生きている） */
export type ProvisionalWhy = 'offline' | 'timeout' | 'unreachable' | 'server';

/**
 * 仮番で台帳に残したときの言い方（11-18 統括: 500 なのに「ネットにつながらない」は嘘）。
 * 訳が分からない（補発だけ・前に残した伝票）はこれまでどおりネットの言い方
 */
export function keptLead(why?: ProvisionalWhy): { why: string; back: string } {
  return why === 'server'
    ? { why: 'システムに届かないので', back: 'システムが直ると自動で送ります。' }
    : { why: 'ネットにつながらないので', back: 'ネットが戻ると自動で送ります。' };
}
