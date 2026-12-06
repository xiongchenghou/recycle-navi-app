import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { useSignedArrivalStore } from '../../stores/useSignedArrivalStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { restoreSlipTabsFromDraftOnce } from '../../utils/slipTabsRestore';
import { playArrivalChime } from '../../utils/arrivalChime';
import { resolveF8Target, type SignedArrivalCard } from '../../utils/ipadTabJump';
import { ENTRY_PATH, jumpToIpadTab } from '../../utils/ipadJumpNavigate';
import { printWaitingTabIds, usePrintCueStore } from '../../stores/usePrintCueStore';
import { printWaitingF8Target } from '../../utils/printCue';
import { useNoIdCueStore } from '../../stores/useNoIdCueStore';
import { noIdF8Target } from '../../utils/counterNoIdCue';
import NoIdCueCard from './NoIdCueCard';
import { CompanyDisputedCard, CompanyEditedCard } from './CompanyCueCard';
import {
  ackCounterCompanyCheck, ackCounterPerkChoice, resolveCounterCompanyCheck, type CounterCompanyCheckCue, type CounterPerkChoiceCue,
} from '../../api/counter';
import { refreshCounterDispatch } from '../../stores/useCounterDeviceStore';
import { companyCueCards, companyCueKey, companyNameRefreshes, newDisputedKeys } from '../../utils/counterCompanyCue';
import { newPerkVoiceCues, perkCueCards, perkCueKey } from '../../utils/counterPerkCue';
import { sayPerkChoiceOnPc } from '../../utils/counterPerkPcVoice';
import PerkCueCard from './PerkCueCard';
import ResidentWaitCard from './ResidentWaitCard';
import { closeCounterIpad } from '../../api/counter';
import { toast } from 'sonner';
import { residentWaitCard } from '../../utils/counterResidentWait';
import { useIpadKeyLabel } from '../../hooks/useIpadKeyLabel';
import { ORDER_SHORTCUT_EVENT } from '../../utils/orderShortcuts';

/**
 * 「署名が届きました」の札と F8（大王 2026-09-26）。<b>Layout の中に 1 つだけ</b>置く ——
 * 開単頁・全部の伝票・草稿一覧、どの画面に居ても同じ札が出る。
 *
 * <ul>
 *   <li>🔴 <b>勝手に消えない・焦点を奪わない・勝手に跳ばない</b>。打っている数字が狂う</li>
 *   <li>2 件同時に届けば 2 枚積む（1 枚にまとめない）</li>
 *   <li>新着のときだけ鳴らす。鳴らせなかったら札にそう書く（黙って鳴らないのは嘘）</li>
 *   <li>F8 = 署名が届いたタブ（受け取るへ焦点）→「証明書がない」のタブ → 印刷待ちのタブ（実行釦へ焦点・方案 B）→ 接客中の別タブ</li>
 * </ul>
 *
 * <p>「証明書がないお客様です」の札（大王 2026-10-17 草稿 v2）も同じ列に積む。作法は署名の札と同じ ——
 * チン 1 回・勝手に消えない・焦点を奪わない・勝手に跳ばない。道を選べば、そのタブへ跳んで受付条が道を送る。</p>
 *
 * 判断は `utils/ipadTabJump.ts`。ここは並べて押させるだけ。
 */
export default function IpadArrivalCards() {
  const { t } = useI18n();
  const ipadKey = useIpadKeyLabel();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const deviceState = useCounterDeviceStore((s) => s.state);
  const cards = useSignedArrivalStore((s) => s.cards);
  const soundLocked = useSignedArrivalStore((s) => s.soundLocked);
  const noIdCards = useNoIdCueStore((s) => s.cards);
  const noIdSoundLocked = useNoIdCueStore((s) => s.soundLocked);
  // 会社名の確認の札（10-18 草稿 v2）: 有無はサーバの答えだけ。押した後、次の輪詢までの間だけ手元で隠す
  const [hiddenCompanyCues, setHiddenCompanyCues] = useState<ReadonlySet<string>>(() => new Set());
  const seenDisputed = useRef<Set<string>>(new Set());
  const companyCards = companyCueCards(deviceState?.companyChecks, hiddenCompanyCues);
  // 特典の札（10-25）: 有無はサーバの答えだけ。× を押した後、次の輪詢までの間だけ手元で隠す
  const [hiddenPerkCues, setHiddenPerkCues] = useState<ReadonlySet<string>>(() => new Set());
  const saidPerk = useRef<Set<string>>(new Set());
  const perkCards = perkCueCards(deviceState?.perkChoices, hiddenPerkCues);
  // 確認後 PC が閉じない受付（裁定 181 ②）: 5 分は後端が数える。開いているタブは購読しない（輪詢ごとに読み直す）
  const residentRaw = residentWaitCard(deviceState?.residentWait, useSlipTabStore.getState().tabs.map((x) => x.id));
  // 閉じた直後の輪詢が古い答えを返しても札を戻さない（別の受付の札は出す）。隠すのは後端の札が消えるまで:
  // 買取の受付は閉じても COMPLETED のままで、明細を送り直して再確認すれば同じ受付に 2 回目の札が立つ
  const [closedResident, setClosedResident] = useState<string | null>(null);
  const [closingResident, setClosingResident] = useState(false);
  if (closedResident && residentRaw?.sessionId !== closedResident) setClosedResident(null);
  const residentCard = residentRaw && residentRaw.sessionId !== closedResident ? residentRaw : null;
  const closeResident = (sessionId: string) => {
    setClosingResident(true);
    void closeCounterIpad(sessionId)
      .then(() => { setClosedResident(sessionId); void refreshCounterDispatch().catch(() => { /* 次の輪詢で揃う */ }); })
      .catch(() => { toast.error(t('counter.confirm.closeFailed')); })
      .finally(() => setClosingResident(false));
  };

  // 品を選んだ札は 1 回だけ言う（選び直したらもう一度）。焦点は奪わない
  useEffect(() => {
    for (const c of newPerkVoiceCues(deviceState?.perkChoices, saidPerk.current)) {
      saidPerk.current.add(perkCueKey(c));
      void sayPerkChoiceOnPc({ choice: 'PICK', perkId: c.perkId, nameVoiceStatus: c.nameVoiceReady ? 'READY' : 'NONE' });
    }
  }, [deviceState?.perkChoices]);

  // 輪詢の答えが変わるたびに札を合わせる。タブ一覧は購読しない（開け閉めのたびに走らせない）
  useEffect(() => {
    // 🔴 開単頁を一度も開いていない PC（/cash で F5 など）はタブ帳簿がまだ空。知らせが来たときだけ
    //    開単頁と同じ手順で下書きから戻す —— 戻さないと札が 0 枚、跳んでも空のタブへ落ちる（2026-10-17）
    if ((deviceState?.arrivals?.length || deviceState?.idExitRequests?.length || deviceState?.companyChecks?.length || deviceState?.residentWait)
      && !useSlipTabStore.getState().initialized) restoreSlipTabsFromDraftOnce();
    const tabs = useSlipTabStore.getState().tabs
      .map((x) => ({ id: x.id, customerName: x.customerName }));
    const added = useSignedArrivalStore.getState().sync(deviceState?.arrivals, tabs);
    const noIdAdded = useNoIdCueStore.getState().sync(deviceState?.idExitRequests, tabs);
    // 客が直した会社名を、まだ旧名のままの未保存タブへ映す（打ち直した名前は触らない）。
    // 客の修正は主档へ直接入っている（裁定 119）ので PC の手直しには数えない（isDirty を明示＝自動の書き戻し・#1117）
    for (const r of companyNameRefreshes(deviceState?.companyChecks, useSlipTabStore.getState().tabs))
      useSlipTabStore.getState().updateTabFields(r.tabId, { customerName: r.name, isDirty: true });
    const disputedAdded = newDisputedKeys(deviceState?.companyChecks, seenDisputed.current);
    disputedAdded.forEach((k) => seenDisputed.current.add(k));
    // 同じ輪詢で両方来ても鳴らすのは 1 回
    if (added > 0 || noIdAdded > 0 || disputedAdded.length > 0) {
      const locked = playArrivalChime() === 'locked';
      if (added > 0) useSignedArrivalStore.getState().setSoundLocked(locked);
      if (noIdAdded > 0) useNoIdCueStore.getState().setSoundLocked(locked);
    }
  }, [deviceState]);

  // F8（大秤 ON の開単頁では ☰ で録ったキー）。IME 変換中は奪わない。跳ぶ先が無ければ何もしない（既定動作も止めない）
  useEffect(() => {
    const jump = (e?: KeyboardEvent) => {
      const tabState = useSlipTabStore.getState();
      const openTabIds = tabState.tabs.map((x) => x.id);
      const currentTabId = pathname === ENTRY_PATH ? tabState.activeTabId : null;
      const signedOrLive = resolveF8Target({ state: useCounterDeviceStore.getState().state, openTabIds, currentTabId });
      // 署名の受け取りが先（受け取らないと印刷できない）。その次が「証明書がない」、その次が印刷待ち
      const noIdTab = signedOrLive?.focusCollect ? null : noIdF8Target({
        cards: useNoIdCueStore.getState().cards, openTabIds, currentTabId,
      });
      const printTab = signedOrLive?.focusCollect || noIdTab ? null : printWaitingF8Target({
        waitingTabIds: printWaitingTabIds(usePrintCueStore.getState().byTab), openTabIds, currentTabId,
      });
      const target = noIdTab ? { tabKey: noIdTab, focusCollect: false }
        : printTab ? { tabKey: printTab, focusCollect: false, focusPrint: true } : signedOrLive;
      if (!target) return;
      e?.preventDefault();
      if (target.focusCollect) {
        const card = useSignedArrivalStore.getState().cards.find((c) => c.tabKey === target.tabKey);
        if (card) useSignedArrivalStore.getState().dismiss(card.sessionId);
      }
      jumpToIpadTab(target, navigate, pathname);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F8' || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      jump(e);
    };
    const onShortcut = (e: Event) => { if ((e as CustomEvent).detail === 'ipadJump') jump(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    };
  }, [navigate, pathname]);

  if (cards.length === 0 && noIdCards.length === 0
    && companyCards.disputed.length === 0 && companyCards.edited.length === 0 && perkCards.length === 0
    && !residentCard) return null;

  const closePerk = async (cue: CounterPerkChoiceCue): Promise<'ok' | 'failed'> => {
    try {
      await ackCounterPerkChoice(cue.sessionId, cue.pcTabKey);
    } catch {
      return 'failed';
    }
    setHiddenPerkCues((prev) => new Set(prev).add(perkCueKey(cue)));
    void refreshCounterDispatch();
    return 'ok';
  };

  const hideCompanyCue = (cue: CounterCompanyCheckCue) => {
    setHiddenCompanyCues((prev) => new Set(prev).add(companyCueKey(cue)));
    void refreshCounterDispatch();
  };
  const resolveCompany = async (cue: CounterCompanyCheckCue, name?: string): Promise<'ok' | 'failed'> => {
    try {
      await resolveCounterCompanyCheck(cue.sessionId, cue.pcTabKey, name);
    } catch {
      return 'failed';
    }
    // 係員が直した名前をタブへ（タブが元の名前のままのときだけ・保存後は触らない）
    const tab = useSlipTabStore.getState().tabs.find((x) => x.id === cue.pcTabKey);
    if (name && tab && tab.savedSlipId == null && (tab.customerName ?? '').trim() === (cue.name ?? '').trim())
      useSlipTabStore.getState().updateTabFields(tab.id, { customerName: name });
    hideCompanyCue(cue);
    return 'ok';
  };
  const closeCompany = async (cue: CounterCompanyCheckCue): Promise<'ok' | 'failed'> => {
    try {
      await ackCounterCompanyCheck(cue.sessionId, cue.pcTabKey);
    } catch {
      return 'failed';
    }
    hideCompanyCue(cue);
    return 'ok';
  };

  const title = (c: SignedArrivalCard) => {
    if (!c.plateNo) return t('ipadJump.card.titleNoPlate');
    return c.customerName
      ? t('ipadJump.card.title', { plate: c.plateNo, name: c.customerName })
      : t('ipadJump.card.titleNoName', { plate: c.plateNo });
  };

  return (
    <div
      role="region"
      aria-label={t('ipadJump.card.region')}
      aria-live="polite"
      className="ipad-arrival-cards fixed right-4 top-14 z-[70] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2"
      data-testid="ipad-arrival-cards"
    >
      {cards.map((c) => (
        <div
          key={c.sessionId}
          className="rounded-xl border border-emerald-300 bg-surface-card p-3 shadow-lg dark:border-emerald-700"
          data-testid="ipad-arrival-card"
          data-session-id={c.sessionId}
        >
          <p className="flex items-start gap-2 font-bold text-content">
            <span aria-hidden="true" className="text-emerald-600 dark:text-emerald-400">✓</span>
            <span className="min-w-0 break-words">{title(c)}</span>
          </p>
          <p className="mt-1 text-sm text-content-secondary">{t('ipadJump.card.body')}</p>
          {soundLocked && (
            <p className="mt-1 text-xs text-content-tertiary">{t('ipadJump.card.soundLocked')}</p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              className="rounded-lg px-3 py-1.5 text-sm text-content-secondary hover:bg-surface-hover max-md:min-h-touch"
              onClick={() => useSignedArrivalStore.getState().dismiss(c.sessionId)}
            >
              {t('ipadJump.card.later')}
            </button>
            <button
              type="button"
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-emerald-700 max-md:min-h-touch"
              data-testid="ipad-arrival-collect"
              onClick={() => {
                useSignedArrivalStore.getState().dismiss(c.sessionId);
                jumpToIpadTab({ tabKey: c.tabKey, focusCollect: true }, navigate, pathname);
              }}
            >
              {t('ipadJump.goCollect')}
              {ipadKey && <kbd className="ml-1.5 rounded border border-white/40 px-1 text-[11px] font-normal">{ipadKey}</kbd>}
            </button>
          </div>
        </div>
      ))}
      {noIdCards.map((c) => (
        <NoIdCueCard
          key={c.sessionId}
          card={c}
          soundLocked={noIdSoundLocked}
          onChoose={(action) => {
            useNoIdCueStore.getState().choose(c.sessionId, action);
            // 読み直すは何も送らない（OCR は読み取り画面のまま）—— 跳ばずに札を下ろすだけ
            if (action !== 'RETRY') jumpToIpadTab({ tabKey: c.tabKey, focusCollect: false }, navigate, pathname);
          }}
          onJump={() => jumpToIpadTab({ tabKey: c.tabKey, focusCollect: false }, navigate, pathname)}
          onLater={() => useNoIdCueStore.getState().dismiss(c.sessionId)}
        />
      ))}
      {companyCards.disputed.map((c) => (
        <CompanyDisputedCard key={companyCueKey(c)} cue={c} onResolve={(name) => resolveCompany(c, name)} />
      ))}
      {companyCards.edited.map((c) => (
        <CompanyEditedCard key={companyCueKey(c)} cue={c} onClose={() => closeCompany(c)} />
      ))}
      {perkCards.map((c) => (
        <PerkCueCard key={perkCueKey(c)} cue={c} onClose={() => closePerk(c)} />
      ))}
      {residentCard && (
        <ResidentWaitCard card={residentCard} closing={closingResident} onClose={() => closeResident(residentCard.sessionId)} onOpen={() => {
          if (residentCard.tabKey) jumpToIpadTab({ tabKey: residentCard.tabKey, focusCollect: false, focusPrint: true }, navigate, pathname);
        }} />
      )}
    </div>
  );
}
