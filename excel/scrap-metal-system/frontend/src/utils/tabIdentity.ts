/**
 * 订单标签で「どの車か」を見分ける材料（大王 2026-10-24）。
 *
 * <p>現場は車号（＋車牌の地名・分類・かな）だけで開単し、客名は後から入れることが多い。
 * 同じ「12」が 2 台同時に計量していると、名前が無い間は標籤が見分けられなかった。
 * 名前が無いときだけ、名前の位置に車牌の詳細（「湘南 432 せ」）を出す。名前が入れば名前に戻る。</p>
 *
 * <p>判断は JSX に書かない（TabBar・全部伝票の抽屉・手機の現在行の 3 か所が同じ物を読む）。</p>
 */
import type { SlipTabState } from '../types';

type PlateFields = Pick<SlipTabState, 'pendingPlateRegion' | 'pendingPlateClass' | 'pendingPlateKana'>;

/** 車牌の詳細を地名とそれ以外（分類・かな）に分ける。地名は狭い標籤で先に省く */
export function plateDetailParts(tab: Partial<PlateFields>): { region: string; rest: string } {
  const region = (tab.pendingPlateRegion ?? '').trim();
  const rest = [tab.pendingPlateClass, tab.pendingPlateKana]
    .map(value => (value ?? '').trim())
    .filter(Boolean)
    .join(' ');
  return { region, rest };
}

/** 「湘南 432 せ」。何も無ければ空文字 */
export function plateDetailText(tab: Partial<PlateFields>): string {
  const { region, rest } = plateDetailParts(tab);
  return [region, rest].filter(Boolean).join(' ');
}

/** 名前の位置に出す車牌の詳細。<b>客名があるときは出さない</b>（名前の表示は一字も変えない） */
export function tabNameFallback(tab: Pick<SlipTabState, 'customerName'> & Partial<PlateFields>): string {
  return tab.customerName ? '' : plateDetailText(tab);
}

/** 抽屉・手機の現在行の見出し: 「12 · 山田」／名前が無ければ「12 · 湘南 432 せ」 */
export function tabIdentityTitle(tab: Pick<SlipTabState, 'plateNo' | 'customerName'> & Partial<PlateFields>): string {
  return [tab.plateNo, tab.customerName || plateDetailText(tab)].filter(Boolean).join(' · ');
}

/**
 * 同じ物を指す標籤をまとめる鍵。客名があれば客名、無ければ車号＋車牌の詳細。
 * 車号も名前も無い（入力前）の標籤は数えない。
 */
export function tabDupKey(tab: Pick<SlipTabState, 'plateNo' | 'customerName'> & Partial<PlateFields>): string | null {
  const name = (tab.customerName ?? '').trim();
  if (name) return `name:${name}`;
  const plate = (tab.plateNo ?? '').trim();
  if (!plate) return null;
  const parts = [tab.pendingPlateRegion, tab.pendingPlateClass, tab.pendingPlateKana].map(value => (value ?? '').trim());
  return `plate:${[plate, ...parts].join('|')}`;
}

/**
 * 2 枚以上ある組だけ 1, 2, … と番号を振る。順は開いた順（createdAt 昇順、同時なら id）——
 * 標籤を並べ替えても番号が入れ替わらない。外場と取り決めた規則と同じ（番号は端末ごと）。
 */
export function buildTabDupMap(
  tabs: readonly (Pick<SlipTabState, 'id' | 'plateNo' | 'customerName' | 'createdAt'> & Partial<PlateFields>)[],
): Map<string, { index: number }> {
  const groups = new Map<string, typeof tabs[number][]>();
  for (const tab of tabs) {
    const key = tabDupKey(tab);
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(tab);
    else groups.set(key, [tab]);
  }
  const result = new Map<string, { index: number }>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    [...list]
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .forEach((tab, i) => result.set(tab.id, { index: i + 1 }));
  }
  return result;
}
