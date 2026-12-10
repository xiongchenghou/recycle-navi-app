import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchPerkTray, sendPerkChoice, type PerkTray } from '../api/counterPerks';
import { counterDrinkPay } from '../utils/counterDrinkPerk';
import { counterPerkTier, PERK_SPECIAL_MIN_YEN, perkPickTimeoutMs, perkSpecialMinYen, type CounterPerkConfirmCue, type CounterPerkOpenCue, type CounterPerkTier } from '../utils/counterPerk';
import {
  perkEffectiveTier, perkFlowChoose, perkFlowCue, type PerkChoice, perkHoldsBand, perkFlowNextTickMs, perkFlowBack, perkFlowReopen, perkFlowResume, perkFlowTick, type PerkFlow,
  PERK_FLOW_TIMING, PERK_KANBAN_TIMING, perkFlowOpenDone, perkIsKanban, perkKanbanCueJaUrl,
} from '../utils/counterPerkFlow';
import type { CounterPerkView } from '../components/counter/CounterPerkTray';
import {
  PERK_NEW_START, PERK_NEW_TO_REVIEW_MS, perkDisplayMode, perkNewIdleChoice, perkNewIdleDeadline, perkNewTouch, perkNewBackToPick, perkNewChoose, perkNewEligible, perkNewSheet, perkNewShowReview,
  type PerkNewChoice, type PerkNewState,
} from '../utils/counterPerkNew';
import { perkNewVideo, unlockPerkNewVideo } from '../utils/counterPerkNewVideo';

/** 新版の特典（大王 2026-12-09）の、頁が足す物（口コミ・無音・秒）を除いた核 */
export interface CounterPerkNewCore {
  state: PerkNewState;
  tray: PerkTray;
  onChoose: (choice: PerkNewChoice) => void;
  onBackToPick: () => void;
  onSheet: (open: boolean) => void;
  /** 客が画面のどこかに触れた（2 分の無操作を数え直す・N2） */
  onTouch: () => void;
  /** 無操作で閉じる時刻（出た時か最後に触れた時から 2 分）。頁がこの時刻に閉じる */
  idleDeadline: number | null;
  /** 無操作で閉じるとき後端へ送る物（選ぶ前だけ UNCHOSEN） */
  idleChoice: 'UNCHOSEN' | null;
}

/**
 * 受付 iPad の 5 万以上の特典（大王 2026-10-25）。流れの判断は `utils/counterPerkFlow.ts` の純関数、ここは時計と通信だけ。
 *
 * <ul>
 *   <li>盆は明細が飲み物の段（5,000 円以上の買取）と読めた時点で先に取る（「確定する」の瞬間に待たせない）。受付ごとに取り直す（品切れの開閉を拾う）。
 *       特典の下限は後台の値で盆と一緒に来る（V185・大王 10-28）ので、取り終えるまでは帯を持って待つ（飲み物の帯を先に出して差し替えない）。
 *       取れなければ 10 万円で判断する（{@link perkSpecialMinYen}）</li>
 *   <li>盆が空・取れない → null を返し、頁は #1103 の飲み物の帯へ退く</li>
 *   <li>PC が金額を直して確認し直したら段を測り直し、前の選びは受付ごとに覚えておく（{@link perkFlowResume}）</li>
 *   <li>選びは自分の受付へ写す（品の id／OMAKASE／DECLINED、時間切れは null）。送れなくても画面は止めない（宁可记错也不能挡营业）</li>
 * </ul>
 *
 * @returns view＝特典を出す（null なら出さない）／holdsBand＝特典が下の帯を持つ（盆を取っている最中も含む。
 *   このとき飲み物の帯・声を出さない —— 先に出して差し替える瞬きと p17_drink の空鳴りを避ける）／
 *   cue＝いまの段の声（開き・選んだ後。頁の声の経路で鳴らす）／
 *   cueJaUrl＝看板娘のとき日本語で同じ句を言う録音（それ以外は null＝今までの録音）／
 *   specialMinYen＝いま使っている特典の下限（盆の値・取れる前と取れないときは 10 万円）。飲み物の大枠の上限に同じ値を使う
 */
export function useCounterPerk(
  sessionId: string | null,
  displayJson: string | null | undefined,
  corporateQuick: boolean,
  awaitingPc: boolean,
): {
  view: CounterPerkView | null; holdsBand: boolean; cue: CounterPerkOpenCue | CounterPerkConfirmCue | null; cueJaUrl: string | null; specialMinYen: number;
  /** いま効いている段（盆が空なら self へ退く。盆を取り終える前は special のまま）。tray 無しの間は allDrink＝true で話す */
  tier: CounterPerkTier; allDrink: boolean;
  /** 後台が新版（V238）で、この客に出すとき。旧版の view とは同時に出ない */
  newView: CounterPerkNewCore | null;
  /** 「確定する」を押せば新版の全面が出て、まだ選んでいない（確定の知らせに添える。盆を取り終える前は false＝後から NONE が届く） */
  newPending: boolean;
} {
  const eligible = counterPerkTier(displayJson, corporateQuick) !== 'none';
  const [trayFor, setTrayFor] = useState<{ sessionId: string; tray: PerkTray | null } | null>(null);
  const loadingFor = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionId || !eligible) return;
    if (trayFor?.sessionId === sessionId || loadingFor.current === sessionId) return;
    loadingFor.current = sessionId;
    fetchPerkTray()
      .then((tray) => setTrayFor({ sessionId, tray }))
      .catch(() => setTrayFor({ sessionId, tray: null }))
      .finally(() => { if (loadingFor.current === sessionId) loadingFor.current = null; });
  }, [sessionId, eligible, trayFor?.sessionId]);

  const trayLoaded = trayFor != null && trayFor.sessionId === sessionId;
  const tray = trayLoaded ? trayFor.tray : null;
  /* 盆を取り終えるまでは下限が分からない → 'special' として帯を持って待つ（perkHoldsBand） */
  const specialMinYen = trayLoaded ? perkSpecialMinYen(tray) : PERK_SPECIAL_MIN_YEN;
  /* 後台の表示（V238）: 新版・関は旧版の流れを動かさない。新版は出す客（月結・拆単の途中を除く）にだけ全面を出す */
  const mode = trayLoaded ? perkDisplayMode(tray) : 'CLASSIC';
  const rawTier = !eligible ? 'none' : trayLoaded ? counterPerkTier(displayJson, corporateQuick, specialMinYen) : 'special';
  const newEligible = mode === 'NEW' && tray != null && tray.items.length > 0
    && perkNewEligible({ displayJson, corporateQuick, specialMinYen });
  /* 新版・関では旧版の盆を開かない: 段は special → self（拆単の頁が旧版の盆を開かない・ふだんの飲み物の帯の判断は今まで通り） */
  const tier: CounterPerkTier = mode !== 'CLASSIC' && rawTier === 'special' ? 'self' : rawTier;
  const active = awaitingPc && sessionId != null && perkEffectiveTier(tier, tray) === 'special';
  const newActive = awaitingPc && sessionId != null && newEligible;

  /* 看板娘（V225）: 開場は 1 本目の動画の終わりで盆へ・時計は保険 */
  const kanban = perkIsKanban(tray);
  /* 盆の長さは後台の秒数（V226）。開場と大きくの長さは見せ方で決まる */
  const pickMs = perkPickTimeoutMs(tray);
  const timing = useMemo(() => ({ ...(kanban ? PERK_KANBAN_TIMING : PERK_FLOW_TIMING), pickMs }), [kanban, pickMs]);

  const saved = useRef(new Map<string, PerkFlow>());
  const [flow, setFlow] = useState<{ sessionId: string; flow: PerkFlow } | null>(null);
  const current = flow && flow.sessionId === sessionId ? flow.flow : null;

  useEffect(() => {
    if (active && sessionId && tray && !current) {
      setFlow({ sessionId, flow: perkFlowResume(saved.current.get(sessionId), tray, Date.now()) });
    } else if (!active && flow) {
      saved.current.set(flow.sessionId, flow.flow);
      setFlow(null);
    }
  }, [active, sessionId, tray, current, flow]);

  /* 時計: 開場 4 秒 → 盆（後台の秒数・既定 10 秒）→ 大きく 6.5 秒（看板娘は開場 10 秒の保険・大きく 7 秒） */
  useEffect(() => {
    if (!current || !sessionId) return;
    const wait = perkFlowNextTickMs(current, Date.now(), timing);
    if (wait == null) return;
    const timer = window.setTimeout(() => {
      setFlow((prev) => (prev && prev.sessionId === sessionId ? { sessionId, flow: perkFlowTick(prev.flow, Date.now(), timing) } : prev));
    }, wait + 20);
    return () => window.clearTimeout(timer);
  }, [current, sessionId, timing]);

  /* 時間切れは PC へ「まだ」を写す（同じ受付で 1 回だけ。既に選んでいれば後端が上書きしない） */
  const timeoutSent = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionId || !current?.timedOut || current.phase !== 'band' || timeoutSent.current === sessionId) return;
    timeoutSent.current = sessionId;
    sendPerkChoice(sessionId, null).catch(() => undefined);
  }, [sessionId, current?.timedOut, current?.phase]);

  const onChoose = useCallback((choice: PerkChoice) => {
    if (!sessionId) return;
    setFlow((prev) => (prev && prev.sessionId === sessionId
      ? { sessionId, flow: perkFlowChoose(prev.flow, choice, Date.now()) } : prev));
    sendPerkChoice(sessionId, choice).catch(() => undefined);
  }, [sessionId]);

  const onReopen = useCallback(() => {
    if (!sessionId) return;
    setFlow((prev) => (prev && prev.sessionId === sessionId ? { sessionId, flow: perkFlowReopen(prev.flow, Date.now()) } : prev));
  }, [sessionId]);

  /** 看板娘の 1 本目が終わった（または読めなかった）→ 盆へ */
  const onOpenDone = useCallback(() => {
    if (!sessionId) return;
    setFlow((prev) => (prev && prev.sessionId === sessionId ? { sessionId, flow: perkFlowOpenDone(prev.flow, Date.now()) } : prev));
  }, [sessionId]);

  /** 大きくの頁の「明細に戻る」。選びは onChoose で送り済み —— ここでは送らない */
  const onBack = useCallback(() => {
    if (!sessionId) return;
    setFlow((prev) => (prev && prev.sessionId === sessionId ? { sessionId, flow: perkFlowBack(prev.flow, Date.now()) } : prev));
  }, [sessionId]);

  /* 新版: 受付ごとに覚える（PC が送り直して確認し直しても選びは残る）。画面が閉じたら確定 */
  const [newFor, setNewFor] = useState<{ sessionId: string; state: PerkNewState } | null>(null);
  const newState = newFor && newFor.sessionId === sessionId ? newFor.state : PERK_NEW_START;
  const updateNew = useCallback((f: (s: PerkNewState) => PerkNewState) => {
    if (!sessionId) return;
    setNewFor((prev) => ({ sessionId, state: f(prev && prev.sessionId === sessionId ? prev.state : PERK_NEW_START) }));
  }, [sessionId]);
  const onNewChoose = useCallback((choice: PerkNewChoice) => {
    if (!sessionId) return;
    updateNew((s) => perkNewChoose(s, choice, Date.now()));
    const sid = sessionId;
    window.setTimeout(() => setNewFor((prev) => (prev && prev.sessionId === sid
      ? { sessionId: sid, state: perkNewShowReview(prev.state, choice) } : prev)), PERK_NEW_TO_REVIEW_MS);
    sendPerkChoice(sessionId, choice).catch(() => undefined);
  }, [sessionId, updateNew]);
  const onNewBack = useCallback(() => updateNew(perkNewBackToPick), [updateNew]);
  /* 全面を出したら PC へ「まだ選んでいます」（NONE）を 1 回送る（⑦）。後端は選んだ後の NONE を無視する */
  const newShownFor = useRef<string | null>(null);
  const [shownAt, setShownAt] = useState<{ sessionId: string; at: number } | null>(null);
  /* 2 分の時計は画面が出るたびに起こす（PC が明細を直して確認し直した後に出直したときも・確認し直しの間の触れは特典の外） */
  useEffect(() => {
    if (!newActive || !sessionId) return;
    setShownAt({ sessionId, at: Date.now() });
    if (newShownFor.current === sessionId) return;
    newShownFor.current = sessionId;
    sendPerkChoice(sessionId, null).catch(() => undefined);
  }, [newActive, sessionId]);
  const onNewTouch = useCallback(() => updateNew((s) => perkNewTouch(s, Date.now())), [updateNew]);
  const newShownAt = shownAt && shownAt.sessionId === sessionId ? shownAt.at : null;
  const onNewSheet = useCallback((open: boolean) => updateNew((s) => perkNewSheet(s, open)), [updateNew]);

  /* 案内の声の許し（iOS）: 新版が出る客だけ、出る前に動画を用意し、押したその場（「確定する」・拆単の署名）で取る。
     拆単は署名の後に自動で確定するので、釦 1 つに結ばず窓で拾う */
  const newPending = newEligible && newState.choice == null;
  useEffect(() => {
    if (!newPending) return;
    perkNewVideo();
    window.addEventListener('click', unlockPerkNewVideo, true);
    return () => window.removeEventListener('click', unlockPerkNewVideo, true);
  }, [newPending]);

  const pay = counterDrinkPay(displayJson);
  const shown = active && tray && current;
  const cue = shown ? perkFlowCue(current, tray, pay) : null;
  return {
    view: shown ? { flow: current, tray, pay, kanban, onChoose, onReopen, onBack, onOpenDone } : null,
    /* 盆を取り終える前は待って持つ・旧版は今まで通り・新版は出す客だけ持つ・関は持たない（ふだんの飲み物の帯へ）。
       関を持たないのは上の降段（special → self）が守る —— ここに mode の条件を重ねない（等価変異で試験が届かない・A 審査 #60） */
    holdsBand: newActive || (!trayLoaded ? perkHoldsBand(awaitingPc, rawTier, false, null)
      : perkHoldsBand(awaitingPc, tier, true, tray)),
    cue,
    cueJaUrl: perkKanbanCueJaUrl(kanban, cue),
    specialMinYen,
    tier: trayLoaded ? perkEffectiveTier(tier, tray) : tier,
    allDrink: tray?.allDrink ?? true,
    newView: newActive && tray ? { state: newState, tray, onChoose: onNewChoose, onBackToPick: onNewBack, onSheet: onNewSheet,
      onTouch: onNewTouch, idleDeadline: perkNewIdleDeadline(newShownAt, newState), idleChoice: perkNewIdleChoice(newState) } : null,
    newPending,
  };
}
