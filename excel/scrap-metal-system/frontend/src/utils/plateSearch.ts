import { FREQUENT_REGIONS, PLATE_REGIONS, VALID_PLATE_KANA, validatePlateClass } from './plateValidation';
import { romajiToHiragana, hiraganaToKatakana } from './romajiKana';
import { foldPinyin } from './pinyinFold';

/**
 * 車牌の 3 項（地名・分類番号・かな）を<b>探す・選ぶ</b>ための純関数（大王 2026-09-26「極為方便」）。
 *
 * <p>🔴 <b>PC の車牌詳細（PlateQuickEntry・MiniRegionPicker）と iPad の受付が
 * 同じこの 1 本を使う。</b>どちらかに書き写すと、片方だけ直る日が来る。</p>
 *
 * <p>地名・かなの<b>集合</b>は `plateValidation.ts` が正本（後端と 1 字も違えない・
 * `PlateConstantsFrontEndParityTest`）。ここは<b>読み</b>と<b>探し方</b>だけを持つ。</p>
 */

/**
 * 地名 → ひらがなの読み。出どころ: 旧 `MiniRegionPicker.tsx` の内蔵表（121 件）をそのまま移した
 * （2026-09-26。地名表 `PLATE_REGIONS` と同数・試験で欠けを検知）。2026-10-14 に国交省の 139 件へ 18 件足した。
 */
export const REGION_READINGS: Record<string, string> = {
  '札幌':'さっぽろ','函館':'はこだて','旭川':'あさひかわ','室蘭':'むろらん','釧路':'くしろ','帯広':'おびひろ','北見':'きたみ',
  '青森':'あおもり','八戸':'はちのへ','岩手':'いわて','盛岡':'もりおか','平泉':'ひらいずみ','宮城':'みやぎ','仙台':'せんだい',
  '秋田':'あきた','山形':'やまがた','庄内':'しょうない','福島':'ふくしま','会津':'あいづ','郡山':'こおりやま',
  '水戸':'みと','土浦':'つちうら','宇都宮':'うつのみや','那須':'なす','群馬':'ぐんま','前橋':'まえばし','高崎':'たかさき',
  '大宮':'おおみや','所沢':'ところざわ','熊谷':'くまがや','春日部':'かすかべ','川越':'かわごえ','川口':'かわぐち','越谷':'こしがや',
  '千葉':'ちば','成田':'なりた','習志野':'ならしの','市川':'いちかわ','船橋':'ふなばし','柏':'かしわ','野田':'のだ','松戸':'まつど',
  '品川':'しながわ','練馬':'ねりま','足立':'あだち','八王子':'はちおうじ','多摩':'たま','杉並':'すぎなみ','世田谷':'せたがや',
  '板橋':'いたばし','江東':'こうとう','葛飾':'かつしか',
  '横浜':'よこはま','川崎':'かわさき','相模':'さがみ','湘南':'しょうなん',
  '山梨':'やまなし','富士山':'ふじさん','新潟':'にいがた','長岡':'ながおか','長野':'ながの','松本':'まつもと','諏訪':'すわ',
  '富山':'とやま','石川':'いしかわ','金沢':'かなざわ','福井':'ふくい',
  '岐阜':'ぎふ','飛騨':'ひだ','静岡':'しずおか','浜松':'はままつ','沼津':'ぬまづ','伊豆':'いず','名古屋':'なごや',
  '豊橋':'とよはし','三河':'みかわ','岡崎':'おかざき','豊田':'とよた','一宮':'いちのみや','春日井':'かすがい','尾張小牧':'おわりこまき',
  '三重':'みえ','鈴鹿':'すずか','四日市':'よっかいち','滋賀':'しが','京都':'きょうと','大阪':'おおさか',
  '和泉':'いずみ','堺':'さかい','神戸':'こうべ','姫路':'ひめじ','奈良':'なら','和歌山':'わかやま',
  '鳥取':'とっとり','島根':'しまね','岡山':'おかやま','倉敷':'くらしき','広島':'ひろしま','福山':'ふくやま','山口':'やまぐち','下関':'しものせき',
  '徳島':'とくしま','香川':'かがわ','愛媛':'えひめ','高知':'こうち',
  '福岡':'ふくおか','北九州':'きたきゅうしゅう','久留米':'くるめ','筑豊':'ちくほう','佐賀':'さが','長崎':'ながさき','佐世保':'させぼ',
  '熊本':'くまもと','大分':'おおいた','宮崎':'みやざき','鹿児島':'かごしま','沖縄':'おきなわ',
  'つくば':'つくば','とちぎ':'とちぎ','いわき':'いわき','なにわ':'なにわ',
  '苫小牧':'とまこまい','知床':'しれとこ','十勝':'とかち','弘前':'ひろさき','白河':'しらかわ','日光':'にっこう',
  '袖ヶ浦':'そでがうら','市原':'いちはら','江戸川':'えどがわ','上越':'じょうえつ','安曇野':'あづみの','南信州':'みなみしんしゅう',
  '伊勢志摩':'いせしま','彦根':'ひこね','飛鳥':'あすか','出雲':'いずも','高松':'たかまつ','奄美':'あまみ',
};

const ALL_REGIONS: string[] = PLATE_REGIONS.flatMap((g) => g.regions);

/**
 * 地名 → 漢字の<b>中国語読み（拼音）</b>。中文の操作員が「hengbang」「hb」で横浜を引けるように
 * （Q-10 追加・2026-09-26）。音節は空白区切り・声調なし。
 *
 * <p>出どころ: 後端の pinyin4j（{@code pom.xml} の依存）で機械的に起こし、多音字だけ
 * 中国で通っている読みへ直した（都=du・那=na・葉=ye・柏=bai・重=chong）。
 * ひらがなの地名（つくば・とちぎ・いわき・なにわ）には漢字が無いので載せない —— ローマ字で引ける。</p>
 */
export const REGION_PINYIN: Record<string, string> = {
  '札幌':'zha huang','函館':'han guan','旭川':'xu chuan','室蘭':'shi lan','釧路':'chuan lu','帯広':'dai guang',
  '北見':'bei jian','青森':'qing sen','八戸':'ba hu','岩手':'yan shou','盛岡':'sheng gang','平泉':'ping quan',
  '宮城':'gong cheng','仙台':'xian tai','秋田':'qiu tian','山形':'shan xing','庄内':'zhuang nei','福島':'fu dao',
  '会津':'hui jin','郡山':'jun shan','水戸':'shui hu','土浦':'tu pu','宇都宮':'yu du gong','那須':'na xu','群馬':'qun ma',
  '前橋':'qian qiao','高崎':'gao qi','大宮':'da gong','所沢':'suo ze','熊谷':'xiong gu','春日部':'chun ri bu',
  '川越':'chuan yue','川口':'chuan kou','越谷':'yue gu','千葉':'qian ye','成田':'cheng tian','習志野':'xi zhi ye',
  '市川':'shi chuan','船橋':'chuan qiao','柏':'bai','野田':'ye tian','松戸':'song hu','品川':'pin chuan','練馬':'lian ma',
  '足立':'zu li','八王子':'ba wang zi','多摩':'duo mo','杉並':'shan bing','世田谷':'shi tian gu','板橋':'ban qiao',
  '江東':'jiang dong','葛飾':'ge shi','横浜':'heng bang','川崎':'chuan qi','相模':'xiang mo','湘南':'xiang nan',
  '山梨':'shan li','富士山':'fu shi shan','新潟':'xin xi','長岡':'chang gang','長野':'chang ye','松本':'song ben',
  '諏訪':'zou fang','富山':'fu shan','石川':'shi chuan','金沢':'jin ze','福井':'fu jing','岐阜':'qi fu','飛騨':'fei tuo',
  '静岡':'jing gang','浜松':'bang song','沼津':'zhao jin','伊豆':'yi dou','名古屋':'ming gu wu','豊橋':'feng qiao',
  '三河':'san he','岡崎':'gang qi','豊田':'feng tian','一宮':'yi gong','春日井':'chun ri jing',
  '尾張小牧':'wei zhang xiao mu','三重':'san chong','鈴鹿':'ling lu','四日市':'si ri shi','滋賀':'zi he','京都':'jing du',
  '大阪':'da ban','和泉':'he quan','堺':'jie','神戸':'shen hu','姫路':'ji lu','奈良':'nai liang','和歌山':'he ge shan',
  '鳥取':'niao qu','島根':'dao gen','岡山':'gang shan','倉敷':'cang fu','広島':'guang dao','福山':'fu shan',
  '山口':'shan kou','下関':'xia guan','徳島':'de dao','香川':'xiang chuan','愛媛':'ai yuan','高知':'gao zhi',
  '福岡':'fu gang','北九州':'bei jiu zhou','久留米':'jiu liu mi','筑豊':'zhu feng','佐賀':'zuo he','長崎':'chang qi',
  '佐世保':'zuo shi bao','熊本':'xiong ben','大分':'da fen','宮崎':'gong qi','鹿児島':'lu er dao','沖縄':'chong sheng',
  '苫小牧':'shan xiao mu','知床':'zhi chuang','十勝':'shi sheng','弘前':'hong qian','白河':'bai he','日光':'ri guang',
  '袖ヶ浦':'xiu pu','市原':'shi yuan','江戸川':'jiang hu chuan','上越':'shang yue','安曇野':'an tan ye','南信州':'nan xin zhou',
  '伊勢志摩':'yi shi zhi mo','彦根':'yan gen','飛鳥':'fei niao','出雲':'chu yun','高松':'gao song','奄美':'yan mei',
};

/** 全拼（連結）と首字母。あいまい音（zh/z・ing/in 等）は顧客検索と同じ折り畳み（{@code foldPinyin}） */
const REGION_PINYIN_KEYS: Record<string, { full: string; initials: string }> = Object.fromEntries(
  Object.entries(REGION_PINYIN).map(([region, py]) => {
    const syllables = py.split(' ');
    return [region, { full: foldPinyin(syllables.join('')), initials: syllables.map((s) => s[0]).join('') }];
  })
);

/** 拼音の全拼・首字母の前方一致（「heng」「hengb」「hb」） */
function matchesPinyin(region: string, lower: string): boolean {
  const keys = REGION_PINYIN_KEYS[region];
  if (!keys) return false;
  return keys.full.startsWith(foldPinyin(lower)) || keys.initials.startsWith(lower);
}

/** ローマ字を読みにした部分だけ（末尾の打ちかけの子音は捨てる: "yok" → "よ"） */
function romajiPrefix(q: string): string {
  // 訓令式の綴り（syo・tyo・zyo）もヘボン式へ寄せてから読みにする
  const hepburn = q.replace(/sy/g, 'sh').replace(/ty/g, 'ch').replace(/[zj]y/g, 'j');
  const converted = romajiToHiragana(hepburn);
  return converted.replace(/[a-z]+$/i, '');
}

/**
 * 地名を探す。漢字（部分一致）・ひらがな・カタカナ・ローマ字（読みの前方一致）・
 * 拼音（全拼・首字母の前方一致。中文の操作員向け）。
 * 空なら全部を表の順で返す。
 */
export function searchRegions(query: string): string[] {
  const q = query.trim();
  if (!q) return ALL_REGIONS.slice();
  // 袖ヶ浦の「ヶ」は大きい「ケ」で打たれることが多い（市の正式名は袖ケ浦市）。漢字の部分一致だけ両方を同じ字に寄せる
  const qKanji = foldSmallKe(q);
  const lower = q.toLowerCase();
  const isAscii = /^[a-z]+$/i.test(q);
  const hira = isAscii ? romajiPrefix(lower) : toHiraganaKana(q);
  return ALL_REGIONS.filter((region) => {
    if (!isAscii && foldSmallKe(region).includes(qKanji)) return true;
    const reading = REGION_READINGS[region];
    if (!reading) return false;
    if (isAscii && matchesPinyin(region, lower)) return true;
    if (hira && reading.startsWith(hira)) return true;
    if (!isAscii && hiraganaToKatakana(reading).startsWith(q)) return true;
    return false;
  });
}

/** 地名の「ヶ」「ヵ」「ケ」を同じ字として比べるための畳み込み（漢字の部分一致専用） */
function foldSmallKe(s: string): string {
  return s.replace(/[ヶヵケ]/g, 'ケ');
}

/** カタカナ 1 字をひらがなへ（それ以外はそのまま）。車牌のかな欄にカタカナで打っても通す */
export function toHiraganaKana(input: string): string {
  return input.replace(/[\u30A1-\u30F6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

/**
 * かな → ローマ字の綴り（ヘボン式＋よくある別綴り）。<b>車牌に使えないかなはここに書いても
 * 下で落とす</b>（集合の正本は `VALID_PLATE_KANA`）。
 */
const KANA_ROMAJI: Record<string, string[]> = {
  'あ': ['a'], 'い': ['i'], 'う': ['u'], 'え': ['e'], 'お': ['o'],
  'か': ['ka'], 'き': ['ki'], 'く': ['ku'], 'け': ['ke'], 'こ': ['ko'],
  'さ': ['sa'], 'し': ['shi', 'si'], 'す': ['su'], 'せ': ['se'], 'そ': ['so'],
  'た': ['ta'], 'ち': ['chi', 'ti'], 'つ': ['tsu', 'tu'], 'て': ['te'], 'と': ['to'],
  'な': ['na'], 'に': ['ni'], 'ぬ': ['nu'], 'ね': ['ne'], 'の': ['no'],
  'は': ['ha'], 'ひ': ['hi'], 'ふ': ['fu', 'hu'], 'へ': ['he'], 'ほ': ['ho'],
  'ま': ['ma'], 'み': ['mi'], 'む': ['mu'], 'め': ['me'], 'も': ['mo'],
  'や': ['ya'], 'ゆ': ['yu'], 'よ': ['yo'],
  'ら': ['ra'], 'り': ['ri'], 'る': ['ru'], 'れ': ['re'], 'ろ': ['ro'],
  'わ': ['wa'], 'を': ['wo'], 'ん': ['n', 'nn'],
};

const PLATE_KANA_ROMAJI: Array<[string, string[]]> = Object.entries(KANA_ROMAJI)
  .filter(([kana]) => VALID_PLATE_KANA.includes(kana));

export interface KanaRomajiMatch {
  /** 打った綴りで始まる車牌のかな（格子でハイライトする字）。空なら何も当たっていない */
  candidates: string[];
  /** 1 字に決まったらその字（例: "re" → れ）。まだ決まらなければ null */
  determined: string | null;
}

/**
 * ローマ字を打つたびに呼ぶ。「r」→ ら行だけを残し、「re」→ れ に決まる（大王 2026-09-26）。
 * 候補が 1 字に絞れた時点で決まる（"ts" → つ、"f" → ふ）。
 */
export function matchKanaRomaji(input: string): KanaRomajiMatch {
  const q = input.trim().toLowerCase();
  if (!q || !/^[a-z]+$/.test(q)) return { candidates: [], determined: null };
  const candidates = PLATE_KANA_ROMAJI
    .filter(([, spellings]) => spellings.some((s) => s.startsWith(q)))
    .map(([kana]) => kana);
  return { candidates, determined: candidates.length === 1 ? candidates[0] : null };
}

/* ══════════════════ 「よく使う」の並び（BOARD #45） ══════════════════ */

/** 分類番号の「よく使う」の数（既定。小さな選択欄はこの数のまま） */
export const SUGGESTED_CLASS_LIMIT = 12;
/** 地域の「よく使う」の数（既定。裁定 44-1 の 16 件） */
export const SUGGESTED_REGION_LIMIT = 16;

export interface PlateSuggestionLimits { classes: number; regions: number }

/**
 * 開単の車牌詳細（三区画の弾窗）だけは枠を増やす: 分類 6×3＝18・地域 4×5＝20
 * （大王 2026-10-11「分类番号的预留数不够」）。後端 {@code PlateSuggestionService} の CLASS_LIMIT／REGION_LIMIT と同じ ——
 * これより大きくしても後端が返さない。
 */
export const PLATE_ENTRY_SUGGESTION_LIMITS: PlateSuggestionLimits = { classes: 18, regions: 20 };

const DEFAULT_SUGGESTION_LIMITS: PlateSuggestionLimits = { classes: SUGGESTED_CLASS_LIMIT, regions: SUGGESTED_REGION_LIMIT };

/**
 * 真のデータがまだ無いとき（通信が落ちた・答えが来る前）の穴埋め。18 件。
 * 2026-10-11 に本番の伝票（作廃・テストを除く）で数えた上位 18 —— 以前の 12 件（写し込みの 8 つ＋主档の上位 4 つ）は
 * 580・432・583 等の今よく使う値を持っていなかった。
 */
export const FALLBACK_PLATE_CLASSES: readonly string[] = [
  '400', '480', '430', '100', '581', '502', '130', '302', '300',
  '431', '483', '580', '432', '583', '401', '403', '433', '330',
];

const ALL_REGION_SET = new Set(ALL_REGIONS);

/** 後端の答え（その客 → 店全体の「最近よく使う」順）を先に、足りなければ穴埋めで満たす。使えない値は捨てる */
function fill(fetched: readonly string[] | null | undefined, fallback: readonly string[],
  limit: number, ok: (v: string) => boolean): string[] {
  const out: string[] = [];
  for (const v of [...(fetched ?? []), ...fallback]) {
    const t = (v ?? '').trim();
    if (!t || out.includes(t) || !ok(t)) continue;
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

export interface PlateSuggestionLists { classes: string[]; regions: string[] }

/** 画面に出す「よく使う」。通信が落ちても穴埋めだけで出る（空の欄を作らない）。出す数は画面ごと（既定 12／16） */
export function rankPlateSuggestions(
  fetched: { classes?: readonly string[] | null; regions?: readonly string[] | null } | null | undefined,
  limits: PlateSuggestionLimits = DEFAULT_SUGGESTION_LIMITS,
): PlateSuggestionLists {
  return {
    classes: fill(fetched?.classes, FALLBACK_PLATE_CLASSES, limits.classes,
      (v) => validatePlateClass(v) == null),
    regions: fill(fetched?.regions, FREQUENT_REGIONS, limits.regions, (v) => ALL_REGION_SET.has(v)),
  };
}
