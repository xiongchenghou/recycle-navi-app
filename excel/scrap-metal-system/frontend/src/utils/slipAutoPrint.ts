import type { CounterSession } from '../api/counter';
import { counterSignatureStranded } from './counterStrip';
import { confirmedDetailsRevision } from './printCue';
import { AUTO_PRINT_ATTEMPT_PREFIX, pruneSlipPrintStorage } from './slipPrintStorageCleanup';
import { AGENT_PRINT_AVAILABLE } from './agentPrintSwitch';

/**
 * 🔴 2026-10-13 に代理打印を開け直したとき名前を替えた（旧 `counter_auto_print`・A 審査 P3-1）。
 * 10-10 以前に ON にした PC（大王の自宅 Mac など）の控えが残っていると、開けた瞬間にその PC の紙が
 * 事務所の EPSON へ飛ぶ。新しい名前にして全 PC を OFF から始め、受付端末の頁で ON にした PC だけ代理で刷る。
 * 旧名の控えは読まない（消しもしない —— 読まない限り無害）。
 */
export const AUTO_PRINT_ENABLED_KEY = 'counter_auto_print_v2';
export const LEGACY_AUTO_PRINT_ENABLED_KEY = 'counter_auto_print';
export const AUTO_PRINT_CHANGED_EVENT = 'counter-auto-print-changed';
export { AUTO_PRINT_ATTEMPT_PREFIX };

/** 自動出紙はこの PC で人が明示的に選んだときだけ。保存不可なら安全な OFF。代理打印を止めている間（10-10）は常に OFF。 */
export function readAutoPrintEnabled(): boolean {
  if (!AGENT_PRINT_AVAILABLE) return false;
  try { return window.localStorage.getItem(AUTO_PRINT_ENABLED_KEY) === 'on'; }
  catch { return false; }
}
export function saveAutoPrintEnabled(enabled: boolean): boolean {
  try {
    if (enabled) window.localStorage.setItem(AUTO_PRINT_ENABLED_KEY, 'on');
    else window.localStorage.removeItem(AUTO_PRINT_ENABLED_KEY);
    window.dispatchEvent(new Event(AUTO_PRINT_CHANGED_EVENT));
    return true;
  } catch { return false; }
}

export interface AutoPrintCandidate {
  tabId: string;
  /** 表示用の控え（裏のタブでも刷る・11-08）。判定には使わない */
  activeTabId: string;
  isActive: boolean;
  enabled: boolean;
  savedSlipId?: number | null;
  revision: string;
  /** 同じ束を別タブで開いても同じ確認版の自動出紙を重複させない。 */
  groupSlipIds?: number[];
  session: CounterSession | null;
  busy: boolean;
  /** 印刷済みの紙を設定切替・再読込で再び出さない。 */
  alreadyPrinted: boolean;
}

/** 旧受付の応答・別タブ・送った後に編集した明細は自動出紙の資格にならない。 */
export function printAttemptIdentity(slipIds: readonly number[], revision: string): string {
  return JSON.stringify([[...new Set(slipIds)].sort((a, b) => a - b), revision]);
}

export function autoPrintIdentity(input: AutoPrintCandidate): string | null {
  const { session } = input;
  // 開いているタブかどうかは問わない（大王 11-08 卡答「走代理的电脑后台也打」）。ON＝代理の PC だけが自動で刷るので、
  // 裏のタブで刷っても印刷の窓は出ない。代理が使えないときの Chrome への切替は SlipForm が裏では行わない
  if (!input.enabled || input.busy
    || input.alreadyPrinted || !input.savedSlipId || !session
    || session.slipId !== input.savedSlipId || session.pcTabKey !== input.tabId
    || counterSignatureStranded(session, input.savedSlipId)
    // 買取の刷る時機（署名後／確認後）は全店の設定に従う（大王 2026-11-24）。
    // 販売は確認と署名が 1 手なので、客が今の版と合計を確認したら刷る（大王 2026-11-25）。合図（printCue）と同じ判断
    || confirmedDetailsRevision(session) !== input.revision) return null;
  return printAttemptIdentity(input.groupSlipIds?.length ? input.groupSlipIds : [input.savedSlipId], input.revision);
}

export type AutoPrintClaim =
  | { kind: 'claimed'; requestKey: string }
  | { kind: 'alreadyAttempted' }
  | { kind: 'ineligible' }
  | { kind: 'storageFailed' }
  | { kind: 'protectionUnavailable' };

/** 摘要待ちの間の同じ effect を重複させない。原文は永続化しない。 */
const pending = new Set<string>();
const attempted = new Set<string>();
const failed = new Set<string>();

/**
 * PC の再読込・モジュール再起動でも一度。紙を送る前に durable な予約を控える。
 * localStorage に置くのは SHA-256 の鍵と書いた時刻だけ（明細・氏名・住所・署名を置かない）。
 * 保存不可なら自動印刷を止める。人による明示的な再印刷はこの予約で止めない。
 */
export async function claimAutoPrint(identity: string, canClaim: () => boolean = () => true): Promise<AutoPrintClaim> {
  if (pending.has(identity) || failed.has(identity)) return { kind: 'alreadyAttempted' };
  pruneSlipPrintStorage();
  pending.add(identity);
  try {
    const locks = globalThis.navigator?.locks;
    if (!locks || typeof locks.request !== 'function') {
      failed.add(identity);
      return { kind: 'protectionUnavailable' };
    }
    const requestKey = await autoPrintRequestKey(identity);
    const key = AUTO_PRINT_ATTEMPT_PREFIX + requestKey;
    // localStorage の read/write は CAS ではない。別の窓の同じ版も origin の lock で直列化。
    return await locks.request(key, { mode: 'exclusive' }, () => {
      // 摘要や他窓の lock を待つ間にも、受け取り・顧客・車牌・明細の門は変わり得る。
      if (!canClaim()) return { kind: 'ineligible' } as const;
      if (attempted.has(key) || window.localStorage.getItem(key) !== null) {
        attempted.add(key);
        return { kind: 'alreadyAttempted' } as const;
      }
      // 値は書いた時刻（古い控えを消すため・pruneSlipPrintStorage）。在るかどうかだけで二重を防ぐ
      const stamp = String(Date.now());
      window.localStorage.setItem(key, stamp);
      if (window.localStorage.getItem(key) !== stamp) throw new Error('print attempt not persisted');
      attempted.add(key);
      return { kind: 'claimed', requestKey } as const;
    });
  } catch {
    // 同じ頁で毎回の輪詢ごとに警告・自動再送を繰り返さない。手動印刷で復旧できる。
    failed.add(identity);
    return { kind: 'storageFailed' };
  } finally {
    pending.delete(identity);
  }
}

/**
 * この版の自動出紙が既に予約済み（＝人が刷りに行った・自動が出した）か。画面の「自動で印刷中（不用按）」の判断だけに使う。
 * 予約は紙を二重に出さないため消さない（JW-102886・11-08）——だから一度押して刷れなかった版は自動では二度と出ない。
 * そのとき「押さなくてよい」と言い続けると店員は待ち続ける。判断できないとき（摘要が作れない）は false。
 */
export async function autoPrintAlreadyAttempted(identity: string): Promise<boolean> {
  if (failed.has(identity)) return true;
  try {
    const key = AUTO_PRINT_ATTEMPT_PREFIX + await autoPrintRequestKey(identity);
    return attempted.has(key) || window.localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

/** テスト分離だけに使う。永続予約は消さず、実際の再読込を模擬する。 */
export function resetAutoPrintAttemptsForTest(): void { pending.clear(); attempted.clear(); failed.clear(); }

/** 安全な決定的摘要が作れない環境では自動印刷を許可しない。 */
export async function autoPrintRequestKey(identity: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('secure digest unavailable');
  const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  return `auto-${Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')}`;
}
