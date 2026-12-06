/**
 * 外場の備考の面板の「よく使う備考」（大王 11-01 改動清单 第二版 第 6 条・D 草稿 AMLUzjtuwgaHBu9hg1eVwr）。
 * 一覧は PC 開単の備考の▼と同じ（GET /field-agent/remarks）。押すと欄の字がその句に替わる。欄の × で空に。
 * 一覧は面板を開く前に読んでおき、開いている間は替えない（後から釦が増えて「決定」が動かない・裁定 111）。
 */
import type { FieldPort } from './fieldPort';

/** 答えを待つ上限（過ぎたら釦を出さない＝字を打つ欄だけ・従来どおり） */
export const REMARKS_TIMEOUT_MS = 4000;

/** よく使う備考を読む。口が無い・失敗・時間切れは空。投げない */
export async function readCommonRemarks(port: Pick<FieldPort, 'commonRemarks'>, timeoutMs = REMARKS_TIMEOUT_MS): Promise<readonly string[]> {
  if (!port.commonRemarks) return [];
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await port.commonRemarks({ signal: ac.signal });
    return 'ok' in res && res.ok ? res.remarks : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** 欄の字がこの句と同じか（選んだ釦を青く） */
export function remarkPicked(value: string, text: string): boolean {
  return value.trim() === text;
}

/** 欄の × を出すか（字があるときだけ） */
export function remarkClearable(value: string): boolean {
  return value !== '';
}
