/**
 * 「この PC がこの仮一時記録から正式開単を開いたことがある」の覚え（設計 §6-B）。
 *
 * <p>🔴 <b>この覚えは「二重に開くのを一度止める」ためだけ</b>。ブラウザの localStorage にしか無いので、別の PC・
 * データ消去・別のブラウザでは消える —— だから「伝票 № で転記済みにする」は<b>覚えの有無にかかわらず</b>
 * 未転記の全行に出す（この覚えを前提にしない）。localStorage が使えなくても何も壊れない（覚えが無いだけ）。</p>
 */
const KEY = 'tempSlip.openedFrom.v1';

function read(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, string> : {};
  } catch {
    return {};
  }
}

function write(v: Record<string, string>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    // 書けなくても業務は止めない（覚えが無いだけ）
  }
}

/** 開いた時刻（"2026-10-05T14:40:00" の形）を覚える */
export function rememberTempOpened(id: number, at: string): void {
  const v = read();
  v[String(id)] = at;
  write(v);
}

export function getTempOpenedAt(id: number): string | null {
  const at = read()[String(id)];
  return typeof at === 'string' && at ? at : null;
}

/** 転記済み・作廃になった記録の覚えは要らない（一覧に出た転記済み・作廃の id をまとめて消す） */
export function forgetTempOpened(ids: ReadonlyArray<number>): void {
  if (ids.length === 0) return;
  const v = read();
  let changed = false;
  for (const id of ids) {
    if (String(id) in v) { delete v[String(id)]; changed = true; }
  }
  if (changed) write(v);
}

/** いまの時刻を記録用の形で（ローカル時刻・秒まで） */
export function nowLocalIso(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
