import type {
  CompanySearchItem,
  LegalFormType,
  LegalPosition,
} from '../api/nta';
import { PREFECTURES } from './prefecture';

const PREFECTURE_NAMES = PREFECTURES.map((p) => p.name);

/**
 * 登録番号しらべ（大王 2026-10-16 草稿 v7 承認）の画面側の判断。描画から外して、ここだけをテストで固める。
 *
 * <p>大王 10-16: 客は株／有・前株／後株をよく言い違えるが、会社の県・市・区は分かっている。だから会社を決めるのは
 * <b>会社名の本体（種類を外した名前）＋場所</b>の 2 つだけ。種類は認めて外すだけで、<b>既定では</b>絞り込みに使わない（10-17 から操作者が種類の釦を押したときだけ絞る）。</p>
 * <p>国税庁へは開いた直後の 1 回と「しらべる」/ Enter だけ（規約・操作者 10 回/分）。場所の釦・登録済みだけ・
 * 頁送りは<b>全部手元</b>。種類の表は後端 {@code LegalForm} が正本で、応答に載ってくる（ここに二重に持たない）。</p>
 */

/** 国税庁の登録状況を 3 つに丸めた札。unknown = まだ照会していない／引けなかった（未登録と決めつけない） */
export type RegState = 'yes' | 'no' | 'unknown';

export interface ParsedName {
  type: string | null;
  position: LegalPosition | null;
  core: string;
}

const nfkc = (s: string) => s.normalize('NFKC');

function tokensOf(types: readonly LegalFormType[]): Array<{ text: string; key: string }> {
  const out: Array<{ text: string; key: string }> = [];
  for (const t of types) {
    out.push({ text: nfkc(t.full), key: t.key });
    for (const a of t.abbrevs) out.push({ text: nfkc(a), key: t.key });
  }
  return out.sort((a, b) => b.text.length - a.text.length);
}

/** 名前から種類・前後・核を読む（後端 LegalForm.parse と同じ規則） */
export function parseLegalName(types: readonly LegalFormType[], name: string): ParsedName {
  const s = nfkc(name ?? '').trim().replace(/\s+/g, '');
  const tokens = tokensOf(types);
  for (const t of tokens) {
    if (s.startsWith(t.text) && s.length > t.text.length) return { type: t.key, position: 'PRE', core: s.slice(t.text.length) };
  }
  for (const t of tokens) {
    if (s.endsWith(t.text) && s.length > t.text.length) return { type: t.key, position: 'POST', core: s.slice(0, s.length - t.text.length) };
  }
  return { type: null, position: null, core: s };
}

/** 核どうしを比べる形（後端 LegalForm.compareKey と同じ）: NFKC・大文字・ひらがな→カタカナ・空白と記号を捨てる */
export function compareKey(core: string | null | undefined): string {
  if (!core) return '';
  const s = nfkc(core).toUpperCase();
  let out = '';
  for (const ch of s) {
    const code = ch.charCodeAt(0);
    const c = code >= 0x3041 && code <= 0x3096 ? String.fromCharCode(code + 0x60) : ch;
    if (/\s/.test(c) || '・･.,、。()「」『』"\'&/-‐_'.includes(c)) continue;
    out += c;
  }
  return out;
}

export function displayName(it: CompanySearchItem): string {
  return it.name ?? it.oldName ?? it.registration?.name ?? '';
}

export function itemNumber(it: CompanySearchItem): string {
  return it.registrationNumber || (it.corporateNumber ? `T${it.corporateNumber}` : '');
}

export function itemAddress(it: CompanySearchItem): string {
  const parts = `${it.prefectureName ?? ''}${it.cityName ?? ''}${it.streetNumber ?? ''}`.trim();
  return parts || (it.registration?.address ?? '');
}

// ---- v7（大王 2026-10-16 承認）: 会社名の本体＋場所（県・市・区）で決める ----

/** 1 頁の行数（v7 で固定。表示件数の切り替えは廃止） */
export const PAGE_SIZE = 12;
/** 場所の釦を出すのは結果がこの件数をこえたときだけ（5 件以内は一覧だけで見える） */
export const PLACE_STRIP_MIN = 5;
/** 1 段に並べる場所の釦の数。残りは「ほか N か所」へ */
export const PLACE_CHIPS_MAX = 8;

/** 県・市・区。区の無い市・東京の特別区・町村は ward が空 */
export interface Place { pref: string; city: string; ward: string }
export type PlacePath = readonly string[];
const LEVEL_KEYS = ['pref', 'city', 'ward'] as const;

/**
 * 国税庁の cityName を市と区に分ける。政令市の「名古屋市南区」「北九州市小倉北区」だけが割れる。
 * 東京の特別区「大田区」・郡部「愛知郡東郷町」・「四日市市」はそのまま市（末尾が区でなければ割らない）
 */
export function splitCity(cityName: string | null | undefined): { city: string; ward: string } {
  const c = (cityName ?? '').trim();
  const m = /^(.+?市)([^市]{1,5}区)$/.exec(c);
  return m ? { city: m[1], ward: m[2] } : { city: c, ward: '' };
}

export function itemPlace(it: CompanySearchItem): Place {
  return { pref: it.prefectureName ?? '', ...splitCity(it.cityName) };
}

/**
 * お客さまの住所（県名から始まるもの）。県より後ろは<b>分解しない</b> —— 「四日市市」「市川市」のように
 * 「市」で切ると間違うので、結果の側の市・区がこの残りの頭に来るかで比べる
 */
export interface HomePlace { pref: string; rest: string }

export function homePlaceOf(address: string | null | undefined): HomePlace | null {
  if (!address) return null;
  const s = address.replace(/^[\s\u3000]*〒?\s*\d{3}-?\d{4}/, '').replace(/[\s\u3000]/g, '');
  const pref = PREFECTURE_NAMES.find((p) => s.startsWith(p));
  return pref ? { pref, rest: s.slice(pref.length) } : null;
}

/** 住所の近さ: 3 = 同じ市（区まで同じ／区の無い市）・2 = 同じ市で区が違う・1 = 同じ県・0 = ほか／住所なし */
export function nearness(p: Place, home: HomePlace | null): number {
  if (!home || !p.pref || p.pref !== home.pref) return 0;
  if (!p.city || !home.rest.startsWith(p.city)) return 1;
  if (!p.ward) return 3;
  return home.rest.startsWith(p.city + p.ward) ? 3 : 2;
}

/** その段の値がお客さまの住所と同じか（緑の釦） */
export function isHomeAt(level: number, path: PlacePath, value: string, home: HomePlace | null): boolean {
  if (!home) return false;
  if (level === 0) return value === home.pref;
  if (path[0] !== home.pref) return false;
  if (level === 1) return home.rest.startsWith(value);
  return home.rest.startsWith((path[1] ?? '') + value);
}

/** 名前の当たり方: 0 = 会社名の本体が同じ（種類・前後は問わない）／番号・1 = 旧名称・2 = 名前に含む */
export function nameRank(it: CompanySearchItem): 0 | 1 | 2 {
  if (it.match === 'OLD_NAME') return 1;
  if (it.match === 'PARTIAL') return 2;
  return 0;
}

/** 客の言った種類は<b>最後の同点</b>でだけ使う（種類・前後とも同じ 0／種類だけ同じ 1／ほか 2）。何も落とさない */
function typeTie(it: CompanySearchItem, query: ParsedName): number {
  if (!query.type || it.type !== query.type) return 2;
  return it.position === query.position ? 0 : 1;
}

/**
 * v7 の並び（全自動・並べ替えの選択は無い）: 閉鎖は最後 → 名前の当たり方 → 住所の近さ → 登録済み → 客の言った種類。
 * 同点は国税庁の順のまま（安定）
 */
export function rankItems(items: readonly CompanySearchItem[], query: ParsedName, home: HomePlace | null,
  regOf: (it: CompanySearchItem) => RegState): CompanySearchItem[] {
  const keyed = items.map((it, i) => ({
    it, i, closed: Number(it.closed), name: nameRank(it), near: nearness(itemPlace(it), home),
    reg: Number(regOf(it) === 'yes'), tie: typeTie(it, query),
  }));
  keyed.sort((a, b) => a.closed - b.closed || a.name - b.name || b.near - a.near || b.reg - a.reg || a.tie - b.tie || a.i - b.i);
  return keyed.map((k) => k.it);
}

/**
 * 「登録済みだけ」。閉鎖・未登録は外す。<b>まだ照会していない行は落とさない</b>（照会は表示中の頁だけなので、
 * 落とすと 2 頁目以降の正解が永久に消える。頁に出た時点で照会され、未登録ならそこで外れる）
 */
export function passesRegOnly(it: CompanySearchItem, regOnly: boolean, regOf: (it: CompanySearchItem) => RegState): boolean {
  return !regOnly || (!it.closed && regOf(it) !== 'no');
}

/**
 * 種類の釦（大王 2026-10-17「前株・後株・前有・後有・前合・後合で、同じ名前の会社をすぐ絞りたい」）。
 * 10-16 の「種類は絞り込みに使わない」は<b>既定</b>のまま —— 押すまで何も落とさない。押したときだけ、その種類の行に絞る
 * （複数押せる＝客が「株」とだけ言って前か後か分からないとき 前株・後株 の両方を押す）。
 * 鍵は「位置:種類」。種類が読めない名前は ''（種類なし）。
 */
export function kindKey(it: Pick<CompanySearchItem, 'type' | 'position'>): string {
  return it.type && it.position ? `${it.position}:${it.type}` : '';
}

/** 釦に出す 1 字（株・有・合 …）。合同会社は大王の言い方どおり「合」。略号の無い種類は正式名のまま */
const KIND_CHAR: Record<string, string> = { KK: '株', YK: '有', GD: '合', GS: '資', GM: '名' };
export function kindChar(type: string, forms: readonly LegalFormType[]): string {
  if (KIND_CHAR[type]) return KIND_CHAR[type];
  const f = forms.find((x) => x.key === type);
  const ab = f?.abbrevs.find((a) => /^\(.{1,2}\)$/.test(a));
  return ab ? ab.slice(1, -1) : f?.full ?? type;
}

export interface KindOption { key: string; type: string | null; position: LegalPosition | null; count: number; said: boolean }

/**
 * 種類の釦。結果に在る種類だけ・件数つき。客の言った種類（said）が先頭、あとは件数の多い順、種類なしは最後。
 * 母数は呼び出し側が決める（場所で絞った後の行を渡せば、件数が場所と噛み合う）。
 * `selected`（押してある種類）は結果に無くても 0 件で残す —— 外す釦を消さない
 */
export function kindOptions(
  items: readonly CompanySearchItem[],
  query: Pick<ParsedName, 'type' | 'position'>,
  selected: readonly string[] = [],
): KindOption[] {
  const counts = new Map<string, KindOption>();
  for (const it of items) {
    const key = kindKey(it);
    const o = counts.get(key);
    if (o) { o.count++; continue; }
    counts.set(key, { key, type: key ? it.type ?? null : null, position: key ? it.position ?? null : null, count: 1,
      said: key !== '' && it.type === query.type && it.position === query.position });
  }
  /* 🔴 押してある種類は 0 件でも釦を残す（Codex #887 P2）。地域で絞ると押した種類が結果から消えることがあり、
     釦まで消すと<b>外せないまま</b>絞り続け、他を外した途端に一覧が空になる */
  for (const key of selected) {
    if (counts.has(key)) continue;
    const [position, type] = key ? key.split(':') : [null, null];
    counts.set(key, { key, type: (type as KindOption['type']) ?? null, position: (position as KindOption['position']) ?? null, count: 0,
      said: key !== '' && type === query.type && position === query.position });
  }
  return [...counts.values()].sort((a, b) =>
    Number(b.said) - Number(a.said) || Number(a.key === '') - Number(b.key === '') || b.count - a.count);
}

/** 押した種類に入るか。何も押していなければ全部通す */
export function passesKinds(it: CompanySearchItem, kinds: readonly string[]): boolean {
  return kinds.length === 0 || kinds.includes(kindKey(it));
}

export function inPath(p: Place, path: PlacePath): boolean {
  return path.every((v, i) => p[LEVEL_KEYS[i]] === v);
}

export interface PlaceOption { value: string; count: number; home: boolean }

/** 次の段（path.length 段目）の釦。結果に在る所だけ・件数つき・お客さまの住所が先頭、あとは件数の多い順 */
export function placeOptions(places: readonly Place[], path: PlacePath, home: HomePlace | null): PlaceOption[] {
  const level = path.length;
  if (level >= LEVEL_KEYS.length) return [];
  const counts = new Map<string, number>();
  for (const p of places) {
    if (!inPath(p, path)) continue;
    const v = p[LEVEL_KEYS[level]];
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count, home: isHomeAt(level, path, value, home) }))
    .sort((a, b) => Number(b.home) - Number(a.home) || b.count - a.count);
}

/** 次の段が 1 つしか無ければ自動で選ぶ（押す回数を減らすだけ。2 つ以上なら止まる） */
export function autoAdvance(places: readonly Place[], path: PlacePath): string[] {
  const out = [...path];
  while (out.length < LEVEL_KEYS.length) {
    const opts = placeOptions(places, out, null);
    if (opts.length !== 1) break;
    out.push(opts[0].value);
  }
  return out;
}

export function pageOf<T>(list: readonly T[], page: number, size: number): { rows: T[]; page: number; pages: number; from: number } {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const p = Math.min(Math.max(1, page), pages);
  const from = (p - 1) * size;
  return { rows: list.slice(from, from + size), page: p, pages, from };
}

/** 頁番号の並び（7 頁を超えたら 先頭 2・今の前後・末尾 2 と「…」） */
export function pageButtons(page: number, pages: number): Array<number | 'gap'> {
  const out: Array<number | 'gap'> = [];
  for (let i = 1; i <= pages; i++) {
    if (pages > 7 && i > 2 && i < pages - 1 && Math.abs(i - page) > 1) {
      if (out[out.length - 1] !== 'gap') out.push('gap');
      continue;
    }
    out.push(i);
  }
  return out;
}
