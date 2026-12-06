import { parseAckIds, parseReleaseNotesFile, RELEASE_NOTES_ACK_KEY, type ReleaseNote } from './releaseNotes';

/**
 * 「今回の更新内容」の、外と触る部分（焼かれた id・取りに行く・端末に覚えさせる）。
 * 判断は `releaseNotes.ts` の純関数。描画テストはこの模块を差し替える。
 */

/** この版が持っている id（vite.config の releaseNotesPlugin が焼く）。判らなければ空。 */
export function runningNoteIds(): string[] {
  return typeof __RELEASE_NOTE_IDS__ !== 'undefined' && Array.isArray(__RELEASE_NOTE_IDS__) ? __RELEASE_NOTE_IDS__ : [];
}

/** 待つ上限。超えたら「読めなかった」として先へ進む（知らせそのものを待たせない）。 */
export const RELEASE_NOTES_FETCH_MS = 5000;

/**
 * いま配られている一覧を取る。取れない・形が違う＝null。
 * 🔴 ここで騒がない（`useNewerBuild` と同じ）。この機能より前の配布には無く、Vercel は index.html を返す。
 */
export async function fetchReleaseNotes(): Promise<ReleaseNote[] | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), RELEASE_NOTES_FETCH_MS);
  try {
    const res = await fetch(`/release-notes.json?t=${Date.now()}`, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) return null;
    return parseReleaseNotesFile(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 見せ終わった id。無い・読めない＝null（初めての端末と同じ扱い＝何も知らせない）。 */
export function readAckIds(): string[] | null {
  try {
    return parseAckIds(localStorage.getItem(RELEASE_NOTES_ACK_KEY));
  } catch {
    return null;
  }
}

export function writeAckIds(ids: readonly string[]): void {
  try {
    localStorage.setItem(RELEASE_NOTES_ACK_KEY, JSON.stringify(ids));
  } catch {
    // 書けない端末は「更新済み」の札が出ないだけ
  }
}
