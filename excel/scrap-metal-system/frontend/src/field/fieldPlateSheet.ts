/** 外場の車両詳細・品目選びの判断（純関数） */
import { FREQUENT_REGIONS, PLATE_REGIONS, VALID_PLATE_CLASS_LETTERS, VALID_PLATE_KANA, filterPlateClass } from '../utils/plateValidation';
import type { FieldLang } from './fieldCopy';
import { kanaReading, regionLabel } from './fieldDataI18n';
import type { FieldPlateValue } from './fieldModel';

/** 分類番号は固定 25 個（大王 10-12 v19）。これ以外は右に常駐の鍵盤で打つ（10-26 裁定 134） */
export const FIELD_PLATE_CLASSES: readonly string[] = [
  '100', '130', '300', '301', '302', '330', '400', '401', '403', '405', '430', '431', '432', '433',
  '480', '481', '483', '484', '502', '503', '530', '580', '581', '583', '584',
];

/**
 * 車両詳細の「あとで」：1 回押せば明細へ（大王 10-23「没有时间输入车牌详细，要快速跳过」）。
 * 途中まで選んだ段があれば、それだけ保存して閉じる（何も変えていなければ書かない）
 */
export function plateSkipAction(initial: FieldPlateValue, v: FieldPlateValue): 'save' | 'close' {
  return v.region === initial.region && v.plateClass === initial.plateClass && v.kana === initial.kana ? 'close' : 'save';
}

/** かなの見せ方：日本語は原文、他の言語は読み（表に無いかなは原文のまま）。送る値はいつも原文 */
export function plateKanaText(lang: FieldLang, kana: string): string {
  return kanaReading(lang, kana) ?? kana;
}

/** 「姫路 400 あ」／非日本語は「Himeji 400 a」 —— 決まっていない段は「＿」 */
export function platePreview(lang: FieldLang, v: FieldPlateValue): string {
  const region = v.region ? (lang === 'ja' ? v.region : regionLabel(lang, v.region)) : '＿';
  return `${region} ${v.plateClass || '＿'} ${v.kana ? plateKanaText(lang, v.kana) : '＿'}`;
}

// ── 車牌のかな：五十音表 10 列×5 段（大王 10-21 問答卡 ①・外場だけ。09-18 の KANA_FLAT 7 列は PC・OCR で続く） ──

const GOJUON_COLUMNS = ['あいうえお', 'かきくけこ', 'さしすせそ', 'たちつてと', 'なにぬねの', 'はひふへほ', 'まみむめも', 'や_ゆ_よ', 'らりるれろ', 'わ___を'];

/**
 * 1 列＝1 行（あ・か・さ…）、上から あ段→お段。車牌に使えない字（お・し・へ）と や・わ行の空き席は null（空けて席を残す）。
 * 段の見出しは付けない（09-18 裁定「去掉标签」は守る）。使える字の正本は VALID_PLATE_KANA。
 */
export const FIELD_KANA_COLUMNS: (string | null)[][] = GOJUON_COLUMNS.map((col) =>
  [...col].map((ch) => (ch !== '_' && VALID_PLATE_KANA.includes(ch) ? ch : null)));

// ── 地名：地方を選んでから地名（D 草稿 (2)） ──

/** 左の地方の釦。先頭は「よく使う」（店の近く 16 か所） */
export const FREQUENT_AREA = '★';
export const FIELD_REGION_AREAS: { area: string; regions: string[] }[] = [
  { area: FREQUENT_AREA, regions: FREQUENT_REGIONS },
  ...PLATE_REGIONS,
];

/** 開いたときの地方：未選択かよく使う地名なら「よく使う」、ほかはその地名の地方 */
export function initialRegionArea(region: string): string {
  if (!region || FREQUENT_REGIONS.includes(region)) return FREQUENT_AREA;
  return PLATE_REGIONS.find((a) => a.regions.includes(region))?.area ?? FREQUENT_AREA;
}

// ── 分類番号：右に常駐の画面の鍵盤（系統の鍵盤を出さない・「その他」を押さずに打てる・10-26 裁定 134） ──

export const PLATE_CLASS_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
export const PLATE_CLASS_LETTERS = VALID_PLATE_CLASS_LETTERS.split('');

/** その鍵を押したら字が増えるか（1 桁目は数字だけ・2〜3 桁目は数字か許された英字・3 桁まで）。規則は filterPlateClass のまま */
export function plateClassKeyEnabled(value: string, key: string): boolean {
  return filterPlateClass(value + key).length > value.length;
}

/** 鍵盤の枠に最初から出す字：いまの番号が 25 個に無ければそれ（直せるように）、あれば空 */
export function initialTypedClass(plateClass: string): string {
  return plateClass && !FIELD_PLATE_CLASSES.includes(plateClass) ? plateClass : '';
}

/** 鍵を押した後：3 桁になったら決定してかなへ（決定を押さなくてよい）。1〜2 桁は「決定」で */
export function typePlateClass(value: string, key: string): { typed: string; done: boolean } {
  const typed = filterPlateClass(value + key);
  return { typed, done: typed.length >= 3 };
}
