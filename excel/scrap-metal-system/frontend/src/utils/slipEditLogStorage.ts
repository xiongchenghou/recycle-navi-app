/**
 * 入力の記録の出し入れ（localStorage）。<b>判断はここに置かない</b> — 純ロジックは
 * `slipEditLog.ts`。ここは I/O と、その失敗の扱いだけ。
 *
 * <p>⚠️ <b>黙って失敗しないことがこのファイルの仕事。</b>
 * 既存の `draftStorage.saveDraft` は `catch {}` で `QuotaExceededError` を握り潰しており、
 * 保存領域が一杯になると<b>下書きが保存されていないのに誰も気づかない</b>状態になる。
 * 記録の側で同じことをすると、<b>「記録されていると思っていたのに無かった」</b>という
 * この機能で最悪の失敗になるので、結果を必ず呼び出し側へ返す。</p>
 */

import {
  LOG_EPOCH, MAX_EDITS, MAX_AGE_MS, emptyLog, pruneEdits,
  type SlipEdit, type SlipEditLog,
} from './slipEditLog';

const STORAGE_KEY = 'slip-edit-log';

/** 直列化した文字数の上限。localStorage は UTF-16 課金なのでバイトはこの倍 */
export const MAX_SERIALIZED_CHARS = 500_000;

/** 溢れたときに 1 回で捨てる割合 */
const SHRINK_RATIO = 0.25;
const MAX_SHRINK_ATTEMPTS = 3;

export type PersistResult =
  | { ok: true; dropped: number }
  | { ok: false; dropped: number; reason: 'quota' | 'unavailable' };

/** テスト（node 環境）と SSR で落ちないための入口 */
function storage(): Storage | null {
  try {
    // ⚠️ キャッシュしない — テストが globalThis.localStorage を差し替えるため
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    // Safari のプライベートモード等でアクセス自体が投げることがある
    return null;
  }
}

function isQuotaError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  // 名前はブラウザで揺れる（QuotaExceededError / NS_ERROR_DOM_QUOTA_REACHED）
  return /quota|QUOTA/i.test(err.name) || /quota/i.test(err.message);
}

/**
 * 記録を読む。<b>例外は投げない。</b>
 * 壊れた JSON・世代違い・期限切れは「記録なし」に落とす。
 */
export function loadEditLog(now: number = Date.now()): SlipEditLog {
  const s = storage();
  if (!s) return emptyLog();
  const raw = s.getItem(STORAGE_KEY);
  if (!raw) return emptyLog();
  try {
    const parsed = JSON.parse(raw) as Partial<SlipEditLog>;
    if (parsed?.epoch !== LOG_EPOCH) return emptyLog();
    if (!Array.isArray(parsed.edits)) return emptyLog();
    const edits = pruneEdits(parsed.edits as SlipEdit[], now, { limit: MAX_EDITS, maxAgeMs: MAX_AGE_MS });
    const nextId = typeof parsed.nextId === 'number'
      ? parsed.nextId
      : edits.reduce((m, e) => Math.max(m, e.id + 1), 1);
    return { epoch: LOG_EPOCH, nextId, edits };
  } catch {
    return emptyLog();
  }
}

/**
 * 記録を書く。溢れたら<b>古い側を捨てて縮めながら</b>再試行し、
 * それでも駄目なら `ok:false` を返す — 呼び出し側が画面に出せるように。
 *
 * @returns dropped = 容量のために捨てた件数
 */
export function persistEditLog(log: SlipEditLog): PersistResult {
  const s = storage();
  if (!s) return { ok: false, dropped: 0, reason: 'unavailable' };

  let edits = log.edits;
  let dropped = 0;

  const shrink = () => {
    const cut = Math.max(1, Math.floor(edits.length * SHRINK_RATIO));
    edits = edits.slice(cut);
    dropped += cut;
  };

  // ① 自分で決めた上限まで先に縮める（他のキーを圧迫しないため）。
  //    ⚠️ ここは回数を数えない — 数えると、巨大な記録が上限に届く前に
  //    再試行の枠を使い切って「入るのに ok:false」になる。
  let body = JSON.stringify({ epoch: LOG_EPOCH, nextId: log.nextId, edits });
  while (body.length > MAX_SERIALIZED_CHARS && edits.length > 1) {
    shrink();
    body = JSON.stringify({ epoch: LOG_EPOCH, nextId: log.nextId, edits });
  }

  // ② ブラウザの配額に当たったら縮めて再試行
  for (let attempt = 0; attempt <= MAX_SHRINK_ATTEMPTS; attempt++) {
    try {
      s.setItem(STORAGE_KEY, body);
      return { ok: true, dropped };
    } catch (err) {
      if (!isQuotaError(err) || edits.length <= 1) {
        return { ok: false, dropped, reason: isQuotaError(err) ? 'quota' : 'unavailable' };
      }
      shrink();
      body = JSON.stringify({ epoch: LOG_EPOCH, nextId: log.nextId, edits });
    }
  }
  return { ok: false, dropped, reason: 'quota' };
}

/** 記録を消す（設定画面から明示的に呼ぶ用。自動では呼ばない） */
export function clearEditLog(): void {
  storage()?.removeItem(STORAGE_KEY);
}

/** 現在の直列化サイズ（文字数）。健康表示のため */
export function editLogSize(): number {
  return storage()?.getItem(STORAGE_KEY)?.length ?? 0;
}
