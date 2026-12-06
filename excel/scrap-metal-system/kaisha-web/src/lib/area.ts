import { MUNICIPALITIES, type Municipality } from '../data/municipalities.generated';

/**
 * 地域（都道府県・市区町村）を<b>特別に選びやすく</b>するための純関数（大王の要求 2026-09-16）。
 *
 * <ul>
 *   <li>「平塚」と打てば「神奈川県 平塚市」が出る。ひらがな・カタカナでも当たる（ふりがなで照合）</li>
 *   <li>政令指定都市は市でも区でも選べる（市 → その区 の順）</li>
 *   <li>都道府県は地方ごとに並べる（47 個の長い下拉にしない）</li>
 * </ul>
 *
 * code は国税庁 Web-API の address にそのまま渡す形（2 桁 = 都道府県 / 5 桁 = 市区町村）。
 */

/** 都道府県コード（JIS X 0401、01〜47） */
export const PREFECTURES: readonly { code: string; name: string }[] = [
  { code: '01', name: '北海道' }, { code: '02', name: '青森県' }, { code: '03', name: '岩手県' },
  { code: '04', name: '宮城県' }, { code: '05', name: '秋田県' }, { code: '06', name: '山形県' },
  { code: '07', name: '福島県' }, { code: '08', name: '茨城県' }, { code: '09', name: '栃木県' },
  { code: '10', name: '群馬県' }, { code: '11', name: '埼玉県' }, { code: '12', name: '千葉県' },
  { code: '13', name: '東京都' }, { code: '14', name: '神奈川県' }, { code: '15', name: '新潟県' },
  { code: '16', name: '富山県' }, { code: '17', name: '石川県' }, { code: '18', name: '福井県' },
  { code: '19', name: '山梨県' }, { code: '20', name: '長野県' }, { code: '21', name: '岐阜県' },
  { code: '22', name: '静岡県' }, { code: '23', name: '愛知県' }, { code: '24', name: '三重県' },
  { code: '25', name: '滋賀県' }, { code: '26', name: '京都府' }, { code: '27', name: '大阪府' },
  { code: '28', name: '兵庫県' }, { code: '29', name: '奈良県' }, { code: '30', name: '和歌山県' },
  { code: '31', name: '鳥取県' }, { code: '32', name: '島根県' }, { code: '33', name: '岡山県' },
  { code: '34', name: '広島県' }, { code: '35', name: '山口県' }, { code: '36', name: '徳島県' },
  { code: '37', name: '香川県' }, { code: '38', name: '愛媛県' }, { code: '39', name: '高知県' },
  { code: '40', name: '福岡県' }, { code: '41', name: '佐賀県' }, { code: '42', name: '長崎県' },
  { code: '43', name: '熊本県' }, { code: '44', name: '大分県' }, { code: '45', name: '宮崎県' },
  { code: '46', name: '鹿児島県' }, { code: '47', name: '沖縄県' },
] as const;

/** 地方ごとの並べ方（画面の都道府県一覧）。key は i18n の見出しキーに使う */
export const PREFECTURE_GROUPS: readonly { key: string; codes: readonly string[] }[] = [
  { key: 'hokkaidoTohoku', codes: ['01', '02', '03', '04', '05', '06', '07'] },
  { key: 'kanto', codes: ['08', '09', '10', '11', '12', '13', '14'] },
  { key: 'chubu', codes: ['15', '16', '17', '18', '19', '20', '21', '22', '23'] },
  { key: 'kinki', codes: ['24', '25', '26', '27', '28', '29', '30'] },
  { key: 'chugoku', codes: ['31', '32', '33', '34', '35'] },
  { key: 'shikoku', codes: ['36', '37', '38', '39'] },
  { key: 'kyushuOkinawa', codes: ['40', '41', '42', '43', '44', '45', '46', '47'] },
] as const;

const PREF_NAME = new Map(PREFECTURES.map((p) => [p.code, p.name]));

export interface AreaHit {
  kind: 'prefecture' | 'municipality';
  /** 2 桁 or 5 桁 */
  code: string;
  name: string;
  prefCode: string;
  prefName: string;
  kana?: string;
  wardOf?: string;
}

export function prefectureName(code: string): string {
  return PREF_NAME.get(code) ?? code;
}

export function municipalitiesOf(prefCode: string): readonly Municipality[] {
  return MUNICIPALITIES[prefCode] ?? [];
}

/** 政令指定都市の区。市でなければ空 */
export function wardsOf(cityCode: string): readonly Municipality[] {
  return municipalitiesOf(cityCode.slice(0, 2)).filter((m) => m.wardOf === cityCode);
}

/**
 * 政令指定都市の「市」そのもののコード（区を持つ 5 桁）か。
 *
 * 🔴 <b>国税庁の法人番号システムは所在地を「区」のコードで持つ</b>ので、市のコードでは 1 件も当たらない。
 * しかも 400 ではなく <b>200 で「0 件」</b>が返るため、画面には「該当なし」と出て誰も故障だと気づけない。
 * 2026-09-16 に本番で実測（`lane=LOOKUP operator=device:1` のログつき）:
 *   `prefecture=14`（神奈川県）→ 5 件 ／ <b>`prefecture=14100`（横浜市）→ 0 件</b> ／ `prefecture=14103`（横浜市西区）→ 4 件。
 */
export function isDesignatedCity(code: string): boolean {
  return code.length === 5 && wardsOf(code).length > 0;
}

/**
 * 選んだ地域を「国税庁へ渡す address」と「手元で絞る市名」に分ける。
 *
 * <p>政令指定都市は<b>県コードで聞いて、結果を市名で絞る</b>（{@link isDesignatedCity} の理由）。
 * 県全体は 50 件で切れることがあるので、絞った結果が 0 件になったら画面がそう言う ——
 * 黙って「該当なし」にしない。</p>
 */
export function apiArea(code: string): { prefecture: string; cityPrefix: string | null } {
  if (!isDesignatedCity(code)) return { prefecture: code, cityPrefix: null };
  const name = municipalitiesOf(code.slice(0, 2)).find((m) => m.code === code)?.name ?? '';
  // 名前が引けない（データが壊れている）ときは県全体で見せる —— 多く見せるのは気づけるが、少なく見せるのは気づけない
  return name ? { prefecture: code.slice(0, 2), cityPrefix: name } : { prefecture: code.slice(0, 2), cityPrefix: null };
}

/** 2 桁 → 都道府県名、5 桁 → 「都道府県 市区町村」、空 → 空、知らない code → そのまま */
export function areaLabel(code: string): string {
  if (!code) return '';
  if (code.length === 2) return prefectureName(code);
  const m = municipalitiesOf(code.slice(0, 2)).find((x) => x.code === code);
  if (!m) return code;
  return `${prefectureName(code.slice(0, 2))} ${m.name}`;
}

/** ひらがな → カタカナ（ふりがな照合用） */
function toKatakana(s: string): string {
  return s.replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
}

const MAX_HITS = 30;

/**
 * 都道府県名・市区町村名（漢字）・ふりがな（かな）の部分一致。
 * 前方一致を部分一致より上に、都道府県より市区町村を先に見る（「川崎」→ 川崎市 が 神奈川県 より先）。
 * 同じ順位の中は資料の並び（市 → その区）を保つ。
 */
export function searchAreas(query: string): AreaHit[] {
  const q = query.trim();
  if (q === '') return [];
  const qKana = toKatakana(q);

  const scored: { hit: AreaHit; rank: number; weight: number; order: number }[] = [];
  let order = 0;
  for (const p of PREFECTURES) {
    const prefRank = rankOf(p.name, '', q, qKana);
    if (prefRank !== null) {
      scored.push({
        hit: { kind: 'prefecture', code: p.code, name: p.name, prefCode: p.code, prefName: p.name },
        rank: prefRank,
        weight: 0,
        order: order++,
      });
    }
    for (const m of municipalitiesOf(p.code)) {
      const rank = rankOf(m.name, m.kana, q, qKana);
      if (rank !== null) {
        scored.push({
          hit: { kind: 'municipality', code: m.code, name: m.name, kana: m.kana, prefCode: p.code, prefName: p.name, wardOf: m.wardOf },
          rank,
          weight: kindWeight(m.name, m.wardOf),
          order: order++,
        });
      }
    }
  }
  // 完全一致 > 前方一致 > 部分一致。同じ順位なら 都道府県 > 市 > 区 > 町・村（「川崎」で 川崎市 が 川崎町 より先、
  // 「横浜」で 横浜市 が 青森県横浜町 より先）。最後は資料の並び（市 → その区）
  scored.sort((a, b) => a.rank - b.rank || a.weight - b.weight || a.order - b.order);
  return scored.slice(0, MAX_HITS).map((s) => s.hit);
}

/** 0 = 完全一致、1 = 前方一致、2 = 部分一致、null = 当たらない */
function rankOf(name: string, kana: string, q: string, qKana: string): number | null {
  if (name === q || (kana && kana === qKana)) return 0;
  if (name.startsWith(q) || (kana && kana.startsWith(qKana))) return 1;
  if (name.includes(q) || (kana && kana.includes(qKana))) return 2;
  return null;
}

/** 同じ順位の中の優先: 市 1 / 区 2 / 町・村 3（都道府県は 0） */
function kindWeight(name: string, wardOf?: string): number {
  if (wardOf) return 2;
  if (name.endsWith('市')) return 1;
  if (name.endsWith('区')) return 2;   // 東京 23 区
  return 3;
}
