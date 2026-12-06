import { slipApi } from '../api/slips';
import {
  cancelCounterSession, closeCounterIpad, getCounterDetailsReceipt, getCounterSession, listCounterSessionsByTab, releaseCounterSessionFromTab, reopenSplitAndVoid, reopenSplitForResign, type CounterSession,
} from '../api/counter';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { discardCounterSession, isCounterSessionDiscarded } from './counterDiscardedSessions';
import { completeCounterTabRestore, releaseCounterTabsForClose } from './counterTabClose';
import { counterRestoredBelongsToTab } from './counterTabReset';
import { splitReturnBlock, splitReturnVoidNos, upgradeTabSplit, type SlipSplitPlan, type TabSplit } from './slipSplit';
import { rememberVoidedSignature } from './splitVoidedSignature';

const LIVE = ['PENDING', 'IN_PROGRESS', 'SUSPENDED'];
/** iPad の席を塞いでいる受付（端末につき 1 つ・uk_counter_session_live_per_device） */
const ON_IPAD = ['PENDING', 'IN_PROGRESS'];

/** 署名まで終わった受付（受け取り前も含む） */
const signed = (s: CounterSession) => Boolean(s.signedAt || s.collectedAt);

/**
 * いまのタブの客の受付だけに絞る（再読込の復元と同じ判定）。
 * 🔴 タブのリセットは tabId を保つので、一覧には前の客の署名済みも返る。絞らないと前の客の受付を開き直し、
 * 開けなかったときは今の客の受付まで PC から消す（A 審 #1348 F1）。
 */
function sessionsOfCurrentCustomer(tabId: string, sessions: readonly CounterSession[]): CounterSession[] {
  const tab = useSlipTabStore.getState().getTab(tabId);
  return sessions.filter(s => !isCounterSessionDiscarded(tabId, s.id) && (!tab || counterRestoredBelongsToTab(s, tab)));
}

export interface SplitReturnImpact {
  /** 確認の札を出す＝誰かが読み取った・署名した。誰も触っていなければ札なしで戻す（D 草稿） */
  needsCard: boolean;
  /** 切り離した枚の受付が走っている（札に「N 人目の受付 終わります」） */
  childSession: boolean;
  /** 元のタブの署名が使えなくなる（札に赤字で出す。PC は印刷を止めない・10-15） */
  originSigned: boolean;
  /** 作廃する枚の番号（札に番号を見せる。黙って作廃しない） */
  voidNos: string[];
}

type BoundSession = Pick<CounterSession, 'id' | 'status'>;
/** 保存で伝票へ結び付いた受付。タブの一覧には出ないので伝票から引く */
export interface SplitReturnBound { child: BoundSession | null; origin: BoundSession | null }
const NO_BOUND: SplitReturnBound = { child: null, origin: null };
const VOID_REASON = '分けた伝票を元の伝票へ戻したため作廃';

/** 受付の状態から、元へ戻すときに店員へ何を見せるか（純関数） */
export function splitReturnImpact(
  child: readonly CounterSession[], origin: readonly CounterSession[],
  bound: SplitReturnBound = NO_BOUND, voidNos: readonly string[] = [],
): SplitReturnImpact {
  const originSigned = origin.some(signed) || bound.origin != null;
  return {
    needsCard: originSigned || voidNos.length > 0 || bound.child != null
      || origin.some(s => s.status !== 'PENDING') || child.some(s => s.status !== 'PENDING'),
    childSession: child.length > 0 || bound.child != null,
    originSigned,
    voidNos: [...voidNos],
  };
}

type SavedTab = { savedSlipId?: number | null; slipStatus?: string | null } | undefined;
/**
 * 枚の受付は<b>作廃した後でも</b>伝票から引く: 作廃の後で閉じるのに失敗して押し直すと、受付を見失ったまま行だけ動き、
 * iPad に残る（Codex #1344）。作廃しても伝票との結び付きは残り、閉じるのは二度押しても何も起きない。
 */
const boundOfChild = async (tab: SavedTab): Promise<BoundSession | null> =>
  (tab?.savedSlipId != null ? getCounterDetailsReceipt(tab.savedSlipId) : null);
/** 作廃した元の枚の受付は開き直せない */
const boundOfOrigin = async (tab: SavedTab): Promise<BoundSession | null> => (tab?.slipStatus === 'VOID' ? null : boundOfChild(tab));

type SlipsOfTab = SavedTab & { continuationSlips?: { slipId: number; status: string }[] };
const liveSlipIds = (tab: SlipsOfTab | undefined): number[] => [
  ...(tab?.savedSlipId != null && tab.slipStatus !== 'VOID' ? [tab.savedSlipId] : []),
  ...(tab?.continuationSlips ?? []).filter(c => c.status !== 'VOID').map(c => c.slipId),
];

export async function readSplitReturnImpact(childId: string, originId: string) {
  const { getTab } = useSlipTabStore.getState();
  const childTab = getTab(childId);
  // 🔴 タブの状態だけで作廃へ進まない: 他の端末で印刷された枚・印刷後に SAVED へ戻った枚はサーバだけが知っている（大王 11-06）。
  // ここで断られれば署名も行も動かない。未保存の枚だけならサーバに聞かない（今までどおり止めない）
  const saved = [...liveSlipIds(childTab), ...liveSlipIds(getTab(originId))];
  if (saved.length > 0) await slipApi.assertUnprinted(saved);
  const [child, listed, boundChild, boundOrigin] = await Promise.all([
    listCounterSessionsByTab(childId), listCounterSessionsByTab(originId), boundOfChild(childTab), boundOfOrigin(getTab(originId)),
  ]);
  const origin = sessionsOfCurrentCustomer(originId, listed);
  const bound: SplitReturnBound = { child: boundChild, origin: boundOrigin };
  return { child, origin, bound, impact: splitReturnImpact(child, origin, bound, childTab ? splitReturnVoidNos(childTab) : []) };
}

/**
 * 署名済みで iPad に出ている受付を閉じ、走っていれば取り消す（記録は残る）。
 * 🔴 受け取った後の受付も閉じる：残すと iPad に古い明細が出たままで、次の受付を渡せない（Codex #1319）
 */
async function endSession(s: BoundSession): Promise<void> {
  if (LIVE.includes(s.status ?? '')) await cancelCounterSession(s.id, 'SPLIT_RETURN');
  else if (s.status === 'COMPLETED') await closeCounterIpad(s.id);
}

/**
 * 切り離した枚を元へ戻す本体（大王 11-06）:
 * ① 元の署名の開き直しと保存した枚の作廃を 1 つの取引で頼む（走っている 2 人目も同じ取引で取り消す。iPad の生きた受付は 1 つなので、先に開くと断られる）。
 * 失敗はサーバの言葉のまま投げ、署名も 2 人目も枚も動かない。② 枚の受付を片づける（失敗は false）③ 行を動かす。
 * 押し直せば続きから進む。
 * 🔴 開けなければ作廃しない。枚を作廃しない便（未保存）だけ、今までの出口（受付を閉じて署名を外す）で止めずに戻す。
 * 署名済みが無い・2 つ以上（どれを開くか決められない）なら開き直さず、枚を作廃して今までの出口へ行く（署名は全部外れ、次の受付で取り直す）。
 * 元のタブの署名前の受付は触らない（読み取り中の 1 人目を止めない）。
 */
export async function runSplitReturn(
  childId: string, originId: string, child: readonly CounterSession[], origin: readonly CounterSession[], bound: SplitReturnBound = NO_BOUND,
): Promise<boolean> {
  const store = useSlipTabStore.getState();
  const childTab = store.getTab(childId);
  const originTab = store.getTab(originId);
  if (!childTab || !originTab || childTab.saving || originTab.saving || splitReturnBlock(childTab, originTab)) return false;
  const operator = useAuthStore.getState().operatorName || childTab.operatorName || '';
  const continuations = (childTab.continuationSlips ?? []).filter(x => x.status !== 'VOID');
  const voidsFirst = childTab.savedSlipId != null && childTab.slipStatus !== 'VOID';
  const blocking = [...child, ...(bound.child ? [bound.child] : [])].find(s => s.id !== bound.origin?.id && ON_IPAD.includes(s.status ?? ''));
  const voidIds = [...continuations.map(c => c.slipId), ...(voidsFirst && childTab.savedSlipId != null ? [childTab.savedSlipId] : [])];
  // 枚の作廃が要る便は開き直しと同じ取引で。断られたら何も動かない
  const reopen = (id: string) => (voidIds.length > 0
    ? reopenSplitAndVoid(id, blocking?.id ?? null, voidIds, VOID_REASON, operator)
    : reopenSplitForResign(id, blocking?.id ?? null, 'return'));
  const markVoided = () => {
    for (const c of continuations) store.setContinuationSlipStatus(childId, c.slipId, 'VOID');
    if (voidsFirst) store.setSlipStatus(childId, 'VOID');
  };

  let cancelled: string | undefined; // 開き直しと一緒に取り消した 2 人目（閉じ直さない）
  let notReopened: CounterSession[] | null = null; // 今までの出口へ行く受付
  if (bound.origin) {
    // 開き直すと署名の時刻が消えるので先に読む。伝票から引いた受付には署名の時刻が無い
    const signedBefore = await getCounterSession(bound.origin.id);
    await reopen(bound.origin.id);
    markVoided();
    cancelled = blocking?.id;
    rememberVoidedSignature(signedBefore); // 手元の古い受付を「署名済み」と読み違えない（裁定 146⑤・A 審 #1344）
    // 🔴 結び付いていた受付はタブの一覧に出ないので、再読込した PC は持っていない。開き直した今は出るので読み直させる。
    // 読み直さないと明細が iPad へ届かず、次に再読込するまで署名の前で待つ（Codex #1344）
    store.updateTabFields(originId, { counterRestoreAt: Date.now() });
  } else {
    const originSigned = sessionsOfCurrentCustomer(originId, origin).filter(signed);
    // 1 人目の受付を開き直して署名し直す（橙の案内＋旧署名は記録に残す）。PC は署名を自動で受け取るので受け取り済みが普通（11-05 実測）。
    const first = originSigned.length === 1 ? originSigned[0] : null;
    const failure = first ? await reopen(first.id).then(() => null, (e: unknown) => ({ e })) : null;
    if (failure && (continuations.length > 0 || voidsFirst)) throw failure.e;
    if (first && !failure) {
      markVoided();
      cancelled = blocking?.id;
      rememberVoidedSignature(first); // 3 枚のときは合回の後も組に残る
    } else {
      notReopened = originSigned;
      // ここへ来るのは開き直す署名が 1 つに決まらない便だけ（開けなかった便で枚があれば上で投げている）
      for (const c of continuations) {
        await slipApi.delete(c.slipId, VOID_REASON, operator, { unprintedOnly: true });
        store.setContinuationSlipStatus(childId, c.slipId, 'VOID');
      }
      if (voidsFirst && childTab.savedSlipId != null) {
        await slipApi.delete(childTab.savedSlipId, VOID_REASON, operator, { unprintedOnly: true });
        store.setSlipStatus(childId, 'VOID');
      }
    }
  }

  try {
    completeCounterTabRestore(childId, child.map(s => (s.id === cancelled ? { ...s, status: 'CANCELLED' } : s)));
    await Promise.all(child.filter(s => s.status === 'COMPLETED').map(s => closeCounterIpad(s.id)));
    if (!await releaseCounterTabsForClose([childId], id => useSlipTabStore.getState().getTab(id))) return false;
    for (const s of child.filter(x => x.collectedAt)) {
      discardCounterSession(childId, s.id);
      await releaseCounterSessionFromTab(s.id);
    }
    if (bound.child && bound.child.id !== bound.origin?.id && bound.child.id !== cancelled) await endSession(bound.child);
    if (!notReopened) return store.returnSplitToOrigin(childId);
    await Promise.all(notReopened.map(endSession));
    return store.returnSplitToOrigin(childId, { dropSignature: notReopened.length > 0 });
  } catch {
    return false;
  }
}

/**
 * 同じ方でした（第 20 条）: 1 人目の受付を開き直し（2 人目はサーバが閉じる）、枚を元のタブへ併せる。
 * 開けなければ何も動かさない（別の方のまま進む・false）。伝票に紐付いた署名はサーバが断る。
 */
export async function runSplitMergeSame(childId: string, firstSessionId: string, childSessionId: string): Promise<boolean> {
  const store = useSlipTabStore.getState();
  try {
    const first = await getCounterSession(firstSessionId);
    await reopenSplitForResign(firstSessionId, childSessionId, 'same');
    rememberVoidedSignature(first); // 3 枚のときは併せた後も組に残る
    const child = await listCounterSessionsByTab(childId);
    completeCounterTabRestore(childId, child);
    if (!await releaseCounterTabsForClose([childId], id => useSlipTabStore.getState().getTab(id))) return false;
    return store.returnSplitToOrigin(childId, { asSame: true });
  } catch {
    return false;
  }
}

/**
 * 分け直して中身が変わるか。同じ分け方で確定し直しただけなら署名はそのまま使える。
 * 初めて分けるときは必ず変わる（1 行も動かさないと分け台が確定させない）。
 */
export function splitPlanChanged(prev: TabSplit | undefined, plan: SlipSplitPlan): boolean {
  return !prev || JSON.stringify(upgradeTabSplit(prev).plan) !== JSON.stringify(plan);
}

/** none=署名なし／reopened=iPad で署名し直す／failed=開けない（印刷の前に店員が確かめる） */
export type SplitResignOutcome = 'none' | 'reopened' | 'failed';

/**
 * 署名の後に分ける・分け直す・元に戻すと、署名した明細と紙が変わる（裁定 146⑤・194）。
 * 行を動かす<b>前に</b>受付を開き直す: 先に動かすと、完了のままの受付を見て PC が「次の方」へ渡してしまう。
 * iPad の案内は元へ戻すときと同じ「内容が変わりました」なので kind は 'return'。
 * 🔴 開けなくても分けるのは止めない（宁可记错也不能挡营业）。古い署名をタブに残さず、受付は閉じる。
 * 法人の速い受付は署名の接力に入らないので触らない。
 */
export async function resignBeforeSplitChange(tabId: string): Promise<SplitResignOutcome> {
  const store = useSlipTabStore.getState();
  let sessions: CounterSession[];
  try {
    sessions = await listCounterSessionsByTab(tabId);
  } catch {
    return 'failed';
  }
  const mine = sessionsOfCurrentCustomer(tabId, sessions).filter(s => signed(s) && (s.status === 'COMPLETED' || s.status === 'IN_PROGRESS') && s.receptionMode !== 'CORPORATE_QUICK');
  if (mine.length === 0) return 'none';
  if (mine.length === 1 && await reopenSplitForResign(mine[0].id, null, 'return').then(() => true, () => false)) {
    rememberVoidedSignature(mine[0]);
    store.setSplitRelay(tabId, { splitSignedSession: undefined, splitHandedSession: undefined });
    return 'reopened';
  }
  await Promise.all(mine.map(s => endSession(s).catch(() => undefined)));
  store.dropCounterSignature(tabId);
  return 'failed';
}

/** 分け台の「確定」。受付を先に片づけてから行を動かす（失敗しても行は動かす）。返すのは新しいタブの数と署名の行く末 */
export async function confirmSplitPlan(tabId: string, prev: TabSplit | undefined, plan: SlipSplitPlan): Promise<{ born: number; resign: SplitResignOutcome }> {
  const resign = splitPlanChanged(prev, plan) ? await resignBeforeSplitChange(tabId) : 'none';
  return { born: useSlipTabStore.getState().applyTabSplit(tabId, plan), resign };
}

/** 分け台の「元に戻す」。行が変わるので確定と同じく署名をやり直す */
export async function revertSplitPlan(tabId: string): Promise<SplitResignOutcome> {
  const resign = await resignBeforeSplitChange(tabId);
  useSlipTabStore.getState().cancelTabSplit(tabId);
  return resign;
}

/**
 * 切り離す（2 人目の方が戻らない・裁定 194）。枚は別のタブのまま残り、走っている受付だけ終わらせる
 * （iPad を「次の方」のまま塞がない）。取り消せなくても切り離す —— 受付は時間切れで終わる。印刷を止めない
 */
/** 「切り離して印刷」の 1 要求の待ちの上限。挂住で札の釦が全部灰色のまま戻らない事故を止める（audit 11-13 03 の ①） */
export const SPLIT_DETACH_TIMEOUT_MS = 8_000;

/**
 * 切り離す。受付の読み・取り消しが落ちても切り離しは進める（営業を止めない）が、黙らない:
 * iPad の受付を閉じられなかった（か確かめられなかった）枚数を返し、札がそれを言う。
 */
export async function runSplitDetach(childIds: readonly string[]): Promise<{ ipadNotClosed: number }> {
  let ipadNotClosed = 0;
  await Promise.all(childIds.map(async id => {
    const sessions = await listCounterSessionsByTab(id, SPLIT_DETACH_TIMEOUT_MS).catch(() => { ipadNotClosed++; return [] as CounterSession[]; });
    await Promise.all(sessions.filter(s => LIVE.includes(s.status ?? '')).map(s => cancelCounterSession(s.id, 'SPLIT_DETACH', SPLIT_DETACH_TIMEOUT_MS).catch(() => { ipadNotClosed++; })));
    useSlipTabStore.getState().detachSplitChild(id);
  }));
  return { ipadNotClosed };
}
