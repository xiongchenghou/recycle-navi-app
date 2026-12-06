/**
 * 車牌のかなを五十音の行（あ行・か行…）に並べた表。
 *
 * ## なぜ作ったか
 *
 * かなの並べ方が **2 つの部品で食い違っていた**:
 *
 * | 部品 | 並べ方 |
 * |---|---|
 * | `KanaPicker` | 行ごと（あ行・か行…）に**手書きで**列挙 |
 * | 旧 `PlateDetailPanel`（11-07 廃止・裁定 233） | `VALID_PLATE_KANA` を 1 文字ずつ**43 個ベタ並び** |
 *
 * ベタ並びのほうは、手機で 1 文字 28px の升目が 43 個続くだけで、
 * 探す手掛かりが何も無い（日本のかなは本来「あ行・か行…」で引く）。
 * 大王の指摘「这么小能舒服吗」の対象の一つ。
 *
 * 3 つ目の写しを作らないよう、**行分けをここへ寄せる**。
 *
 * ## 正本は `VALID_PLATE_KANA` のまま
 *
 * ここは「どの字が使えるか」を決めない。**並び順だけ**を決める。
 * 使える字が増減したら `VALID_PLATE_KANA` の側を直せば、この表は自動で追従する。
 * 追従できない字（五十音表に席が無い字）が来たら**テストが赤くなる**ので、
 * 黙って消えることはない。
 */

import { VALID_PLATE_KANA } from './plateValidation';

/** 五十音表の全席。ここに無い字が `VALID_PLATE_KANA` へ入るとテストが落ちる。 */
const GOJUON: { label: string; chars: string[] }[] = [
  { label: 'あ行', chars: ['あ', 'い', 'う', 'え', 'お'] },
  { label: 'か行', chars: ['か', 'き', 'く', 'け', 'こ'] },
  { label: 'さ行', chars: ['さ', 'し', 'す', 'せ', 'そ'] },
  { label: 'た行', chars: ['た', 'ち', 'つ', 'て', 'と'] },
  { label: 'な行', chars: ['な', 'に', 'ぬ', 'ね', 'の'] },
  { label: 'は行', chars: ['は', 'ひ', 'ふ', 'へ', 'ほ'] },
  { label: 'ま行', chars: ['ま', 'み', 'む', 'め', 'も'] },
  { label: 'や行', chars: ['や', 'ゆ', 'よ'] },
  { label: 'ら行', chars: ['ら', 'り', 'る', 'れ', 'ろ'] },
  { label: 'わ行', chars: ['わ', 'を', 'ん'] },
];

export interface KanaRow {
  label: string;
  chars: string[];
}

/**
 * 車牌に使えるかなだけを五十音の行順に並べた表。
 *
 * 使えない字（お・し・へ・ん）は**席ごと落とす** — 押せない升目を並べても
 * 指の的が増えるだけで、探しやすくはならない。
 */
export const KANA_ROWS: KanaRow[] = GOJUON.map((row) => ({
  label: row.label,
  chars: row.chars.filter((ch) => VALID_PLATE_KANA.includes(ch)),
})).filter((row) => row.chars.length > 0);

/** 表に並んでいる字を全部、行順に平らへ。 */
export const KANA_FLAT: string[] = KANA_ROWS.flatMap((r) => r.chars);

/**
 * 🔴 かな板 A（大王 2026-10-10「板选 A」・草稿 v3.2）: <b>五十音表そのままの位置</b>に置く 10 列 × 5 段。
 * 列は あ行→わ行（左→右）、段は あ・い・う・え・お（上→下）。
 *
 * <p>車牌に使わない字（お・し・へ）と、や行・わ行の空席は {@code null}＝<b>空き枠のまま席を詰めない</b>。
 * 詰めると字の場所が行ごとにずれ、客は一つずつ目で追うことになる（10-10 大王「很难找到想输入的那个假名」）。
 * 行見出しは置かない（09-18「去掉标签」）。使える字の正本は {@link VALID_PLATE_KANA}（ここは位置だけ）。</p>
 */
export const KANA_GRID_COLUMNS = 10;
const GOJUON_POSITIONS: (string | null)[][] = [
  ['あ', 'い', 'う', 'え', 'お'],
  ['か', 'き', 'く', 'け', 'こ'],
  ['さ', 'し', 'す', 'せ', 'そ'],
  ['た', 'ち', 'つ', 'て', 'と'],
  ['な', 'に', 'ぬ', 'ね', 'の'],
  ['は', 'ひ', 'ふ', 'へ', 'ほ'],
  ['ま', 'み', 'む', 'め', 'も'],
  ['や', null, 'ゆ', null, 'よ'],
  ['ら', 'り', 'る', 'れ', 'ろ'],
  ['わ', null, null, null, 'を'],
];
/** 段ごと（あ段・い段…）に左→右へ平らにした 50 枠。使えない字は null */
export const KANA_GRID_A: (string | null)[] = [0, 1, 2, 3, 4].flatMap((row) =>
  GOJUON_POSITIONS.map((column) => {
    const ch = column[row];
    return ch && VALID_PLATE_KANA.includes(ch) ? ch : null;
  }));


/**
 * PC の車牌詳細の 5 列（行見出し＋あ段〜お段・裁定 29 補注／233⑥）を<b>席を詰めずに</b>並べた表（大王 2026-11-19「B 一键整套」③）。
 * 使えない字（お・し・へ・ん）と、や行・わ行の空席は {@code null}＝空き枠。詰めると「す」が「さ」の隣へ来て、
 * 行ごとに字の場所が違ってしまう（10-10「很难找到想输入的那个假名」と同じ理屈）。
 */
export interface KanaFixedRow {
  label: string;
  cells: (string | null)[];
}
export const KANA_ROWS_FIXED: KanaFixedRow[] = GOJUON_POSITIONS.map((column, i) => ({
  label: GOJUON[i].label,
  cells: column.map((ch) => (ch && VALID_PLATE_KANA.includes(ch) ? ch : null)),
}));
