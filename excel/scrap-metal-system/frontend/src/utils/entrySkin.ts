/**
 * 開単頁左側の見た目（皮肤）を 5 つから選ぶ（大王 2026-11-19 問答卡・D 稿 6MzmZJM4JkRZdM8RV3d43w の 1/6/7/9 番）:
 * ① 元のまま（既定＝今の画面と 1px も変わらない）② 票頭（取引条と車・客の札を 1 枚に）③ 複写伝票（線を区分の色で印刷した紙）
 * ④ 表計算（灰色の格子・今の行の番号を青）⑤ 枠なし（表だけが白い札）。
 * <b>色・線・字の大きさだけ</b>を CSS（styles/entry-skins.css）で替える —— DOM・testid・class・計算・釦の働きは替えない。
 * 4 つの新しい見た目は「旧表の去噪」（空いた行は番号と細い線だけ・⌄ kg /kg --- は次に入れる行だけ）も一緒に持つ。元のままは持たない。
 * 人ごと（アカウントの `/ui-prefs/orderPage.skin`・どの PC でも同じ）。読めない・壊れた値は黙って元のまま（開単は止めない）。
 *
 * 判断はここだけ（並行窓口の作法 6: JSX に書かない）。
 */
export const ENTRY_SKINS = ['classic', 'v1', 'v6', 'v7', 'v9'] as const;
export type EntrySkin = (typeof ENTRY_SKINS)[number];

export const DEFAULT_ENTRY_SKIN: EntrySkin = 'classic';

const KNOWN = new Set<string>(ENTRY_SKINS);

/** 後端から来た値（壊れている・古い・null・知らない名前を含む）を必ずどれかへ */
export function sanitizeEntrySkin(raw: unknown): EntrySkin {
  if (raw && typeof raw === 'object') {
    const skin = (raw as { skin?: unknown }).skin;
    if (typeof skin === 'string' && KNOWN.has(skin)) return skin as EntrySkin;
  }
  return DEFAULT_ENTRY_SKIN;
}

/** 快捷键で順に替える（元のまま → 票頭 → 複写伝票 → 表計算 → 枠なし → 元のまま） */
export function nextEntrySkin(skin: EntrySkin): EntrySkin {
  const i = ENTRY_SKINS.indexOf(skin);
  return ENTRY_SKINS[(i + 1) % ENTRY_SKINS.length];
}

/**
 * 開単の根（`.entry-form`）に付ける `data-entry-skin` の値。元のままは<b>属性を付けない</b> ——
 * 付けなければ entry-skins.css のどの規則も当たらないので、既定の画面が 1px も変わらないことを構造で保証する。
 */
export function entrySkinAttr(skin: EntrySkin): string | undefined {
  return skin === 'classic' ? undefined : skin;
}
