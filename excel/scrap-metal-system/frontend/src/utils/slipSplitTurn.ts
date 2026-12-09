import { isReprintStatus } from './slipActionOptions';
import { isSplitChildOf, splitReturnBlock, type SplitGroup, type SplitGroupTab } from './slipSplit';

/**
 * 拆単 B2 の iPad 接力（裁定 194〔仮番〕・D 草稿 Lj99Wc）。判断は全部ここ（JSX に書かない）。
 *
 * <p>受付は 1 枚につき 1 件のまま。PC が 1 人目の受付を閉じて次のタブの受付を作り、iPad は
 * その受付に積まれた {@link SplitTurn} を見て「次の方」「自分の分を見てから署名」の頁を挟む。</p>
 */
export interface SplitTurn { no: number; of: number }

/**
 * 拆単の来店の合計（円）。まとまりの全員のタブの税込合計を足す（特典の新版は来店の合計で 1 回だけ・大王 2026-12-09 ⑩）。
 * タブが見つからない人は 0 として数えない —— 読めない分で出し過ぎない。
 */
export function splitVisitTotalYen(group: SplitGroup | null, tabs: readonly { id: string; totalAmount?: number | null }[]): number | null {
  if (!group) return null;
  let sum = 0;
  for (const m of group.members) {
    const v = tabs.find(t => t.id === m.tabId)?.totalAmount;
    if (typeof v === 'number' && Number.isFinite(v)) sum += v;
  }
  return sum;
}

/** 「次の方」で誰も押さなければ待機へ戻す（09-26 の 3 分） */
export const SPLIT_NEXT_TIMEOUT_MS = 180_000;
/** 証明書の読み取りを待って聞き直す（約 1 分で諦める・別の方のまま進む） */
export const SPLIT_SAME_RETRY_MS = 2_000;
export const SPLIT_SAME_MAX_TRIES = 30;

export function splitTurnOf(group: SplitGroup | null, tabId: string, signed: ReadonlySet<string>,
  slipType: string | null | undefined, quick = false): SplitTurn | null {
  if (!group || slipType === 'SALE' || quick) return null;
  const others = group.members.filter(m => m.tabId !== tabId && signed.has(m.tabId)).length;
  return { no: others + 1, of: group.members.length };
}

/** 署名を終えたタブ（タブの印から・再読込でも残る） */
export function splitSignedTabs(tabs: readonly { id: string; splitSignedSession?: string }[]): Set<string> {
  return new Set(tabs.filter(t => t.splitSignedSession).map(t => t.id));
}

/** 次に渡すタブ。枚の順で、署名を終えていない最初の人 */
export function nextSplitMember(group: SplitGroup | null, tabId: string, signed: ReadonlySet<string>): string | null {
  return group?.members.find(m => m.tabId !== tabId && !signed.has(m.tabId))?.tabId ?? null;
}

/** 署名を開き直した受付の印（サーバだけが書く）。key は開き直すたびに変わる（前回の「見た」を持ち越さない） */
export function splitResignOf(displayJson: string | null | undefined): { kind: 'same' | 'return'; key: string } | null {
  try {
    const raw = JSON.parse(displayJson || '{}');
    if (raw?.splitResign !== 'same' && raw?.splitResign !== 'return') return null;
    return { kind: raw.splitResign, key: `${raw.splitResign}:${String(raw?.signatureRevision?.voidedAt ?? '')}` };
  } catch { return null; }
}

/**
 * 2 人目の証明書を読んだ後の次の手。併せるのは「読み終わって同じ」と答えたときだけ ——
 * 通信の失敗（null）や読み取り中を同じ方と見なすと、別の 2 人が 1 枚になる。
 */
export function splitSameNext(read: { ready: boolean; same: boolean } | null, tries: number, maxTries: number): 'merge' | 'retry' | 'stop' {
  if (read?.ready) return read.same ? 'merge' : 'stop';
  return tries < maxTries ? 'retry' : 'stop';
}

export function counterSplitPage(input: {
  /** 開き直した受付（同じ方でした／元へ戻した）。署名の前に渡し直し→明細の順 */
  resign?: 'same' | 'return' | null;
  turn: SplitTurn | null | undefined;
  step: string | null | undefined;
  /** 「この内容でご署名へ」を押した */
  mineSeen: boolean;
  /** 「次の方 はじめる」を押した */
  nextPressed: boolean;
  /** 自動の確定が断られた（明細が変わった等）。明細の面で見直して自分で確定する */
  recheck?: boolean;
}): 'next' | 'handback' | 'mine' | null {
  const { turn, step, resign } = input;
  // 🔴 開き直すと申告が消えるので iPad は確認の頁から始まる（11-05 実測）。渡し直しは署名の前の段ならどこでも先に出す。
  // 明細・完了は署名を終えた後（押した印は再読込で消えるので、段で見る。11-05 実測）
  if (resign === 'return' && !input.nextPressed && step !== 'DETAILS' && step !== 'DONE') return step ? 'handback' : null;
  if (resign) {
    if (step === 'SIGNATURE' && !input.mineSeen) return 'mine';
    // 署名し直した人も、後の人が居れば「次の方」へ（下の普通の受付と同じ・裁定 146⑤・194②）
    return step === 'DETAILS' && turn && turn.no < turn.of && !input.recheck ? 'next' : null;
  }
  if (!turn) return null;
  // 署名を終えた人。最後の人だけ明細に残り、PC を待つ（前の人は明細を次の人へ見せない）
  if (step === 'DETAILS') return turn.no < turn.of && !input.recheck ? 'next' : null;
  if (turn.no > 1 && !input.nextPressed) return 'next';
  if (step === 'SIGNATURE' && !input.mineSeen) return 'mine';
  return null;
}

/** PC から届いた明細を預かるか（筆の下で再描画しない）。拆単の「次の方」「自分の分」はまだ書いていないので当てる */
export function counterDisplayHeld(step: string | null | undefined, splitPage: 'next' | 'handback' | 'mine' | null, inSplit = false): boolean {
  // 拆単は署名の前に見せた明細が同意の中身。変わった明細を預かると客が古い金額のまま署名する（A 審 #1320）
  return step === 'SIGNATURE' && splitPage == null && !inSplit;
}

/** 受付の表示から明細の修訂を読む（客が見た版の控え）。読めなければ undefined */
export function displayDetailsRev(displayJson?: string | null): string | undefined {
  try {
    const rev = (JSON.parse(displayJson ?? '{}') as { detailsRev?: unknown } | null)?.detailsRev;
    return typeof rev === 'string' ? rev : undefined;
  } catch { return undefined; }
}

/**
 * 確定が送れなかったとき受付に留まるか。初回は理由を問わず留まって見直しの面へ。
 * 見直しの面でも、明細が更に変わった時だけ留まる（他の理由で客を止めたままにしない）。
 */
export function splitConfirmFailureStays(alreadyRecheck: boolean, message: string): boolean {
  return !alreadyRecheck || message.includes('明細が更新されています');
}

/** 「自分の分」を見直させるか。見たときと修訂が違えば、もう一度見せて署名へ */
export function splitMineStillSeen(seen: { id: string; rev: string | undefined } | null, sessionId: string | undefined, rev: string | undefined): boolean {
  return seen != null && seen.id === sessionId && seen.rev === rev;
}

/**
 * 明細の面を「確認済み」で出すか。拆単は署名の後に自動で確定するので、その間は確定の釦を見せない。
 * 確定した後で係員が明細を直して送り直すと受付が開き直る（awaitingPc が落ちる）—— 自動の確定はもう済んでいるので、釦を返す（Codex #1320 P2）
 */
export function splitDetailsAwaitsPc(input: { awaitingPc: boolean; turn: SplitTurn | null | undefined; resign?: boolean; autoDone: boolean }): boolean {
  return input.awaitingPc || ((input.turn != null || !!input.resign) && !input.autoDone);
}

/** displayJson の値を信じない（客の画面の白名単・{@code parseCounterDisplay} から呼ぶ） */
export function parseSplitTurn(raw: unknown): SplitTurn | undefined {
  if (raw == null || typeof raw !== 'object') return undefined;
  const { no, of } = raw as { no?: unknown; of?: unknown };
  if (!Number.isInteger(no) || !Number.isInteger(of)) return undefined;
  const n = no as number, m = of as number;
  return n >= 1 && m >= 2 && n <= m ? { no: n, of: m } : undefined;
}

export function splitHandoffReady(live: {
  status?: string; signedAt?: string | null; mode?: string; receptionMode?: string;
} | null | undefined): boolean {
  return !!live && live.status === 'COMPLETED' && !!live.signedAt
    && live.mode !== 'SALE' && live.receptionMode !== 'CORPORATE_QUICK';
}

/**
 * この枚の署名が終わったか（細帯・順番・次の人の判断はこの印だけを見る）。会社クイックも署名した人に数える ——
 * 数えないと「個人が実は最後」の時に誰も来ない「次の方」を出し、署名済みの会社へ受付を作り直す（裁定 194 ⑦・A 審 #1320）。
 * クイックは署名の時点で数える（確定の前に次のタブへ移っても順番を間違えない）。自動の接力は {@link splitHandoffReady} だけ。
 */
export function splitSignedReady(live: {
  status?: string; signedAt?: string | null; mode?: string; receptionMode?: string;
} | null | undefined): boolean {
  if (!live?.signedAt || live.mode === 'SALE') return false;
  return live.receptionMode === 'CORPORATE_QUICK'
    ? live.status !== 'CANCELLED' && live.status !== 'EXPIRED'
    : live.status === 'COMPLETED';
}

/** 受付が進まないまま 3 分経ったか。時刻は PC の手元だけで数える（サーバとの時差を持ち込まない） */
export function splitWaitExpired(seen: { key: string; since: number } | null, key: string, now: number) {
  const next = seen?.key === key ? seen : { key, since: now };
  return { seen: next, expired: now - next.since >= SPLIT_NEXT_TIMEOUT_MS };
}

/** もう一度渡す前に今の受付を取り消すか。終わった受付は取り消せない（期限切れを取り消そうとして止まらない） */
export function splitRetryNeedsCancel(status: string | null | undefined): boolean {
  return status !== 'EXPIRED' && status !== 'CANCELLED';
}

export type SplitBandState = 'signed' | 'later' | 'waiting' | 'reading' | 'checking' | 'signing' | 'timedOut';

/** 細帯は開いている枚の人を先に出す（狭い画面で切れるのは他の人の方・A 審 #1320 の実測 1920px） */
export function splitBandSelfFirst<T extends { no: number }>(rows: readonly T[], selfNo: number | undefined): T[] {
  return [...rows.filter(r => r.no === selfNo), ...rows.filter(r => r.no !== selfNo)];
}

/** 細帯に並べる各人の状態。自分のタブの受付だけ中身が判り、他の人は署名済みか「これから」 */
export function splitBandStatus(group: SplitGroup, tabId: string, signed: ReadonlySet<string>,
  live: { step?: string; status?: string; intakeId?: number | null } | null | undefined, timedOut: boolean): { no: number; state: SplitBandState }[] {
  return group.members.map(({ tabId: id, no }) => {
    if (signed.has(id)) return { no, state: 'signed' as const };
    // 受付そのものが期限切れ（サーバは PC の 3 分と同じ頃に閉じ、受付はタブから消える）。「これから」に見せると出口が消える
    if (id === tabId && (timedOut || live?.status === 'EXPIRED')) return { no, state: 'timedOut' as const };
    const alive = id === tabId && (live?.status === 'PENDING' || live?.status === 'IN_PROGRESS');
    if (!alive) return { no, state: 'later' as const };
    if (live?.status === 'PENDING') return { no, state: 'waiting' as const };
    if (live?.step === 'SIGNATURE' || live?.step === 'DETAILS') return { no, state: 'signing' as const };
    // 受付の既定の段は PROFILE。証明書を読むまでは「読み取り中」
    if (live?.step === 'PROFILE' && live.intakeId != null) return { no, state: 'checking' as const };
    return { no, state: 'reading' as const };
  });
}

export type SplitPrintMember = { tabId: string; no: number };
export type SplitPrintPlan =
  | { kind: 'none' }
  /** 署名がまだの人が居る（押したら札を出す。釦は灰色にしない・裁定 194） */
  | { kind: 'wait'; waiting: SplitPrintMember[]; ready: SplitPrintMember[] }
  /** 全員署名済み（ready を枚の順に続けて刷る） */
  | { kind: 'all'; ready: SplitPrintMember[] };

export interface SplitPrintTab { id: string; slipStatus?: string | null; slipType?: string | null; splitSignedSession?: string }

/**
 * 印刷を押したときにどうするか。iPad を使っていないまとまり（誰も署名していない）は今までの門に任せる
 * （止めると署名の無い店舗運用が強制印刷だらけになる）。
 */
export function splitPrintPlan(group: SplitGroup | null, tabs: readonly SplitPrintTab[], tabId: string): SplitPrintPlan {
  const self = tabs.find(t => t.id === tabId);
  if (!group || !self || self.slipType === 'SALE' || isReprintStatus(self.slipStatus)) return { kind: 'none' };
  const left = group.members
    .map(m => ({ member: m, tab: tabs.find(t => t.id === m.tabId) }))
    .filter(({ tab }) => tab && !isReprintStatus(tab.slipStatus));
  const ready = left.filter(({ tab }) => tab?.splitSignedSession).map(({ member }) => member);
  const waiting = left.filter(({ tab }) => !tab?.splitSignedSession).map(({ member }) => member);
  if (ready.length === 0) return { kind: 'none' };
  if (waiting.length > 0) return { kind: 'wait', waiting, ready };
  if (ready.length === 1 && ready[0].tabId === tabId) return { kind: 'none' };
  return { kind: 'all', ready };
}

/** この枚が「続けて刷る」の先頭か。先頭の間は実行のチェックを既定へ戻さない（組全体に今回の選択を効かせる） */
export function splitChainHolds(chain: readonly { tabId: string }[], tabId: string): boolean {
  return chain[0]?.tabId === tabId;
}

/** 主の釦の「N 枚を印刷」。全員署名で 2 枚以上残っているときだけ */
export function splitPrintCount(plan: SplitPrintPlan): number | null {
  return plan.kind === 'all' && plan.ready.length >= 2 ? plan.ready.length : null;
}

export interface SplitPrintStep { tabId: string; forced: boolean }
type WaitPlan = Extract<SplitPrintPlan, { kind: 'wait' }>;

/** 札の「署名なしで強制印刷」: 枚の順に全部。署名していない人だけ強制（署名した人の紙には署名が載る） */
export function splitForceSteps(plan: WaitPlan): SplitPrintStep[] {
  const waiting = new Set(plan.waiting.map(m => m.tabId));
  return [...plan.ready, ...plan.waiting].sort((a, b) => a.no - b.no).map(m => ({ tabId: m.tabId, forced: waiting.has(m.tabId) }));
}

/** 札の「切り離す」で外す枚。元のタブが待っているなら元のタブは外せないので、枚の方を全部外す */
export function splitDetachTargets(group: SplitGroup, plan: WaitPlan): string[] {
  if (plan.waiting.some(m => m.tabId === group.originId)) return group.members.filter(m => m.tabId !== group.originId).map(m => m.tabId);
  return plan.waiting.map(m => m.tabId);
}

/** 札の「元へ戻す」で戻す枚。元のタブが待っているときは出さない（「1 人目はもう一度ご署名」が当てはまらない） */
export function splitReturnTargets(group: SplitGroup, plan: WaitPlan): string[] {
  return plan.waiting.some(m => m.tabId === group.originId) ? [] : plan.waiting.map(m => m.tabId);
}

export interface SplitSameTab extends SplitGroupTab {
  splitSignedSession?: string;
  splitSame?: { denied?: boolean };
  splitOrigin?: { tabId: string; part: number; gen?: string; party?: string };
}

/**
 * この枚の受付を 1 人目と比べるか。比べる相手（1 人目の署名済みの受付）を返す。会社の名義は同じ運転手でも
 * 併せない（⑦）。客が「別の方」と言った後は併せない（⑨）。印刷した枚は動かせない（元へ戻すと同じ門）。
 * 保存した枚は自動で併せない: 作廃になるので店員の札（元へ戻す）を通す。元の枚の保存は解いて署名し直す（サーバ）。
 */
export function splitSameTarget(tabs: readonly SplitSameTab[], tabId: string): { originId: string; firstSessionId: string } | null {
  const child = tabs.find(t => t.id === tabId);
  if (!child?.splitOrigin || child.slipType === 'SALE') return null;
  const origin = tabs.find(t => isSplitChildOf(child, t));
  if (!origin?.splitSignedSession || origin.splitSame?.denied || child.splitSignedSession) return null;
  if (child.splitOrigin.party === 'OTHER_CORPORATE' || splitReturnBlock(child, origin)) return null;
  if (child.savedSlipId != null && child.slipStatus !== 'VOID') return null;
  return { originId: origin.id, firstSessionId: origin.splitSignedSession };
}

/** 細帯の「同じ方でした」の 1 行（分けを消したら出さない） */
export function splitSameBand(tab: { split?: unknown; splitSame?: { payAligned: boolean; denied?: boolean } } | undefined): 'same' | 'sameAligned' | 'denied' | null {
  if (!tab?.split || !tab.splitSame) return null;
  if (tab.splitSame.denied) return 'denied';
  return tab.splitSame.payAligned ? 'sameAligned' : 'same';
}
