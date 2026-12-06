/** 外場 v2 上の帯（裁定 278・D 定稿 J3TefZ9opoLLkNSu9gMsxq）。車卡の枠の数と、溢れた時に何を見せるか */
export const FIELD_CAR_SLOTS = 3;

/**
 * 車卡を何枚見せ、何を「ほか N 台」に畳むか。
 * 3 台までは全部。4 台以上は 2 枚＋「ほか」1 枠。選んでいる車は必ず見える枠に置く（2 枚目と差し替え）。
 */
export function stripSlots(keys: readonly string[], selected: string | null): { shown: string[]; hidden: string[] } {
  if (keys.length <= FIELD_CAR_SLOTS) return { shown: [...keys], hidden: [] };
  const keep = FIELD_CAR_SLOTS - 1;
  const idx = selected === null ? -1 : keys.indexOf(selected);
  const shown = idx >= keep ? [...keys.slice(0, keep - 1), keys[idx]] : keys.slice(0, keep);
  const hidden = keys.filter((k) => !shown.includes(k));
  return { shown, hidden };
}
