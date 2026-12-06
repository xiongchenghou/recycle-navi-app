import type { SlipAgentPrintJob } from '../api/slips';
import { AgentPrintError } from './slipAgentPrint';
import { AGENT_PRINT_JOB_PREFIX, pruneSlipPrintStorage } from './slipPrintStorageCleanup';

const PREFIX = AGENT_PRINT_JOB_PREFIX;
const STATUSES = ['REQUESTED', 'CLAIMED', 'ACCEPTED', 'FAILED', 'EXPIRED'];

/** 鍵は資料の摘要だけ。本文は job と伝票 ID・期限だけで、氏名・住所・署名を置かない。 */
export function readAgentPrintJob(contextKey: string): SlipAgentPrintJob | null {
  let raw: string | null;
  try { raw = window.localStorage.getItem(PREFIX + contextKey); }
  catch { return null; } // 手動操作は保存不可でも使える。現頁の控えは呼出元が持つ。
  if (raw === null) return null;
  try {
    const job = JSON.parse(raw);
    if (!job || !((typeof job.jobId === 'number' && Number.isSafeInteger(job.jobId) && job.jobId > 0)
      || (typeof job.jobId === 'string' && job.jobId.length > 0)) || !STATUSES.includes(job.status)
      || !Array.isArray(job.slipIds) || !job.slipIds.length
      || !job.slipIds.every((id: unknown) => typeof id === 'number' && Number.isInteger(id) && id > 0)
      || (job.expiresAt != null && typeof job.expiresAt !== 'string')) throw new Error('invalid job');
    return job;
  } catch { throw new AgentPrintError('unknownResult'); } // 壊れた控えを新規出紙の根拠にしない。
}

export function saveAgentPrintJob(contextKey: string, job: SlipAgentPrintJob): void {
  pruneSlipPrintStorage();
  try {
    window.localStorage.setItem(PREFIX + contextKey, JSON.stringify({
      jobId: job.jobId, status: job.status, slipIds: job.slipIds,
      ...(job.expiresAt ? { expiresAt: job.expiresAt } : {}),
      savedAt: Date.now(),
    }));
  } catch { /* 現頁の控えを維持する。自動再送は別の永続予約が禁止する。 */ }
}
