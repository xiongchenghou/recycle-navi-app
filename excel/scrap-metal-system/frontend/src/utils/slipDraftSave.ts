import { translate, resolveLocale } from '../i18n';
import { useLayoutStore } from '../stores/useLayoutStore';
import { tNow } from './tNow';
import { slipDraftApi } from '../api/slipDrafts';
import { getApiErrorMessage, isNotFound } from '../api/client';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipDraft, SlipTabState } from '../types';
import { hasTabContent } from './slipTabState';
import { buildDraftBody, draftMovedMark, hasRowContent, isManualKept, isWaitTab, localStamp, nextWaitRound, tagItemsForWait } from './secondWeigh';
import { usePendingWeighStore } from '../stores/usePendingWeighStore';

/**
 * サーバー下書き(V18)への保存 — フォームの「下書き保存」ボタンと
 * 閉じる確認の「下書きにして閉じる」の単一実装。
 *
 * かつてこの処理は SlipForm の中だけに在り、タブを閉じる経路には無かった。
 * 現場の入力順は「車が来る → 計量 → 値決め → 最後に相手先」なので、
 * 閉じようとするタブは相手先が空＝伝票として確定できないものが普通にある。
 * その状態で出せる選択肢が「保存せずに閉じる」しか無く、計量済みの入力が
 * 捨てられていた。下書きは検証されず伝票番号も消費しないので、
 * この受け皿は閉じる経路にも必ず要る。
 */

/** 下書きにする価値があるか — 内容が有り、まだ伝票になっていないタブ */
export function canDraftTab(
  tab: Pick<SlipTabState, 'plateNo' | 'customerName' | 'remarks' | 'items' | 'savedSlipId'>
): boolean {
  // 確定済みの伝票は下書きに戻さない（番号が付いた後は伝票の更新が正しい）
  if (tab.savedSlipId) return false;
  return hasTabContent(tab);
}

export interface DraftSaveResult {
  /** 保存した / 保存の必要が無かった（確定済みタブ）なら true */
  ok: boolean;
  /** 失敗理由。呼び出し側が markError やトーストに使う */
  error?: string;
}

/**
 * タブ 1 枚をサーバー下書きとして保存する。
 *
 * トーストと markError は出さない — 1 枚保存(フォーム)と複数枚保存(閉じる)で
 * 伝えるべき文面が違うため、報告は呼び出し側の責務にする。
 */
export async function saveTabAsServerDraft(tabId: string): Promise<DraftSaveResult> {
  const t = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
  if (!t) return { ok: false, error: translate(resolveLocale(useLayoutStore.getState().locale), 'slip.draftSave.tabNotFound') };
  if (t.savedSlipId) return { ok: true };

  const body = buildDraftBody(withHolder(tabId) ?? t, 'MANUAL');

  try {
    let res;
    if (t.serverDraftId) {
      try {
        res = await slipDraftApi.update(t.serverDraftId, body);
      } catch (err) {
        // 下書きが既に無い（一覧から破棄した／別端末で破棄された／30日で自動削除された）。
        // 打ち込んだ内容を失わせる理由は無いので、新しい下書きとして採り直す。
        if (!isNotFound(err)) throw err;
        if (await waitIsOver(t)) return { ok: false, error: movedTitle(tabId) };
        res = await slipDraftApi.create({ ...body, version: undefined });
      }
    } else {
      res = await slipDraftApi.create(body);
    }
    useSlipTabStore.getState().updateTabFields(tabId, {
      serverDraftId: res.data.id,
      serverDraftVersion: res.data.version,
      ...manualSavedFields(tabId),
      isDirty: false,
      hasError: false,
      errorMessage: '',
      lastSavedAt: Date.now(),
    });
    return { ok: true };
  } catch (err) {
    if (markMovedIfSo(tabId, err)) return { ok: false, error: movedTitle(tabId) };
    return { ok: false, error: getApiErrorMessage(err, tNow('slipDraft.saveFailed')) };
  }
}

function newHolderToken(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** このタブの印（V179 holder_token）を用意する。無ければ作って入れる（dirty は動かさない） */
function withHolder(tabId: string): SlipTabState | undefined {
  const store = useSlipTabStore.getState();
  const t = store.tabs.find(x => x.id === tabId);
  if (!t || t.holderToken) return t;
  store.updateTabFields(tabId, { holderToken: newHolderToken(), isDirty: t.isDirty });
  return useSlipTabStore.getState().tabs.find(x => x.id === tabId);
}

/**
 * 人が保存した（MANUAL・待ち）後の印: この行はもう控えで上書きしない。別に取っていた控えの行は要らなくなったので消す
 * （人の保存が最新の中身を持つ・一覧に同じ伝票が 2 行並ばない）
 */
function manualSavedFields(tabId: string): Partial<SlipTabState> {
  const t = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
  const auto = t?.autoDraftId;
  if (auto) void slipDraftApi.remove(auto).catch(() => { /* 7 日で掃除される */ });
  return { serverDraftAuto: false, autoDraftId: null, autoDraftVersion: null };
}

/** 別の PC が続けて入れた／伝票にした 409 なら、このタブを読み取り専用の印にして true */
export function markMovedIfSo(tabId: string, err: unknown): boolean {
  const moved = draftMovedMark(err);
  if (!moved) return false;
  const t = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
  useSlipTabStore.getState().updateTabFields(tabId, {
    draftMoved: moved, pendingWait: undefined, isDirty: t?.isDirty ?? false,
  });
  return true;
}

/** 読み取り専用にした訳の見出し（伝票になった／行が無い／別の PC へ移った） */
export function movedTitle(tabId: string): string {
  const m = useSlipTabStore.getState().tabs.find(x => x.id === tabId)?.draftMoved;
  if (m?.finalized) return tNow('secondWeigh.finalized.title', { no: m.finalized.slipNo ?? '—' });
  return tNow(m?.gone ? 'secondWeigh.gone.title' : 'secondWeigh.moved.title');
}

/** 取りやめで人の保存の紐付けが外れた —— 控えの行があればそれをこのタブの下書きにする（一覧に孤児を残さない） */
function unboundFields(t: SlipTabState): Partial<SlipTabState> {
  return t.autoDraftId
    ? { serverDraftId: t.autoDraftId, serverDraftVersion: t.autoDraftVersion ?? null, serverDraftAuto: true, autoDraftId: null, autoDraftVersion: null }
    : { serverDraftId: null, serverDraftVersion: null, serverDraftAuto: undefined };
}

export type WaitCheck = 'gone' | 'finalized' | 'cancelled' | 'moved' | 'alive';

/**
 * 待ちに関わるタブのサーバーの今を確かめる（A 審査 #1088 ②）。PC B が続けて入れて伝票にすると行が消え、
 * PC A の古いタブは一覧に行が無いので「移った」と分からず、1 回目をもう一度刷れてしまう。
 * GONE＝読み取り専用（伝票になったか削除された）／CANCELLED＝取りやめと同じく紐付けだけ外す／
 * 別の印が持っている＝移った。問い合わせの失敗は何も変えない（宁可错了也不能挡营业）。
 */
export async function checkWaitTab(tabId: string): Promise<WaitCheck> {
  const t = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
  if (!t || !isWaitTab(t)) return 'alive';
  const draftId = t.serverDraftId!;
  let s;
  try {
    s = (await slipDraftApi.state(draftId)).data;
  } catch {
    return 'alive';
  }
  const now = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
  if (!now || now.serverDraftId !== draftId || now.savedSlipId || now.draftMoved) return 'alive';
  const store = useSlipTabStore.getState();
  if (s.state === 'FINALIZED') {
    store.updateTabFields(tabId, {
      draftMoved: { finalized: { byName: s.finalizedByName ?? null, at: s.finalizedAt ?? null, slipNo: s.finalizedSlipNo ?? null } },
      pendingWait: undefined, isDirty: now.isDirty,
    });
    return 'finalized';
  }
  if (s.state === 'GONE') {
    store.updateTabFields(tabId, { draftMoved: { gone: true }, pendingWait: undefined, isDirty: now.isDirty });
    return 'gone';
  }
  if (s.state === 'CANCELLED') {
    store.updateTabFields(tabId, { ...unboundFields(now), pendingWait: undefined, isDirty: true });
    return 'cancelled';
  }
  if (s.state === 'PENDING' && s.holderToken && now.holderToken && s.holderToken !== now.holderToken) {
    store.updateTabFields(tabId, { draftMoved: { holderName: s.holderName ?? null }, pendingWait: undefined, isDirty: now.isDirty });
    return 'moved';
  }
  return 'alive';
}

/** 404 を受けた待ちのタブ —— 伝票になった／移ったなら true（作り直さない）。取りやめなら紐付けが外れて false */
async function waitIsOver(t: SlipTabState): Promise<boolean> {
  if (!isWaitTab(t)) return false;
  const r = await checkWaitTab(t.id);
  return r === 'gone' || r === 'finalized' || r === 'moved';
}

/** 自動の控えを取るべきタブか —— 入力のある行が 1 行あり、伝票になっておらず、別の PC へ移っていない */
export function needsAutoBackup(t: SlipTabState): boolean {
  return !t.savedSlipId && !t.draftMoved && t.items.some(hasRowContent);
}

/**
 * 黙って取る控え（V179 AUTO・大王 2026-10-24「暂存按钮加自动备份」）。
 * <b>isDirty を動かさない</b>（控えは人の保存ではない —— 閉じる確認・未保存の表示は従来どおり）。
 * 失敗は黙る（次の変更でまた取る）。別の PC へ移っていたらタブを読み取り専用にする。
 *
 * <p>🔴 <b>人が保存した下書き（MANUAL・待ち）は控えで上書きしない</b>（総司令 10-24 ③）。そのタブが人の保存を持つときは、
 * 控えをそのタブ自身の別の行（{@code autoDraftId}・後端 auto_of_draft_id）へ取る。紐付けが分からない古いタブも人の保存扱い。</p>
 */
export async function backupTabToServer(tabId: string): Promise<void> {
  const t = withHolder(tabId);
  if (!t || !needsAutoBackup(t)) return;
  if (t.serverDraftId && !t.serverDraftAuto) {
    await backupBesideManual(tabId, t, t.serverDraftId);
    return;
  }
  const body = buildDraftBody(t, 'AUTO');
  try {
    let res;
    if (t.serverDraftId) {
      try {
        res = await slipDraftApi.update(t.serverDraftId, body);
      } catch (err) {
        if (!isNotFound(err)) throw err;
        if (await waitIsOver(t)) return;
        res = await slipDraftApi.create({ ...body, version: undefined });
      }
    } else {
      res = await slipDraftApi.create(body);
    }
    const now = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
    if (!now || now.savedSlipId) {
      // 控えの往復中に伝票になった。確定側の片付けは往復前の id しか知らないので、新しく作った控えはここで消す
      if (res.data.id !== t.serverDraftId) void slipDraftApi.remove(res.data.id).catch(() => { /* 7 日で掃除される */ });
      return;
    }
    useSlipTabStore.getState().updateTabFields(tabId, {
      serverDraftId: res.data.id, serverDraftVersion: res.data.version, serverDraftAuto: true, isDirty: now.isDirty,
    });
  } catch (err) {
    // その行は人の保存だった（別の PC・別のタブで保存した）→ 印を直し、次から別の行へ取る
    if (isManualKept(err)) {
      const now = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
      if (now) useSlipTabStore.getState().updateTabFields(tabId, { serverDraftAuto: false, isDirty: now.isDirty });
      return;
    }
    markMovedIfSo(tabId, err);
  }
}

/** 人の保存の横に、このタブの控えの行を取る（作る／上書きする）。人の保存の行には触れない */
async function backupBesideManual(tabId: string, t: SlipTabState, parentId: number): Promise<void> {
  const body = { ...buildDraftBody(t, 'AUTO'), autoOfDraftId: parentId, version: t.autoDraftVersion ?? undefined };
  try {
    let res;
    if (t.autoDraftId) {
      try {
        res = await slipDraftApi.update(t.autoDraftId, body);
      } catch (err) {
        // 控えの行が消えていた（取られた・掃除された）→ 取り直す。親が伝票になった／移ったなら作るほうが 409 で断る
        if (!isNotFound(err)) throw err;
        res = await slipDraftApi.create({ ...body, version: undefined });
      }
    } else {
      res = await slipDraftApi.create({ ...body, version: undefined });
    }
    const now = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
    if (!now || now.savedSlipId || now.serverDraftId !== parentId) {
      // 往復中に伝票になった・人が保存した（控えは要らない）
      if (res.data.id !== t.autoDraftId) void slipDraftApi.remove(res.data.id).catch(() => { /* 7 日で掃除される */ });
      return;
    }
    useSlipTabStore.getState().updateTabFields(tabId, {
      autoDraftId: res.data.id, autoDraftVersion: res.data.version, isDirty: now.isDirty,
    });
  } catch (err) {
    markMovedIfSo(tabId, err);
  }
}

export interface WaitResult extends DraftSaveResult { round?: number }

/**
 * 「⏸ 第 N 回待ち」（V179）。入力済みの行へ「いまの回」の印を付け、サーバーへ置いて待ちの印を付ける。
 * タブは開いたまま（閉じても全員の一覧から開ける）。金額・税・印紙には触れない。
 */
export async function waitTabForNextWeigh(tabId: string): Promise<WaitResult> {
  const t0 = withHolder(tabId);
  if (!t0) return { ok: false, error: tNow('slip.draftSave.tabNotFound') };
  const round = nextWaitRound(t0);
  // 回数は「客が実際に来た回数」（大王 2026-12-05）: この回に量った行が無ければ押し直しても上がらない
  const tagged: SlipTabState = { ...t0, items: tagItemsForWait(t0, localStamp()), weighRound: round, visitAt: undefined, visitsDone: round - 1 };
  const body = { ...buildDraftBody(tagged, 'MANUAL'), id: t0.serverDraftId ?? null };
  try {
    let res;
    try {
      res = await slipDraftApi.wait(round, body);
    } catch (err) {
      // 下書きが取りやめ・掃除で消えていた → 新しい待ちとして置き直す（打った内容を失わせない）
      if (!isNotFound(err) || !body.id) throw err;
      if (await waitIsOver(t0)) return { ok: false, error: movedTitle(tabId) };
      res = await slipDraftApi.wait(round, { ...body, id: null, version: undefined });
    }
    useSlipTabStore.getState().updateTabFields(tabId, {
      items: tagged.items,
      weighRound: round,
      visitAt: undefined,
      visitsDone: round - 1,
      pendingWait: { round, at: res.data.pendingAt ?? new Date().toISOString() },
      serverDraftId: res.data.id,
      serverDraftVersion: res.data.version,
      ...manualSavedFields(tabId),
      isDirty: false,
      lastSavedAt: Date.now(),
    });
    void usePendingWeighStore.getState().refresh();
    return { ok: true, round };
  } catch (err) {
    if (markMovedIfSo(tabId, err)) return { ok: false, error: movedTitle(tabId) };
    return { ok: false, error: getApiErrorMessage(err, tNow('secondWeigh.toast.failed', { n: round })) };
  }
}

/**
 * 「続けて入れる」（V179）。このブラウザで既に開いているならそのタブへ移るだけ。
 * そうでなければサーバーで取り（元のタブは読み取り専用になる）、新しいタブに開く。
 * {@code replaceTabId} は知らせを出した空のタブ —— 開いた後で閉じる（D 草稿「今の空タブを差し替える」）。
 */
/** 車号の知らせを出した空のタブを閉じる（車号だけ打って何も入れていないときだけ） */
function closeReplacedEmptyTab(replaceTabId: string | undefined, openedId: string): void {
  if (!replaceTabId || replaceTabId === openedId) return;
  const old = useSlipTabStore.getState().tabs.find(x => x.id === replaceTabId);
  if (old && !old.savedSlipId && !old.serverDraftId && !old.items.some(hasRowContent)) {
    useSlipTabStore.getState().closeTab(replaceTabId);
  }
}

export async function takePendingDraft(row: SlipDraft, replaceTabId?: string): Promise<DraftSaveResult> {
  const store = useSlipTabStore.getState();
  const local = store.tabs.find(x => x.serverDraftId === row.id && !x.draftMoved);
  if (local) {
    store.setActiveTab(local.id);
    closeReplacedEmptyTab(replaceTabId, local.id);
    return { ok: true };
  }
  const token = newHolderToken();
  try {
    const res = await slipDraftApi.take(row.id, token);
    // 別の PC へ移って読み取り専用になったこのブラウザの古いタブは閉じる（残すと addTabFromDraft がそこへ切り替え、
    // 他の PC の続きでなく古い中身のまま読み取り専用で開く）
    for (const stale of useSlipTabStore.getState().tabs.filter(x => x.serverDraftId === row.id && x.draftMoved)) {
      useSlipTabStore.getState().closeTab(stale.id);
    }
    const before = useSlipTabStore.getState().activeTabId;
    const outcome = useSlipTabStore.getState().addTabFromDraft(res.data.id, res.data.version, res.data.payloadJson, 'MANUAL');
    const opened = useSlipTabStore.getState().activeTabId;
    if (outcome === 'new' && opened && opened !== before) {
      const tab = useSlipTabStore.getState().tabs.find(x => x.id === opened);
      useSlipTabStore.getState().updateTabFields(opened, {
        holderToken: token,
        draftMoved: undefined,
        pendingWait: undefined,
        serverDraftAuto: false,
        weighRound: Math.max(tab?.weighRound ?? 1, res.data.pendingRound ?? 1),
        visitAt: localStamp(),
        isDirty: false,
      });
      closeReplacedEmptyTab(replaceTabId, opened);
    }
    void usePendingWeighStore.getState().refresh();
    return { ok: true };
  } catch (err) {
    void usePendingWeighStore.getState().refresh();
    return { ok: false, error: getApiErrorMessage(err, tNow('secondWeigh.list.failed')) };
  }
}

/** 「取りやめ」（V179）。誰でも押せる。このブラウザで開いているタブは下書きの紐付けを外す（打った内容は残る） */
export async function cancelPendingDraft(id: number): Promise<DraftSaveResult> {
  try {
    await slipDraftApi.cancelPending(id);
    const store = useSlipTabStore.getState();
    for (const t of store.tabs.filter(x => x.serverDraftId === id)) {
      store.updateTabFields(t.id, { ...unboundFields(t), pendingWait: undefined, isDirty: true });
    }
    void usePendingWeighStore.getState().refresh();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: getApiErrorMessage(err, tNow('secondWeigh.list.failed')) };
  }
}

/**
 * 待ちのタブを同じタブで打ち始めた（客が戻った）—— 自分の印で「続けて入れる」にして、
 * 全員の「⏸ 待合算」の数から外す（一覧には「入力中」で残る）。失敗は黙る（待ちのまま数に残るだけ）。
 */
export async function resumeOwnWait(tabId: string): Promise<void> {
  const t = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
  if (!t?.pendingWait || !t.serverDraftId || !t.holderToken) return;
  try {
    const res = await slipDraftApi.take(t.serverDraftId, t.holderToken);
    const now = useSlipTabStore.getState().tabs.find(x => x.id === tabId);
    if (now) {
      useSlipTabStore.getState().updateTabFields(tabId, {
        pendingWait: undefined, visitAt: localStamp(), serverDraftVersion: res.data.version, isDirty: now.isDirty,
      });
    }
    void usePendingWeighStore.getState().refresh();
  } catch (err) {
    if (!markMovedIfSo(tabId, err) && isNotFound(err)) await checkWaitTab(tabId);
  }
}
