/** 日本ナンバープレート分類番号の有効英字 (国土交通省: A,C,F,H,K,L,M,P,X,Y) */
export const VALID_PLATE_CLASS_LETTERS = 'ACFHKLMPXY';
import type { TranslateParams, TranslationKey } from '../i18n';

/**
 * 車牌入力の言い分。<b>文案ではなく i18n のキー</b>を返す。
 *
 * <p>🔴 2026-09-17 まで日本語の文そのものを返しており、画面側が
 * <b>「日本語 → 訳」の写像を 3 か所に書き写して</b>いた
 * （`ClassNumPad.translatedClassHint` / `PlateQuickEntry.classMessage` /
 * `PlateCard.translateClassMessage`）。そして写し忘れた 2 か所
 * （`CustomerSearchDropdown` / `CustomerManagement` のインライン編集）は
 * <b>中文の画面に日本語をそのまま出していた</b>。</p>
 *
 * <p>同じ判断が 5 か所に散る形そのものを直す —— ここがキーを返せば、
 * 呼び出し点は `t(m.key, m.params)` と書くしかなくなり、訳し忘れが作れない。</p>
 */
export type PlateMessage = { readonly key: TranslationKey; readonly params?: TranslateParams };

const CLASS_LETTERS_PARAM = () => ({ letters: VALID_PLATE_CLASS_LETTERS.split('').join(' ') });


/**
 * 分類番号バリデーション（国土交通省ルール）
 * 形式: 1〜3桁 — 第1位は数字のみ、第2・3位は数字または指定英字(A,C,F,H,K,L,M,P,X,Y)
 * 例: 300, 30A, 3C7, 5FH, 3AA
 */
export function validatePlateClass(v: string): PlateMessage | null {
  if (!v) return null;
  const allowed = `[0-9${VALID_PLATE_CLASS_LETTERS}]`;
  const re = new RegExp(`^[0-9]${allowed}{0,2}$`);
  if (re.test(v)) return null;
  // Check if invalid letters were used
  for (let i = 0; i < v.length; i++) {
    const ch = v[i];
    if (/[A-Z]/.test(ch) && !VALID_PLATE_CLASS_LETTERS.includes(ch)) {
      return { key: 'plateUi.classAllowedLetters', params: CLASS_LETTERS_PARAM() };
    }
  }
  if (v.length > 0 && /[A-Z]/.test(v[0])) return { key: 'plateUi.classFirstDigit' };
  return { key: 'plateUi.classHelp' };
}

/**
 * 日本ナンバープレートで使用されるひらがな。お・し・へ・ん は使わない（へ は 2026-09-26 に外した・総指揮 0）。
 * ⚠️ 後端 CustomerService と 1 字も違えない（PlateConstantsFrontEndParityTest）。
 * 既に「へ」を持つ記録（本番 0 行・2026-09-26 実測）は読み・表示とも従来どおりで、断るのは新しく書く値だけ。
 */
export const VALID_PLATE_KANA = 'あいうえかきくけこさすせそたちつてとなにぬねのはひふほまみむめもやゆよらりるれろわを';

/** かなバリデーション: 車牌用ひらがな1文字のみ */
export function validatePlateKana(v: string): PlateMessage | null {
  if (!v) return null;
  if (v.length === 1 && VALID_PLATE_KANA.includes(v)) return null;
  if (v.length === 1 && /[\u3040-\u309F]/.test(v)) return { key: 'plateUi.kanaNotAllowed' };
  return { key: 'plateUi.kanaOneChar' };
}

/** 全角英数字→半角変換 */
function toHalfWidth(s: string): string {
  return s.replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
}

/**
 * 分類番号の入力フィルタ（国土交通省ルール準拠）
 * 全角→半角変換後、位置ごとにフィルタ:
 *  - 1桁目: 数字のみ
 *  - 2・3桁目: 数字 または 許可英字(A,C,F,H,K,L,M,P,X,Y)のみ
 */
export function filterPlateClass(v: string): string {
  const half = toHalfWidth(v).toUpperCase();
  let result = '';
  for (const ch of half) {
    if (result.length >= 3) break;
    if (result.length === 0) {
      // 1桁目: 数字のみ
      if (/[0-9]/.test(ch)) result += ch;
    } else {
      // 2・3桁目: 数字 or 許可英字
      if (/[0-9]/.test(ch) || VALID_PLATE_CLASS_LETTERS.includes(ch)) result += ch;
    }
  }
  return result;
}

/**
 * 分類番号の入力で「なぜ字が出なかったのか」を返す。落ちた字が無ければ null。
 *
 * <p>なぜ要るのか（大王 2026-08-15）。この枠は打ち間違えても**何も言わない**。
 * `ZZ` を打つと枠は空のまま、`9999` を打つと `999` になる。画面には一切出ない。
 * {@link filterPlateClass} が onChange の時点で不正文字を捨ててしまうので、
 * 検証（{@link validatePlateClass}）は綺麗な値しか受け取れず、
 * 部品側に用意されている赤い吹き出しが**到達不能**になっていた。</p>
 *
 * <p><strong>{@link filterPlateClass} と同じ走査をする。</strong>
 * 「raw と filtered を長さで比べる」書き方だと、全角 `３００` や小文字 `30a` を
 * 「落ちた」と誤検出する（濾過は toHalfWidth + toUpperCase してから捨てるため）。
 * 判定の順序も濾過に合わせてあるので、片方だけ規則を変えると
 * `explainMatchesFilter` の不変条件テストが落ちる。</p>
 */
export function explainPlateClassInput(raw: string): PlateMessage | null {
  if (!raw) return null;
  const half = toHalfWidth(raw).toUpperCase();
  let kept = 0;
  for (const ch of half) {
    if (kept >= 3) return { key: 'plateUi.classMax' };
    if (kept === 0) {
      if (/[0-9]/.test(ch)) { kept++; continue; }
      return { key: 'plateUi.classFirstDigit' };
    }
    if (/[0-9]/.test(ch) || VALID_PLATE_CLASS_LETTERS.includes(ch)) { kept++; continue; }
    if (/[A-Z]/.test(ch)) return { key: 'plateUi.classAllowedLetters', params: CLASS_LETTERS_PARAM() };
    return { key: 'plateUi.classAllowedChars', params: CLASS_LETTERS_PARAM() };
  }
  return null;
}

/** よく使う地域（神奈川・厚木近隣） — RegionPickerで最上部に表示 */
export const FREQUENT_REGIONS = ['相模', '横浜', '湘南', '川崎', '品川', '多摩', '八王子', '練馬', '足立', '大宮', '所沢', '川越', '川口', '千葉', '習志野', '船橋'];

/**
 * 日本ナンバープレート地域名（国土交通省管轄、地方運輸局別）。
 * 2026-10-14 に国交省の現行地名表示 139 件へ揃えた（大王「袖ケ浦が選べない」—— それまで 121 件で 18 件欠けていた）。
 * 袖ヶ浦は板の表記どおり小さい「ヶ」。大きい「ケ」で打っても `searchRegions` が拾う。
 */
export const PLATE_REGIONS: { area: string; regions: string[] }[] = [
  { area: '北海道', regions: ['札幌', '函館', '旭川', '室蘭', '苫小牧', '釧路', '知床', '帯広', '十勝', '北見'] },
  { area: '東北', regions: ['青森', '弘前', '八戸', '岩手', '盛岡', '平泉', '宮城', '仙台', '秋田', '山形', '庄内', '福島', '会津', 'いわき', '郡山', '白河'] },
  { area: '関東', regions: ['水戸', 'つくば', '土浦', '宇都宮', '那須', 'とちぎ', '日光', '群馬', '前橋', '高崎', '大宮', '所沢', '熊谷', '春日部', '川越', '川口', '越谷'] },
  { area: '千葉', regions: ['千葉', '成田', '習志野', '市川', '船橋', '袖ヶ浦', '市原', '柏', '野田', '松戸'] },
  { area: '東京', regions: ['品川', '練馬', '足立', '八王子', '多摩', '杉並', '世田谷', '板橋', '江東', '葛飾', '江戸川'] },
  { area: '神奈川', regions: ['横浜', '川崎', '相模', '湘南'] },
  { area: '甲信越', regions: ['山梨', '富士山', '新潟', '長岡', '上越', '長野', '松本', '安曇野', '諏訪', '南信州'] },
  { area: '北陸', regions: ['富山', '石川', '金沢', '福井'] },
  { area: '東海', regions: ['岐阜', '飛騨', '静岡', '浜松', '沼津', '伊豆', '名古屋', '豊橋', '三河', '岡崎', '豊田', '一宮', '春日井', '尾張小牧'] },
  { area: '近畿', regions: ['三重', '鈴鹿', '四日市', '伊勢志摩', '滋賀', '彦根', '京都', '大阪', 'なにわ', '和泉', '堺', '神戸', '姫路', '奈良', '飛鳥', '和歌山'] },
  { area: '中国', regions: ['鳥取', '島根', '出雲', '岡山', '倉敷', '広島', '福山', '山口', '下関'] },
  { area: '四国', regions: ['徳島', '香川', '高松', '愛媛', '高知'] },
  { area: '九州・沖縄', regions: ['福岡', '北九州', '久留米', '筑豊', '佐賀', '長崎', '佐世保', '熊本', '大分', '宮崎', '鹿児島', '奄美', '沖縄'] },
];
