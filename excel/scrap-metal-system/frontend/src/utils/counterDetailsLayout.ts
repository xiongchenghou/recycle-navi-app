import type { CounterLineItem } from './counterTablet';

/**
 * 受付 iPad「お取引の内容」の版面（裁定 232〔仮番〕・D 草稿 7VeqXzWyiqm5Jx327u3FWQ「全开」・大王 2026-11-07）。
 * 判断はここ、JSX は並べるだけ（並行窓口の作法 ⑦）。
 *
 * <p>🔴 寸法は<b>柱（`FaceLayout` の外枠）の実寸</b>から決める。草稿の段（画面幅 1000／900／700・画面高 700／600）は
 * 画面全体を前提にしていたので、実際の頁の頭（65px）と `main` の余白（左右 40・上下 24）を引いた柱の値へ置き直した。
 * 同じ大きさの画面なら場面が変わっても箱の高さは変わらない（裁定 111）。</p>
 */

/** 柱の幅の段（草稿の画面幅 1000／900／700 − `main` の左右余白） */
const COL_W_WIDE = 960;
const COL_W_MID = 860;
const COL_W_NARROW = 676;
/** 柱の高さの段（草稿の画面高 700／600 − 頁の頭 65 − `main` の上下 24） */
const COL_H_SMALL = 611;
const COL_H_TINY = 511;

export interface CounterDetailsPageLayout {
  /** 幅が足りず合計区を縦に積む便 */
  narrow: boolean;
  /** 幅 1000 以上相当（1 行カードの数字を大きくする余りがある） */
  wide: boolean;
  /** 幅 900 未満相当（列を詰める・合計の右を 360 へ） */
  mid: boolean;
  /** 高さが足りない便（行間を詰める・備考 16px） */
  small: boolean;
  /** 見出し行の高さ（細条の有無で変えない・裁定 111） */
  headH: number;
  padY: number;
  /** 合計区の高さ */
  receiptH: number;
  /** 合計区の右の幅（縦積みの便は null） */
  receiptRightW: number | null;
  /** 合計区の右の段（合計・差し引き・渡す額） */
  receiptRows: string;
  /** 主釦の高さ。ここだけ 60 まで詰める（裁定 5-4 の下限 56 は割らない） */
  primaryH: number;
  /** 細条の副句（三語）を出すか */
  stripSub: boolean;
  /** 細条の絵を出すか */
  stripArt: boolean;
}

export function counterDetailsPageLayout(colW: number | null | undefined, colH: number | null | undefined): CounterDetailsPageLayout {
  const w = colW && colW > 0 ? colW : 984;
  const h = colH && colH > 0 ? colH : 655;
  const narrow = w < COL_W_NARROW;
  const mid = w < COL_W_MID;
  const small = h < COL_H_SMALL;
  const tiny = h < COL_H_TINY;
  return {
    narrow, wide: w >= COL_W_WIDE, mid, small,
    headH: small ? 44 : 48,
    padY: small ? 8 : 12,
    /* 幅 860 未満は左半が狭く、集計と案内が 2 行ずつになる */
    receiptH: narrow ? 210 : mid ? (small ? 124 : 132) : small ? 104 : 112,
    receiptRightW: narrow ? null : mid ? 360 : 440,
    receiptRows: narrow ? '46px 22px 34px' : tiny ? '40px 18px minmax(0,1fr)' : small ? '44px 20px minmax(0,1fr)' : '46px 24px minmax(0,1fr)',
    primaryH: tiny ? 60 : 72,
    stripSub: w >= COL_W_WIDE,
    stripArt: !narrow,
  };
}

/**
 * 表頭・伝票の組頭の高さ。箱の罫（上下 1 ＋丸め 1）は箱の高さから先に引く。
 * 表頭は 2 行（1 行目＝名前 15px・2 行目＝単位・税 13px）＋上下 8px（明細の見た目・D 稿の磨き 11-24）。
 */
export const DETAILS_TABLE_HEAD_H = 44;
export const DETAILS_TABLE_GROUP_H = 28;
const DETAILS_BOX_RULE_H = 3;
/** 狭い・低い便の行の下限（品名＋内訳の 2 行が入る高さ）。これより低くは割らず、箱の中を滾らせる */
export const DETAILS_TABLE_ROW_MIN_H = 38;

export type CounterDetailsTier = 'card' | 'l' | 'm' | 's';

export interface CounterDetailsTableFit {
  rowH: number;
  tier: CounterDetailsTier;
  /** 行の下に「以上 N 品目」の終わりの線（{@link DETAILS_TABLE_END_H}）を置く余地があるか。1〜2 行で行高を抑えた便だけ */
  endLine: boolean;
  /** 列幅（No・品名は残り・正味・単価・金額）。品名は null（`table-layout: fixed` の余り） */
  widths: { no: number; net: number; unit: number; amount: number };
  px: { name: number; sub: number; net: number; unit: number; amount: number; no: number };
}

/** 単価は金額より一段下げる（明細の見た目改善 B・大王 11-24）。No. の丸はカードでも 30px（E） */
const TIER_PX: Record<CounterDetailsTier, CounterDetailsTableFit['px']> = {
  card: { name: 30, sub: 17, net: 26, unit: 20, amount: 32, no: 30 },
  l: { name: 22, sub: 15, net: 22, unit: 16, amount: 24, no: 30 },
  m: { name: 19, sub: 13.5, net: 19, unit: 15, amount: 20, no: 26 },
  s: { name: 17, sub: 12, net: 17, unit: 14, amount: 18, no: 24 },
};

/**
 * 1〜2 行の便の行高の上限（明細の見た目改善 H・大王 11-24 で裁定 232 の「1〜2 行は箱を撑满」を改める）。
 * 箱いっぱいに伸ばすと品名と数字が上下に離れて「空いている」に見えた。余りは下の白に残し、終わりの線で締める。
 * 130 以上なのでカードの段はそのまま。
 */
export const DETAILS_TABLE_FEW_ROWS_MAX_H = 132;
/** 終わりの線「以上 N 品目」の高さ */
export const DETAILS_TABLE_END_H = 32;

/** 字幅の見積り（em）。数字・¥・英字は 0.6、「,」「.」・空白は 0.3、それ以外（かな・漢字）は 1 */
export function counterTextEm(text: string): number {
  let em = 0;
  for (const ch of text) em += /[0-9A-Za-z¥$\-−]/.test(ch) ? 0.6 : /[.,\s]/.test(ch) ? 0.3 : 1;
  return em;
}

/** 数量の末尾の単位（kg・本 など）を分ける。単位は字を小さく出す／内訳では最後に 1 回だけ書く */
export function counterSplitQuantity(value: string): { number: string; unit: string } {
  const m = /^(.*?[0-9.])([^0-9.,]+)$/.exec(value);
  return m ? { number: m[1], unit: m[2].trim() } : { number: value, unit: '' };
}

/** 数字が列に収まる字まで抑える（切れたら本末転倒）。これより小さくはしない */
const CELL_FONT_FLOOR = 13;
/** 左右の余白: 数字列は 4＋4、金額は右の青い太枠を避けて 4＋12 */
export const CELL_PAD_X = 8;
export const AMOUNT_PAD_X = 16;
/** 太字の数字は 0.6em より広い（1024 幅の実測: ¥1,505,090 が 20px で 127px）。少なく見ると青い太枠に触れる */
const AMOUNT_BOLD = 1.2;

function capped(want: number, availW: number, values: readonly number[], bold = 1): number {
  let px = want;
  for (const em of values) if (em > 0) px = Math.min(px, Math.floor(availW / (em * bold)));
  return Math.max(CELL_FONT_FLOOR, Math.min(want, px));
}

/**
 * 表の行高・字・列幅。箱の高さを行数で割って<b>撑满</b>する。ただし 1〜2 行の便は {@link DETAILS_TABLE_FEW_ROWS_MAX_H} で止める（H）。
 * 金額は最大 32px で合計の 42px を超えない（裁定 152）。行が多すぎる便だけ下限で止めて滾らせる。
 *
 * @param boxHeight 箱の実高。測れていなければ行の下限で仮に組む
 */
export function fitCounterDetailsTable(
  boxHeight: number | null | undefined,
  rowCount: number,
  groupCount: number,
  layout: Pick<CounterDetailsPageLayout, 'narrow' | 'mid' | 'wide'>,
  locale: string | null | undefined,
  items: ReadonlyArray<Pick<CounterLineItem, 'netWeight' | 'unitPrice' | 'amount'>> = [],
): CounterDetailsTableFit {
  const rows = Math.max(1, Math.round(rowCount));
  const avail = boxHeight != null && Number.isFinite(boxHeight) && boxHeight > 0
    ? boxHeight - DETAILS_BOX_RULE_H - DETAILS_TABLE_HEAD_H - Math.max(0, groupCount) * DETAILS_TABLE_GROUP_H
    : 0;
  const fill = Math.max(DETAILS_TABLE_ROW_MIN_H, Math.floor(avail / rows));
  const rowH = rows <= 2 ? Math.min(fill, DETAILS_TABLE_FEW_ROWS_MAX_H) : fill;
  const endLine = rowH < fill && avail - rows * rowH >= DETAILS_TABLE_END_H;
  const tier: CounterDetailsTier = rowH >= 130 ? 'card' : rowH >= 52 ? 'l' : rowH >= 42 ? 'm' : 's';
  const en = (locale ?? '').startsWith('en');
  const widths = layout.narrow ? { no: 32, net: 82, unit: 66, amount: 92 }
    : layout.mid ? { no: 38, net: 104, unit: 88, amount: 116 }
    : tier === 'card' && layout.wide ? { no: 52, net: 150, unit: 124, amount: 170 }
    : { no: 44, net: 120, unit: 100, amount: 152 };
  const px = { ...TIER_PX[tier] };
  if (layout.narrow) {
    px.net = Math.min(px.net, 17); px.unit = Math.min(px.unit, 14); px.amount = Math.min(px.amount, 18); px.name = Math.min(px.name, 19);
  } else if (layout.mid) {
    px.net = Math.min(px.net, 20); px.unit = Math.min(px.unit, 17); px.amount = Math.min(px.amount, 21);
  }
  if (en && tier === 'card') px.name = Math.min(px.name, 24);
  px.no = Math.min(px.no, widths.no - 8);
  const netEm = items.map((it) => {
    const { number, unit } = counterSplitQuantity(it.netWeight ?? '');
    return counterTextEm(number) + counterTextEm(unit) * 0.62;
  });
  px.net = capped(px.net, widths.net - CELL_PAD_X - 2, netEm, 1.1);
  px.unit = capped(px.unit, widths.unit - CELL_PAD_X, items.map((it) => counterTextEm(it.unitPrice ?? '')));
  px.amount = capped(px.amount, widths.amount - AMOUNT_PAD_X, items.map((it) => counterTextEm(it.amount ?? '')), AMOUNT_BOLD);
  return { rowH, tier, endLine, widths, px };
}

const TOTAL_PX = 42;
/** 渡す額（28px）より小さくしない —— 大きい字は常に伝票合計（裁定 152） */
const TOTAL_FLOOR_PX = 28;
const TOTAL_LABEL_PX = 17;
const TOTAL_GAP_X = 12;

/**
 * 合計の字。右列が固定幅なので、桁の多い金額と長い見出し（英語）が並ぶと 42px のままでは列を超える。
 * 行の高さは決まっているので、字だけ小さくしても周りは動かない（裁定 111）。
 *
 * @param receiptRightW null は列が 1 段に積まれる便で、横幅に余りがあるので 42px のまま
 */
export function counterDetailsTotalPx(total: string | null | undefined, label: string, receiptRightW: number | null): number {
  const em = counterTextEm(total ?? '') * AMOUNT_BOLD;
  if (receiptRightW == null || em <= 0) return TOTAL_PX;
  const avail = receiptRightW - counterTextEm(label) * TOTAL_LABEL_PX - TOTAL_GAP_X;
  return Math.max(TOTAL_FLOOR_PX, Math.min(TOTAL_PX, Math.floor(avail / em)));
}

export type CounterBreakdownKey = 'grossWeight' | 'emptyWeight' | 'dustDeduction' | 'weightDeduction';

export interface CounterDetailsBreakdown {
  /** 値のある項目だけ・紙の順。値は単位を外した数字 */
  parts: ReadonlyArray<{ key: CounterBreakdownKey; number: string }>;
  unit: string;
}

const BREAKDOWN_KEYS: readonly CounterBreakdownKey[] = ['grossWeight', 'emptyWeight', 'dustDeduction', 'weightDeduction'];

/**
 * 品名の下の「総重量 3,290.0 − 空車重量 3,000.0 − ダスト引 14.5 kg」。
 * 🔴 PDF に値のある項目は名前も数字も全部出す（裁定 90）。空の項目は書かず、架空の 0 も作らない。
 */
export function counterDetailsBreakdown(item: Pick<CounterLineItem, CounterBreakdownKey>): CounterDetailsBreakdown {
  let unit = '';
  const parts: { key: CounterBreakdownKey; number: string }[] = [];
  for (const key of BREAKDOWN_KEYS) {
    const v = item[key];
    if (!v) continue;
    const q = counterSplitQuantity(v);
    if (q.unit) unit = q.unit;
    parts.push({ key, number: q.number });
  }
  return { parts, unit };
}

/**
 * 表頭の「正味」に添える単位。全行が同じ単位（kg など）のときだけ返す —— 本・kg が混ざる便で表頭に kg と書くと嘘になる。
 * 行の中の単位は {@link counterSplitQuantity} がそのまま出す（明細の見た目改善 C）。
 */
export function counterDetailsHeadUnit(items: ReadonlyArray<Pick<CounterLineItem, 'netWeight'>>): string {
  const units = new Set(items.map((it) => counterSplitQuantity(it.netWeight ?? '').unit).filter(Boolean));
  return units.size === 1 ? [...units][0] : '';
}

/** 表頭の 2 行目の字（D 稿 11-24 改）: 三か国語とも同じ 12px・縮めない・折らない */
export const DETAILS_HEAD_SUB_PX = 12;

/**
 * 表頭の 2 行目に出す字（D 稿 11-24 改: 縮めず折らず、三か国語とも同じ大きさ）。
 * 12px のまま入れば「単位＋税の区分」、入らない狭い柱（iPad の 1024 幅では起きない）だけ単位を外して税の区分を残す
 * —— 単位は正味の列の 2 行目にも在り、税の区分は消さない。
 * @param pad 列の左右の余白の和（数字列 8・金額 16）
 */
export function counterDetailsHeadSub(full: string, short: string, colW: number, pad = 8): string {
  return counterHeadSubEm(full) * DETAILS_HEAD_SUB_PX <= colW - pad ? full : short;
}

/**
 * 表頭の 2 行目の字幅（em）。`counterTextEm` は「/」「·」を和文の 1 字と数えて英語の「¥/kg incl. tax」を 1 字ぶん大きく見積もる
 * （実の字幅は「/」約 .3・「·」約 .3）。ここでは「/」を英字（.6）、「·」を「.」（.3）と数える —— まだ少し大きめ（入ると言えば必ず入る側）。
 * 和文の中点「・」は全角のまま 1。
 */
export function counterHeadSubEm(text: string): number {
  return counterTextEm(text.replace(/\//g, 'a').replace(/\u00b7/g, '.'));
}

/** 行の上の余白（明細の見た目改善 A）: 品名＋内訳の塊を行の中で上下中央へ。測れない（0）・入り切らない便は 0 */
export function counterDetailsRowPad(rowH: number, blockH: number): number {
  return blockH > 0 ? Math.max(0, Math.floor((rowH - blockH) / 2)) : 0;
}
