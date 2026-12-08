/**
 * 送った後に Excel で直された伝票（A 差し戻し②）。
 * 手書きは止めて 30 秒で送る（handWatch.ts）ので、皮重待ちの間に 30 秒たつと皮重 0 で系統に入る。その後で皮重を書き足すと
 * 台帳の式の金額だけが変わり、系統の金額（系統金額・系統合計）とは黙って食い違ったままだった。
 * → 同期済で 台帳の金額 ≠ 系統金額 の伝票を数え、面板に黄色で出す。「直す」でその伝票を未同期（版は残す）にして補発＝直しの PUT。
 * 送った時から違っていた伝票（successChanges が「台帳は直していません」と書いた・端数など）は数えない（「直す」が回り続けない）。
 * 金額の変わらない直し（車号・顧客・備考）は隠し列「送った中身」の指紋で見る（sentSnapshot.ts・大王 11-24）。
 */
import { isPendingRow, PENDING, SYNCED, parseDate, type Row, type RowChange } from './ledger';
import { DONE } from './webPull';
import { sentSig } from './sentSnapshot';

export const DRIFT_TEXT = 'Excel と系統が違います。『直す』で送ってください';
/** successChanges が送った時の食い違いに書く印（ledger.ts） */
const SENT_WITH_DIFF = '系統と金額が違います（台帳は直していません）';

const blank = (v: unknown) => v == null || String(v).trim() === '';
const differs = (a: unknown, b: unknown) => {
  if (blank(a) || blank(b)) return false;
  const x = Number(a), y = Number(b);
  return Number.isFinite(x) && Number.isFinite(y) && x !== y;
};

function drifted(r: Row): boolean {
  if (r.状態 !== SYNCED || !/^\d+$/.test(String(r.伝票番号 ?? '').trim()) || blank(r.version)) return false;
  // 人が書く欄が送った時と違う（車号・顧客・備考も）。指紋の無い前の簿の行は「一致」とみなす（見回りでは書かない）
  if (!blank(r.送った中身) && String(r.送った中身) !== sentSig(r)) return true;
  return !String(r.最後エラー ?? '').startsWith(SENT_WITH_DIFF)
    && (differs(r.金額, r.系統金額) || differs(r.伝票合計, r.系統合計));
}

/** 食い違っている伝票の番号（並びは台帳の順） */
export function driftSlips(rows: Row[]): string[] {
  return [...new Set(rows.filter(drifted).map((r) => String(r.伝票番号).trim()))];
}

/**
 * 表の頭の欄（送るときは 1 行目しか読まない・ledger.ts buildSlip）。A の観察: 2 行目から下だけ直すと
 * 直した値は送られないのに黄字が消え、また黙って食い違う → 行ごとに違えば「直す」で送らない
 */
const HEAD: Array<[keyof Row, string, (v: unknown) => string]> = [
  ['日付', '日付', (v) => parseDate(v) ?? String(v ?? '').trim()],
  ['区分', '区分', (v) => String(v ?? '').trim()],
  ['支払', '支払', (v) => String(v ?? '').trim()],
  ['車号', '車号', (v) => String(v ?? '').trim()],
  ['顧客入力', 'お客様', (v) => String(v ?? '').trim()],
  ['税率', '税率', (v) => (blank(v) ? '' : String(Number(v)))],
  ['備考', '備考', (v) => String(v ?? '').trim()],
];

/** 伝票番号 → 行ごとに違う頭の欄の名前（下の行が空なのは 1 行目を使うので数えない・手書きは 1 行目だけ書く） */
export function headMismatch(rows: Row[], nos: string[]): Map<string, string[]> {
  const want = new Set(nos);
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const no = String(r.伝票番号 ?? '').trim();
    if (want.has(no)) groups.set(no, [...(groups.get(no) ?? []), r]);
  }
  const out = new Map<string, string[]>();
  for (const [no, rs] of groups) {
    // 1 行目と違う値が下の行にあれば送られない（1 行目が空で下にだけ書いた場合も）。下の行が空なのは 1 行目を使うので良い
    const bad = HEAD.filter(([k, , norm]) => rs.slice(1).some((r) => norm(r[k]) !== '' && norm(r[k]) !== norm(rs[0][k]))).map(([, label]) => label);
    if (bad.length) out.set(no, bad);
  }
  return out;
}

/** 面板の言い方（無ければ空） */
export function mixedText(m: Map<string, string[]>): string {
  if (!m.size) return '';
  const labels = [...new Set([...m.values()].flat())];
  return `同じ伝票で${labels.join('・')}が行ごとに違います。どの行も同じにしてください（No.${[...m.keys()].join('・')}）`;
}

/** 「直す」: その伝票の同期済の行を未同期に（版は残す＝collectPending が直しとして PUT する）。頭の欄が揃っていない伝票は送らない */
export function driftFixChanges(rows: Row[], nos: string[]): RowChange[] {
  const mixed = headMismatch(rows, nos);
  const want = new Set(nos.filter((no) => !mixed.has(no)));
  return rows.flatMap((r, idx): RowChange[] =>
    r.状態 === SYNCED && want.has(String(r.伝票番号 ?? '').trim()) ? [{ idx, set: { 状態: PENDING, 最後エラー: '' } as Row }] : []);
}

/**
 * 送る前・送った後の伝票で頭の欄が行ごとに違う（A の観察・統括窗 11-24）。送るのは 1 行目の値のまま止めない（止めると系統に入らない＝営業を止める）。
 * before: 送っていない（未同期・手書き）、after: 送った（同期済・完了）。drift の伝票は「どの行も同じに」の方で言うので入れない。
 * 作廃・要確認・要選択は言わない（別の言い方がある）
 */
export interface HeadNotices { before: Map<string, string[]>; after: Map<string, string[]> }
export function headNotices(rows: Row[], drift: string[]): HeadNotices {
  const skip = new Set(drift);
  const unsent = new Set<string>();
  const sent = new Set<string>();
  for (const r of rows) {
    const no = String(r.伝票番号 ?? '').trim();
    if (!no || skip.has(no)) continue;
    if (isPendingRow(r)) unsent.add(no);
    else if (r.状態 === SYNCED || r.状態 === DONE) sent.add(no);
  }
  const before = headMismatch(rows, [...unsent]);
  const after = headMismatch(rows, [...sent].filter((no) => !unsent.has(no)));
  return { before, after };
}

/** 見回りで出し直すかを決める数 */
export function noticeCount(rows: Row[]): number {
  const n = headNotices(rows, driftSlips(rows));
  return n.before.size + n.after.size;
}

/** 面板の言い方（どの値で系統に入る・入ったか）。無ければ空 */
export function noticeText(n: HeadNotices): string {
  const line = (m: Map<string, string[]>, verb: string) => (m.size
    ? `同じ伝票で${[...new Set([...m.values()].flat())].join('・')}が行ごとに違います。系統には 1 行目の値で${verb}（No.${[...m.keys()].join('・')}）`
    : '');
  return [line(n.before, '入ります'), line(n.after, '入りました')].filter(Boolean).join('\n');
}
