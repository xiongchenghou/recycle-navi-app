import type { FieldPlateValue, FieldTab } from './fieldModel';

/**
 * 外場の切単タブで同じ車号の 2 台を見分ける（大王 10-24 問答卡「甲」＝D 草稿 2ereLXAPqtfZ45L5bacCG3 屏 C・規則は 1.1 の spec）。
 * 外場には客名が無いので、いつも「車牌詳細 → それも同じなら ①②」。
 */

type Numbered = Pick<FieldTab, 'key' | 'workId' | 'vehicleNo' | 'plate' | 'createdOrder'>;

const groupKey = (t: Numbered): string =>
  [t.vehicleNo, t.plate.region, t.plate.plateClass, t.plate.kana].map((s) => s.trim()).join('\u0000');

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 車号も車牌詳細（地名・分類番号・かな）も同じタブが 2 枚以上あるときだけ、作成順に 1, 2, … を振る（key → 番号）。
 * 先に作った方が 1。作成順が分からない（まだ作業 ID が無い）タブは後ろ・同じなら作業 ID（無ければ key）の辞書順。
 * この端末のタブだけで数える。組から抜ければ次の描画で振り直る。
 */
export function sameVehicleNumbers(tabs: readonly Numbered[]): Map<string, number> {
  const groups = new Map<string, Numbered[]>();
  for (const t of tabs) {
    const k = groupKey(t);
    const g = groups.get(k);
    if (g) g.push(t);
    else groups.set(k, [t]);
  }
  const out = new Map<string, number>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const sorted = [...g].sort((a, b) => {
      const ao = a.createdOrder ?? null;
      const bo = b.createdOrder ?? null;
      if (ao !== bo) {
        if (ao === null) return 1;
        if (bo === null) return -1;
        const c = cmp(ao, bo);
        if (c !== 0) return c;
      }
      return cmp(a.workId ?? a.key, b.workId ?? b.key);
    });
    sorted.forEach((t, i) => out.set(t.key, i + 1));
  }
  return out;
}

/** ①〜⑳。21 以上は (21) */
export function circledNumber(n: number): string {
  return n >= 1 && n <= 20 ? String.fromCodePoint(0x2460 + n - 1) : `(${n})`;
}

/**
 * タブに出す車牌詳細の候補（長い順）。入らなければ次の候補へ: 全文 → 地名を省く → かなも省く（D 草稿 屏 C）。
 * 空の欄は飛ばし、同じ文字列は 1 回だけ。詳細が何も無ければ空配列。
 */
export function plateDetailCandidates(plate: FieldPlateValue): string[] {
  const region = plate.region.trim();
  const cls = plate.plateClass.trim();
  const kana = plate.kana.trim();
  const join = (...xs: string[]) => xs.filter((x) => x !== '').join(' ');
  const out: string[] = [];
  for (const s of [join(region, cls, kana), join(cls, kana), join(cls)]) {
    if (s !== '' && !out.includes(s)) out.push(s);
  }
  return out;
}
