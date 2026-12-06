import type { CounterReceptionMode, CounterStep } from '../api/counter';
import type { ClaimedCounterSession } from '../api/counterAgent';
import { sanitizeQuickCounterDisplayJson } from './counterTablet';

/** 受付の永続列だけを読む。表示JSONや会社名から経路を推測しない。 */
export function counterReceptionMode(session: { receptionMode?: unknown } | null | undefined): CounterReceptionMode {
  return session?.receptionMode === 'CORPORATE_QUICK' ? 'CORPORATE_QUICK' : 'STANDARD';
}

export function isCorporateQuick(session: { receptionMode?: unknown } | null | undefined): boolean {
  return counterReceptionMode(session) === 'CORPORATE_QUICK';
}

/** 快速署名は本人資料の段を持たない。未知の旧stepも証件頁へ戻さない。 */
export function counterEntryStep(session: ClaimedCounterSession): CounterStep {
  if (isCorporateQuick(session)) return session.step === 'DETAILS' || session.step === 'DONE' ? session.step : 'SIGNATURE';
  return session.step ?? 'PROFILE';
}

/** 同じ受付のmodeは不変。古い応答/別IDからの資料を持ち込まない。 */
export function canHydrateCounterPerson(current: ClaimedCounterSession, fresh: ClaimedCounterSession | null | undefined): boolean {
  return fresh?.id === current.id && !isCorporateQuick(current) && !isCorporateQuick(fresh);
}

/** 快速署名の明細確認は本人確認や個人申告を作らない。 */
export function quickDetailsConfirmation(displayJson?: string | null): string {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(displayJson ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
  } catch { /* 不明のrevisionは作らない。サーバが再確認を求める。 */ }
  return JSON.stringify({ detailsConfirmed: true, details: {
    rev: typeof raw.detailsRev === 'string' ? raw.detailsRev : undefined,
    total: typeof raw.detailsTotalYen === 'number' && Number.isFinite(raw.detailsTotalYen) ? raw.detailsTotalYen : undefined,
  } });
}

/** 旧レスポンスは通常受付。快速は表示JSONも復元前に白名単へ落とす。 */
export function prepareCounterSession(session: ClaimedCounterSession): ClaimedCounterSession {
  if (!isCorporateQuick(session)) return { ...session, receptionMode: 'STANDARD' };
  return { id: session.id, step: counterEntryStep(session), receptionMode: 'CORPORATE_QUICK',
    consentVersion: session.consentVersion, expiresAt: session.expiresAt,
    displayJson: sanitizeQuickCounterDisplayJson(session.displayJson) };
}
