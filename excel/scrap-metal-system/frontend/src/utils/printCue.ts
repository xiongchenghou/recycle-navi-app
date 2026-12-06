import type { CounterSession } from '../api/counter';
import { counterPrintReadyRevision, customerConfirmedDetailsRevision } from './counterStrip';

/**
 * 客が明細を確認・署名した後の「印刷してください」の合図（大王 2026-10-13 方案 B・RULINGS 92 ④）。
 * 正本は `docs/claude-coordination/handoff/RULING-CONFIRM-PRINT-CUE-20261013.md`（草稿 DFk51t4yvLvvgR37MLN5jv）。
 *
 * <ul>
 *   <li>🔴 弾窓なし・焦点を奪わない・タブを勝手に切り替えない・印刷を代わりに押さない（自動印刷の PC を除く）</li>
 *   <li>確認した後に明細を直したら、合図は即座に外す（客が見ていない金額の印刷を催促しない）</li>
 *   <li>販売で先に印刷し、後から客が確認した → 鳴らさない・動かさない。緑の一行と標签の「確認済」だけ</li>
 *   <li>印刷の流れ・金額・税・印紙・署名の結び付けは変えない。ここは表示の判断だけ</li>
 * </ul>
 */
export type PrintCue =
  | { kind: 'none' }
  /** 確認済みでまだ印刷していない。`key` は「その瞬間」を一度だけ鳴らすための鍵（受付＋版） */
  | { kind: 'waiting'; key: string; auto: boolean;
      /** 署名後の档で、客がまだ明細を確認していない（文言を「署名しました」にする・大王 2026-11-24）。確認済みなら付けない */
      beforeConfirm?: true }
  /** 確認の後に明細を直した（客の確認は旧い版）→ 橙で「もう一度送る」へ */
  | { kind: 'revoked' }
  /**
   * 署名後に客が資料を直し、前の署名は無効。いま平板で署名し直している（D 草稿 ①・2026-10-15）。
   * 橙で「終わるまで印刷はお待ちください」。🔴 印刷の門は変えない（押せば従来の「署名なし」の規則のまま）
   */
  | { kind: 'resigning' }
  /** 販売: 先に印刷済みで、客は後から確認した → 操作不要 */
  | { kind: 'printedConfirmed' };

type CueSession = Pick<CounterSession, 'id' | 'mode' | 'status' | 'details' | 'detailsConfirmedAt'>
  & Partial<Pick<CounterSession, 'signatureRevision' | 'signedAt' | 'printTrigger'>>;

/** 販売で客が確認した版（同じ版・同じ合計のときだけ）。買取は `customerConfirmedDetailsRevision` */
export function saleConfirmedDetailsRevision(session: CueSession | null | undefined): string | null {
  if (session?.mode !== 'SALE' || !['IN_PROGRESS', 'COMPLETED'].includes(session.status ?? '')) return null;
  const d = session.details;
  if (!d?.rev || d.confirmedRev !== d.rev || !Number.isFinite(d.total) || d.confirmedTotal !== d.total) return null;
  return d.rev;
}

export function confirmedDetailsRevision(session: CueSession | null | undefined): string | null {
  if (!session) return null;
  return session.mode === 'SALE'
    ? saleConfirmedDetailsRevision(session)
    // 買取は刷る時機の档に従う（署名後なら確認の前でも・大王 2026-11-24）
    : counterPrintReadyRevision(session);
}

export function printCue(input: {
  slipType: string | null | undefined;
  session: CueSession | null | undefined;
  /** 画面の明細の版（直すたびに変わる） */
  currentRevision: string;
  /** 印刷済み（再印刷の状態）か */
  printed: boolean;
  /** 管理だけの受付（客の前に出していない） */
  managementOnly: boolean;
  /** この PC で自動印刷が働く（開いているタブ）。販売も買取と同じ（大王 2026-11-25） */
  autoPrint: boolean;
  /** この受付で「印刷してください」を出していたか（受付 id。その後に押して印刷した＝③ は何も出さない）。
   *  版ではなく受付で持つ —— 印刷で版の印が変わっても「先に印刷した」と取り違えない */
  waitedFor: string | null;
}): PrintCue {
  const { session } = input;
  if (!session || input.managementOnly || (input.slipType !== 'SALE' && input.slipType !== 'PURCHASE')) return { kind: 'none' };
  // mode の無い受付は買取（後端の既定・`customerConfirmedDetailsRevision` と同じ読み）
  if ((session.mode ?? 'PURCHASE') !== input.slipType) return { kind: 'none' };
  // 取り消した・期限切れの受付は何も言わない（客はもう画面の前に居ない）
  if (!['IN_PROGRESS', 'COMPLETED'].includes(session.status ?? '')) return { kind: 'none' };
  const confirmed = confirmedDetailsRevision(session);
  const key = `${session.id}:${input.currentRevision}`;
  if (input.printed) {
    if (input.slipType === 'SALE' && confirmed != null && confirmed === input.currentRevision && input.waitedFor !== session.id) {
      return { kind: 'printedConfirmed' };
    }
    return { kind: 'none' };
  }
  // 署名し直し中は、前の署名で確認した明細の版が残っていても「印刷してください」と言わない（その署名はもう無い）
  if (input.slipType === 'PURCHASE' && session.signatureRevision?.voidedAt && !session.signedAt) return { kind: 'resigning' };
  if (confirmed != null && confirmed === input.currentRevision) {
    const auto = input.autoPrint;
    if (input.slipType === 'PURCHASE' && customerConfirmedDetailsRevision(session as CounterSession) !== confirmed) {
      return { kind: 'waiting', key, auto, beforeConfirm: true };
    }
    return { kind: 'waiting', key, auto };
  }
  // 客は何かの版を確認したが、画面の明細とはもう合わない（送り直していない・送り直したが未確認・合計がずれた）
  if (session.details?.confirmedRev) return { kind: 'revoked' };
  return { kind: 'none' };
}

/**
 * 青い「印刷してください」の字の鍵。署名後の档で客がまだ確認していない時は「署名しました」と言う
 * （「確認・署名しました」と書くと、客が確認したと係員が取り違える）。底部条と提示行の両方がここを読む。
 */
export function printCueWaitingKey(auto: boolean, beforeConfirm: boolean):
  'slip.printCue.waiting' | 'slip.printCue.waitingAuto' | 'slip.printCue.waitingSigned' | 'slip.printCue.waitingSignedAuto' {
  if (beforeConfirm) return auto ? 'slip.printCue.waitingSignedAuto' : 'slip.printCue.waitingSigned';
  return auto ? 'slip.printCue.waitingAuto' : 'slip.printCue.waiting';
}

/**
 * 印刷の判断に使ってよい受付（伝票と同じ種別だけ）。販売⇔仕入を切り替えた伝票に、別の種別の受付の確認を使わない。
 * 保存後に読む details-receipt には mode が無いので、伝票の種別として読む（合図と同じ読み）。
 */
export function printSessionOfType(
  session: CounterSession | null | undefined, slipType: string | null | undefined,
): CounterSession | null {
  if (!session || (slipType !== 'SALE' && slipType !== 'PURCHASE')) return null;
  if (!session.mode) return { ...session, mode: slipType };
  return session.mode === slipType ? session : null;
}

/** 標签に出す小牌（印刷待ち＝青・確認済＝緑）。タブの数だけ SlipForm が居るので、各自がここへ書く */
export type PrintCueBadge = 'waiting' | 'printedConfirmed';

export function printCueBadge(cue: PrintCue): PrintCueBadge | null {
  if (cue.kind === 'waiting') return 'waiting';
  if (cue.kind === 'printedConfirmed') return 'printedConfirmed';
  return null;
}

/** 30 秒押されなければ、細線手をもう一度だけ押させる（鳴らさない） */
export const PRINT_CUE_REPLAY_MS = 30_000;

/**
 * F8 の行き先（印刷待ち）。署名が届いたタブ（受け取る）が先 —— その次がここ。
 * 今のタブが印刷待ちなら、跳ばずに印刷釦へ焦点を置く（Enter で印刷）。
 */
export function printWaitingF8Target(input: {
  waitingTabIds: readonly string[];
  openTabIds: readonly string[];
  currentTabId: string | null;
}): string | null {
  const open = input.waitingTabIds.filter(id => input.openTabIds.includes(id));
  if (open.length === 0) return null;
  if (input.currentTabId && open.includes(input.currentTabId)) return input.currentTabId;
  return open[0];
}
