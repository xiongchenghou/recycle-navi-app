/**
 * 外場の画面に出すデータの言い換え（表示だけ）。旧外場（field-frontend/src/fieldDataI18n.mjs）から移した —— 旧外場は退役する。
 * 大王 2026-10-12「整个换成当前语言」＋ 10-18 D 草稿 v5：非日本語の画面では地名・かなに読み（ローマ字）を添える。
 * 🔴 サーバへ送る値はいつも日本語の原文（地名・かな）と productId。ここは見せ方だけ。
 */
import type { FieldLang } from './fieldCopy';

// 1 字の値（柏・堺）は行末に置く —— 行の途中だと全角表記の守衛が引用符の対を読み違える（fullWidthConvention.test.ts）
const REGIONS: Record<string, [string, string]> = {
  札幌: ['Sapporo', '札幌'], 函館: ['Hakodate', '函馆'], 旭川: ['Asahikawa', '旭川'], 室蘭: ['Muroran', '室兰'], 釧路: ['Kushiro', '钏路'], 帯広: ['Obihiro', '带广'], 北見: ['Kitami', '北见'],
  青森: ['Aomori', '青森'], 八戸: ['Hachinohe', '八户'], 岩手: ['Iwate', '岩手'], 盛岡: ['Morioka', '盛冈'], 平泉: ['Hiraizumi', '平泉'], 宮城: ['Miyagi', '宫城'], 仙台: ['Sendai', '仙台'],
  秋田: ['Akita', '秋田'], 山形: ['Yamagata', '山形'], 庄内: ['Shonai', '庄内'], 福島: ['Fukushima', '福岛'], 会津: ['Aizu', '会津'], いわき: ['Iwaki', '磐城'], 郡山: ['Koriyama', '郡山'],
  水戸: ['Mito', '水户'], つくば: ['Tsukuba', '筑波'], 土浦: ['Tsuchiura', '土浦'], 宇都宮: ['Utsunomiya', '宇都宫'], 那須: ['Nasu', '那须'], とちぎ: ['Tochigi', '栃木'], 群馬: ['Gunma', '群马'],
  前橋: ['Maebashi', '前桥'], 高崎: ['Takasaki', '高崎'], 大宮: ['Omiya', '大宫'], 所沢: ['Tokorozawa', '所泽'], 熊谷: ['Kumagaya', '熊谷'], 春日部: ['Kasukabe', '春日部'], 川越: ['Kawagoe', '川越'],
  川口: ['Kawaguchi', '川口'], 越谷: ['Koshigaya', '越谷'],
  千葉: ['Chiba', '千叶'], 成田: ['Narita', '成田'], 習志野: ['Narashino', '习志野'], 市川: ['Ichikawa', '市川'], 船橋: ['Funabashi', '船桥'], 野田: ['Noda', '野田'], 松戸: ['Matsudo', '松户'], 柏: ['Kashiwa', '柏'],
  品川: ['Shinagawa', '品川'], 練馬: ['Nerima', '练马'], 足立: ['Adachi', '足立'], 八王子: ['Hachioji', '八王子'], 多摩: ['Tama', '多摩'], 杉並: ['Suginami', '杉并'], 世田谷: ['Setagaya', '世田谷'],
  板橋: ['Itabashi', '板桥'], 江東: ['Koto', '江东'], 葛飾: ['Katsushika', '葛饰'],
  横浜: ['Yokohama', '横滨'], 川崎: ['Kawasaki', '川崎'], 相模: ['Sagami', '相模'], 湘南: ['Shonan', '湘南'],
  山梨: ['Yamanashi', '山梨'], 富士山: ['Fujisan', '富士山'], 新潟: ['Niigata', '新潟'], 長岡: ['Nagaoka', '长冈'], 長野: ['Nagano', '长野'], 松本: ['Matsumoto', '松本'], 諏訪: ['Suwa', '诹访'],
  富山: ['Toyama', '富山'], 石川: ['Ishikawa', '石川'], 金沢: ['Kanazawa', '金泽'], 福井: ['Fukui', '福井'],
  岐阜: ['Gifu', '岐阜'], 飛騨: ['Hida', '飞驒'], 静岡: ['Shizuoka', '静冈'], 浜松: ['Hamamatsu', '滨松'], 沼津: ['Numazu', '沼津'], 伊豆: ['Izu', '伊豆'], 名古屋: ['Nagoya', '名古屋'],
  豊橋: ['Toyohashi', '丰桥'], 三河: ['Mikawa', '三河'], 岡崎: ['Okazaki', '冈崎'], 豊田: ['Toyota', '丰田'], 一宮: ['Ichinomiya', '一宫'], 春日井: ['Kasugai', '春日井'], 尾張小牧: ['Owari-Komaki', '尾张小牧'],
  三重: ['Mie', '三重'], 鈴鹿: ['Suzuka', '铃鹿'], 四日市: ['Yokkaichi', '四日市'], 滋賀: ['Shiga', '滋贺'], 京都: ['Kyoto', '京都'], 大阪: ['Osaka', '大阪'], なにわ: ['Naniwa', '浪速'],
  和泉: ['Izumi', '和泉'], 神戸: ['Kobe', '神户'], 姫路: ['Himeji', '姬路'], 奈良: ['Nara', '奈良'], 和歌山: ['Wakayama', '和歌山'], 堺: ['Sakai', '堺'],
  鳥取: ['Tottori', '鸟取'], 島根: ['Shimane', '岛根'], 岡山: ['Okayama', '冈山'], 倉敷: ['Kurashiki', '仓敷'], 広島: ['Hiroshima', '广岛'], 福山: ['Fukuyama', '福山'], 山口: ['Yamaguchi', '山口'], 下関: ['Shimonoseki', '下关'],
  徳島: ['Tokushima', '德岛'], 香川: ['Kagawa', '香川'], 愛媛: ['Ehime', '爱媛'], 高知: ['Kochi', '高知'],
  福岡: ['Fukuoka', '福冈'], 北九州: ['Kitakyushu', '北九州'], 久留米: ['Kurume', '久留米'], 筑豊: ['Chikuho', '筑丰'], 佐賀: ['Saga', '佐贺'], 長崎: ['Nagasaki', '长崎'], 佐世保: ['Sasebo', '佐世保'],
  熊本: ['Kumamoto', '熊本'], 大分: ['Oita', '大分'], 宮崎: ['Miyazaki', '宫崎'], 鹿児島: ['Kagoshima', '鹿儿岛'], 沖縄: ['Okinawa', '冲绳'],
  // 2026-10-14: the PC list grew to the MLIT's 139 names (大王「袖ケ浦が選べない」)
  苫小牧: ['Tomakomai', '苫小牧'], 知床: ['Shiretoko', '知床'], 十勝: ['Tokachi', '十胜'], 弘前: ['Hirosaki', '弘前'], 白河: ['Shirakawa', '白河'], 日光: ['Nikko', '日光'],
  袖ヶ浦: ['Sodegaura', '袖浦'], 市原: ['Ichihara', '市原'], 江戸川: ['Edogawa', '江户川'], 上越: ['Joetsu', '上越'], 安曇野: ['Azumino', '安昙野'], 南信州: ['Minami-Shinshu', '南信州'],
  伊勢志摩: ['Ise-Shima', '伊势志摩'], 彦根: ['Hikone', '彦根'], 飛鳥: ['Asuka', '飞鸟'], 出雲: ['Izumo', '出云'], 高松: ['Takamatsu', '高松'], 奄美: ['Amami', '奄美'],
};

const KANA = 'あa いi うu えe おo かka きki くku けke こko さsa しshi すsu せse そso たta ちchi つtsu てte とto なna にni ぬnu ねne のno はha ひhi ふfu へhe ほho まma みmi むmu めme もmo やya ゆyu よyo らra りri るru れre ろro わwa をwo んn';
export const KANA_ROMAJI: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(KANA.split(' ').map((pair) => [pair[0], pair.slice(1)])),
);

/** 地名の読み（英・越はローマ字、中文は簡体字）。表に無い名前・日本語の画面はそのまま */
export function regionLabel(lang: FieldLang, value: string | null | undefined): string {
  if (!value) return '';
  if (lang === 'ja') return value;
  const r = REGIONS[value];
  if (!r) return value;
  return lang === 'zh' ? r[1] : r[0];
}

/** かなの読み（日本語の画面では出さない） */
export function kanaReading(lang: FieldLang, value: string | null | undefined): string | null {
  if (!value || lang === 'ja') return null;
  return KANA_ROMAJI[value] ?? null;
}

export type FieldNamedProduct = { name: string; nameEn?: string | null; nameVi?: string | null; nameZh?: string | null };

/** 品名をその言語で（訳が無ければ日本語名）。内場はいつも日本語 */
export function productLabel(lang: FieldLang, p: FieldNamedProduct | null | undefined): string {
  if (!p) return '';
  const v = lang === 'en' ? p.nameEn : lang === 'vi' ? p.nameVi : lang === 'zh' ? p.nameZh : null;
  return typeof v === 'string' && v.trim() ? v.trim() : p.name;
}

// 品目の分類（内場の主档の分類名）。大王 2026-10-21「不同语言的时候，商品也是不同语言的」—— 品名と同じく分類もその言語で。[英, 越, 中]
const CATEGORIES: Record<string, [string, string, string]> = {
  鉄類: ['Iron', 'Sắt', '铁类'], 銅類: ['Copper', 'Đồng', '铜类'], アルミ: ['Aluminium', 'Nhôm', '铝类'], 線類: ['Wire & cable', 'Dây điện', '电线类'],
  真鍮類: ['Brass', 'Đồng thau', '黄铜类'], 砲金類: ['Gunmetal', 'Đồng thanh', '炮铜类'], ステンレス: ['Stainless steel', 'Inox', '不锈钢'],
  モーター: ['Motors', 'Mô tơ', '马达'], バッテリー: ['Batteries', 'Bình ắc quy', '电瓶'], パイプ管類: ['Pipes', 'Ống', '管材类'],
  雑品類: ['Mixed scrap', 'Phế liệu hỗn hợp', '杂品类'], タイヤ: ['Tyres', 'Lốp xe', '轮胎'],
  // 本番の主档の分類名（大王 11-01・外場は PC の分類をそのまま出す）
  '真鍮・砲金': ['Brass & gunmetal', 'Đồng thau & đồng thanh', '黄铜・炮铜'], 雑貨類: ['Sundries', 'Hàng tạp', '杂货类'],
  未分類: ['Uncategorized', 'Chưa phân loại', '未分类'], '★お気に入り': ['★ Favourites', '★ Yêu thích', '★ 收藏'],
};

/** 分類をその言語で（表に無い分類・日本語の画面は原文）。送る値はいつも原文 */
export function categoryLabel(lang: FieldLang, value: string): string {
  if (lang === 'ja') return value;
  const c = CATEGORIES[value];
  if (!c) return value;
  return lang === 'en' ? c[0] : lang === 'vi' ? c[1] : c[2];
}
