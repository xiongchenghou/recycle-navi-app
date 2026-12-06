/**
 * 品名検索の辞書（英語・越南語・複合語の読み）。
 *
 * <p>`productSearch.ts` の `KANJI_DICT` と同じ作り: 品名に<b>語の断片</b>が含まれていれば、
 * その英語・越南語が索引に入る。商品マスタに新しい品名が増えても、断片がここにあれば自動で引ける。</p>
 *
 * <p>⚠️ 英語・越南語は Claude が入力した（大王「你来录，我不懂英文和越南语」）。
 * 越南籍の操作員の確認が済むまで<b>仮</b>。PR に全品名の対照表を付けてある
 * （docs/PRODUCT-SEARCH-EN-VI-TABLE.md）。直すのはこの表 1 か所。</p>
 */

export interface TermEntry {
  /** 品名に含まれていれば当たる断片（漢字・カタカナ。かな変換後の品名にも当てる） */
  jp: readonly string[];
  en: readonly string[];
  vi: readonly string[];
}

export const PRODUCT_TERMS: readonly TermEntry[] = [
  // 金属
  { jp: ['鉄'], en: ['iron'], vi: ['sắt'] },
  { jp: ['鋼'], en: ['steel'], vi: ['thép'] },
  { jp: ['銅'], en: ['copper'], vi: ['đồng'] },
  { jp: ['ピカ'], en: ['bright'], vi: ['sáng bóng'] },
  { jp: ['赤釜'], en: ['copper boiler'], vi: ['nồi đồng đỏ'] },
  { jp: ['真鍮'], en: ['brass'], vi: ['đồng thau'] },
  { jp: ['砲金'], en: ['gunmetal'], vi: ['đồng thanh'] },
  { jp: ['鉛'], en: ['lead'], vi: ['chì'] },
  { jp: ['アルミ'], en: ['aluminum', 'aluminium'], vi: ['nhôm'] },
  { jp: ['ステンレス'], en: ['stainless steel'], vi: ['inox'] },
  { jp: ['合金'], en: ['alloy'], vi: ['hợp kim'] },
  // 形・状態
  { jp: ['くず', 'クズ', '屑'], en: ['scrap'], vi: ['phế liệu'] },
  { jp: ['線'], en: ['wire', 'cable'], vi: ['dây'] },
  { jp: ['雑線'], en: ['mixed wire'], vi: ['dây tạp'] },
  { jp: ['家電線'], en: ['appliance wire'], vi: ['dây điện gia dụng'] },
  { jp: ['雑品'], en: ['mixed scrap', 'miscellaneous'], vi: ['tạp phẩm'] },
  { jp: ['工業'], en: ['industrial'], vi: ['công nghiệp'] },
  { jp: ['長尺'], en: ['long length'], vi: ['loại dài'] },
  { jp: ['切材'], en: ['cut pieces'], vi: ['phôi cắt'] },
  { jp: ['解体'], en: ['dismantled'], vi: ['tháo dỡ'] },
  { jp: ['メッキ'], en: ['plated'], vi: ['mạ'] },
  { jp: ['コイル'], en: ['coil'], vi: ['cuộn'] },
  { jp: ['缶'], en: ['can'], vi: ['lon'] },
  { jp: ['サッシ'], en: ['window sash'], vi: ['khung cửa nhôm'] },
  { jp: ['インチ'], en: ['inch'], vi: ['inch'] },
  // 機器
  { jp: ['給湯器'], en: ['water heater'], vi: ['máy nước nóng'] },
  { jp: ['エアコン'], en: ['air conditioner'], vi: ['máy lạnh', 'điều hòa'] },
  { jp: ['ジエーター', 'ラジエーター'], en: ['radiator'], vi: ['két nước'] },
  { jp: ['モーター'], en: ['motor'], vi: ['mô tơ', 'động cơ'] },
  { jp: ['バッテリー'], en: ['battery'], vi: ['ắc quy'] },
  { jp: ['基板'], en: ['circuit board'], vi: ['bo mạch'] },
  { jp: ['ブレーカー'], en: ['breaker'], vi: ['cầu dao'] },
  { jp: ['ガスメーター'], en: ['gas meter'], vi: ['đồng hồ gas'] },
  { jp: ['電動工具'], en: ['power tool'], vi: ['dụng cụ điện'] },
  { jp: ['プラスチック'], en: ['plastic'], vi: ['nhựa'] },
  { jp: ['パイプ'], en: ['pipe'], vi: ['ống'] },
  { jp: ['タンク'], en: ['tank'], vi: ['bồn', 'thùng chứa'] },
  { jp: ['タイヤ'], en: ['tire', 'tyre'], vi: ['lốp xe'] },
  { jp: ['ホイール'], en: ['wheel'], vi: ['mâm xe'] },
];

/**
 * 複合語の読み（漢字 1 字ずつの読みを順に当てる）。
 * 連濁・促音便で字単位の辞書読みと食い違う語だけ。例: 雑品＝ざっぴん（辞書は ざつ＋ひん）。
 * 首字母検索（`jzp`）と全文ローマ字（`jouzappin`）がこの読みを使う。
 */
export const COMPOUND_READINGS: Readonly<Record<string, readonly string[]>> = {
  '雑品': ['ざっ', 'ぴん'],
};
