/**
 * 地域の手癖を端末に覚える（大王裁定 2026-09-16: 「第一次は『すべて』、之後は上次選んだものを覚える」）。
 *
 * ひかえ と違い、これは<b>端末ごと</b>の手癖なので同期しない（localStorage）。
 * 読めない・壊れている値は空として扱い、画面を落とさない。
 */
const RECENT_KEY = 'kaisha.recentAreas';
const LAST_KEY = 'kaisha.lastArea';
const MAX_RECENT = 6;
/** 2 桁（都道府県）か 5 桁（市区町村）だけを信じる */
const CODE_RE = /^\d{2}(\d{3})?$/;

export function loadRecentAreas(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && CODE_RE.test(x)).slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

/** 最後に選んだ地域。空 = 「すべて」 */
export function loadLastArea(): string {
  try {
    const v = window.localStorage.getItem(LAST_KEY) ?? '';
    return CODE_RE.test(v) ? v : '';
  } catch {
    return '';
  }
}

/** 選んだら呼ぶ。空（すべて）も「最後の選択」として覚えるが、よく使う一覧には入れない */
export function rememberArea(code: string): void {
  try {
    window.localStorage.setItem(LAST_KEY, code);
    if (code && CODE_RE.test(code)) {
      const next = [code, ...loadRecentAreas().filter((c) => c !== code)].slice(0, MAX_RECENT);
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    }
  } catch {
    // 保存できない端末（プライベートブラウズ等）でも選択そのものは効く
  }
}
