/** 自動印刷の二重防止の控え（slipAutoPrint が使う・値は書いた時刻） */
export const AUTO_PRINT_ATTEMPT_PREFIX = 'counter_auto_print_attempt_v1:';

/** 代理印刷の控え（{@link saveAgentPrintJob}）の鍵。slipAgentPrintRecovery と同じ */
export const AGENT_PRINT_JOB_PREFIX = 'slip_agent_print_job_v1:';
/** これより古い控えは消す。自動印刷の二重防止・出紙確認の回復に要るのは数分〜当日だけ */
export const PRINT_STORAGE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
/** 種類ごとに残す上限（1 日 50〜90 枚・3 日分でも足りる） */
export const PRINT_STORAGE_MAX_ENTRIES = 1000;
const INTERVAL_MS = 60 * 60 * 1000;
let lastPrunedAt = -Infinity;

/** 控えを書いた時刻。旧い形（'1' や savedAt の無い job）は 0＝最も古い扱い */
function writtenAt(prefix: string, raw: string | null): number {
  if (raw === null) return 0;
  if (prefix === AUTO_PRINT_ATTEMPT_PREFIX) {
    const n = Number(raw);
    return Number.isFinite(n) && n > 1 ? n : 0;
  }
  try {
    const savedAt = (JSON.parse(raw) as { savedAt?: unknown }).savedAt;
    return typeof savedAt === 'number' && Number.isFinite(savedAt) ? savedAt : 0;
  } catch { return 0; }
}

/**
 * 🔴 印刷の控えを<b>古い順に消す</b>（Claude 審査 #433 新規 1）。
 * 以前は手動印刷のたびに鍵が 1〜2 本増え、誰も消さなかった —— 数か月で origin の容量を使い切ると、
 * 自動印刷が毎回警告で止まり、同じ origin の他の書き込み（ログインの控えを含む）まで失敗し得る。
 *
 * <p>消すのは: 書いてから {@link PRINT_STORAGE_MAX_AGE_MS} を過ぎた控え、および種類ごとに
 * {@link PRINT_STORAGE_MAX_ENTRIES} を超えた古いほう。1 時間に 1 回だけ走る（force で即時）。
 * 保存領域が使えなくても投げない。</p>
 *
 * @return 消した本数
 */
export function pruneSlipPrintStorage(now: number = Date.now(), force = false): number {
  if (!force && now - lastPrunedAt < INTERVAL_MS) return 0;
  lastPrunedAt = now;
  let removed = 0;
  try {
    const storage = window.localStorage;
    for (const prefix of [AUTO_PRINT_ATTEMPT_PREFIX, AGENT_PRINT_JOB_PREFIX]) {
      const entries: { key: string; at: number }[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key && key.startsWith(prefix)) entries.push({ key, at: writtenAt(prefix, storage.getItem(key)) });
      }
      entries.sort((a, b) => b.at - a.at);   // 新しい順
      entries.forEach((e, index) => {
        if (index >= PRINT_STORAGE_MAX_ENTRIES || now - e.at > PRINT_STORAGE_MAX_AGE_MS) {
          storage.removeItem(e.key);
          removed++;
        }
      });
    }
  } catch { /* 保存領域が使えない窓でも印刷は止めない */ }
  return removed;
}

/** テスト分離だけに使う */
export function resetSlipPrintStoragePruneForTest(): void { lastPrunedAt = -Infinity; }
