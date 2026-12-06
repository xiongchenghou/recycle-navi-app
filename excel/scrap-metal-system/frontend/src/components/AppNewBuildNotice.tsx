import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { NewBuildBanner } from './NewBuildBanner';
import { ReleaseNoteDate, ReleaseNotesList } from './ReleaseNotesList';
import { useNewerBuildAsset } from '../hooks/useNewerBuild';
import { useLayer } from '../hooks/useLayer';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';
import { traceUsage } from '../utils/pcTrace/usageTrace';
import { noticePageOf } from '../utils/newBuildNotice';
import { isTopLayer } from '../utils/layerStack';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import {
  buildStampOf, historyByDate, navNoticeMode, notesNewSince, RELEASE_NOTES_FIRST, splitNotes, unseenNoteIds, type ReleaseNote,
} from '../utils/releaseNotes';
import { fetchReleaseNotes, readAckIds, runningNoteIds, writeAckIds } from '../utils/releaseNotesRuntime';

/**
 * 「新しい版が配られています」を<b>どの頁でも</b>出す（2026-11-13・総司令→5.0 の小缺陷）。
 *
 * <p>以前は開単頁（NewSlip）の中だけで見張っていたので、ホーム・現金・取引履歴に置きっぱなしの柜台 PC は
 * 一日中古い版を回しても知らされなかった。見張りを Layout へ上げ（{@link NewBuildNoticeProvider}・画面に 1 つ）、
 * 開単頁が別に出すことはない（`utils/newBuildNotice.test.ts` の守衛が番をする）。</p>
 *
 * <h2>🔴 どこに出すか（大王 2026-11-13 問答卡「放进左侧菜单栏」）</h2>
 *
 * <p>最初は画面の下の中央に浮かべたが、開単頁（1920×1009 実測）では下の帯の
 * 「お客様へ告げる額 ¥5,000」「お渡しする現金」に被り、消せないので押すまで合計が隠れたままになった。
 * だから PC は<b>菜单栏の会社ロゴの席を、その場で差し替える</b>（{@link NavNewBuildSlot}・裁定 111 の「その場の差し替え」）:
 * ロゴは見えなくするだけで箱は残すので、出ても消えても菜单栏も頁も 1px も動かない。
 * 押すと横に説明と「今すぐ読み込み直す」の小窓が開く（利用者が押して開く窓＝111 の例外）。</p>
 *
 * <p>手機・触る端末には PC の菜单栏が無いので、下の導航の上に浮かべる（{@link AppNewBuildNotice}）。</p>
 *
 * <p>🔴 PC は<b>押されるまで読み込み直さない</b>（2026-09-19 の設計のまま・理由は `NewBuildBanner`）。
 * 開単頁で押せば `beforeunload` が今までどおり浏览器の框を出す。</p>
 *
 * <h2>🔴 何が変わったかを言う（大王 2026-11-19 問答卡「三个画面全做」・草稿 DcdTnSbRq9i7uyjgRVGbJQ）</h2>
 *
 * <p>同じロゴの席が 3 つの顔を持つ（どれも同じ箱の上に重ねるだけ・何も動かない）:</p>
 * <ol>
 *   <li><b>新しい版が在る</b>（琥珀）＝押すと今回の更新内容＋「今すぐ読み込み直す」</li>
 *   <li><b>更新済み</b>（青）＝読み込み直した後、まだ見せていない更新が在る間だけ。押すと中身が出て、閉じるとロゴへ戻る</li>
 *   <li><b>ふだん</b>＝ロゴのまま。押すと最近 30 日の更新（回看）</li>
 * </ol>
 * <p>中身の出どころと「何が新しいか」の決め方は `utils/releaseNotes.ts`。
 * 🔴 琥珀の札は<b>更新内容を取り終えてから</b>出す（取れなくても 5 秒で出す）—— 小窓を開いた後に中身が届いて
 * 「今すぐ読み込み直す」を押し下げない（裁定 111）。</p>
 *
 * <p>記録（使い方の記録・`usageTrace`）: 出たら BUILD_BANNER_SHOWN（一度だけ）、菜单栏の札を押したら BUILD_BANNER_OPEN、
 * 読み込み直しを押したら BUILD_BANNER_RELOAD、「更新済み」・回看を開いたら RELEASE_NOTES_OPEN。
 * 載せるのは頁の区切り・未保存の有無・ミリ秒・件数だけ（更新内容の文は載せない）。</p>
 */

/** 回看の中身。`loading`／`failed` の間も小窓の高さは同じ（裁定 111） */
export interface ReleaseHistory {
  status: 'idle' | 'loading' | 'ready' | 'failed';
  groups: Array<{ date: string; notes: ReleaseNote[] }>;
}

/** 回看にまだ一覧を出せないときの 1 行（読み込み中／読めなかった／この 30 日は見える更新が無い） */
function historyLineKey(status: ReleaseHistory['status']): TranslationKey {
  if (status === 'failed') return 'releaseNotes.history.failed';
  if (status === 'ready') return 'releaseNotes.history.empty';
  return 'releaseNotes.history.loading';
}

interface NewBuildNotice {
  show: boolean;
  /**
   * 触る端末の下の余白を取っておくか。一度札を出したら、次の便の中身を取り直している間も true のまま
   * （余白まで引っ込めると、いちばん下まで送っていた頁が動く・裁定 111）。
   */
  reserved: boolean;
  hasUnsaved: boolean;
  /** 今回の更新（この画面がまだ持っていない分）。null＝読めなかった。show の間だけ意味を持つ */
  incoming: readonly ReleaseNote[] | null;
  /** 札（菜单栏）を押した記録 */
  opened: () => void;
  /** 読み込み直す（記録してから） */
  reload: () => void;
  /** 読み込み直した後の「更新済み」に出す見える変更（無ければ空） */
  updated: readonly ReleaseNote[];
  /** 「更新済み」をもう開いたか（開いたら、小窓を閉じた時点でロゴへ戻る） */
  updatedSeen: boolean;
  /** 「更新済み」を開いた（見せ終わったと端末に覚えさせる・記録） */
  ackUpdated: () => void;
  history: ReleaseHistory;
  /** 回看を開いた（まだ取っていなければ取りに行く・記録） */
  openHistory: () => void;
}

const NOOP = () => {};
const NO_NOTES: readonly ReleaseNote[] = [];
const NO_HISTORY: ReleaseHistory = { status: 'idle', groups: [] };
const Ctx = createContext<NewBuildNotice>({
  show: false, reserved: false, hasUnsaved: false, incoming: null, opened: NOOP, reload: NOOP,
  updated: NO_NOTES, updatedSeen: false, ackUpdated: NOOP, history: NO_HISTORY, openHistory: NOOP,
});

export function useNewBuildNotice(): NewBuildNotice {
  return useContext(Ctx);
}

/** reload はテストだけが差し替える（jsdom の location.reload は差し替えられない） */
export function NewBuildNoticeProvider({ children, reload = () => location.reload() }: { children: ReactNode; reload?: () => void }) {
  const latestAsset = useNewerBuildAsset();
  // 今回の更新。入口の名前ごとに取り直し、<b>どの入口の中身か</b>を一緒に持つ
  const [incoming, setIncoming] = useState<{ asset: string; notes: ReleaseNote[] | null } | null>(null);
  useEffect(() => {
    if (!latestAsset) return;
    let stale = false;
    void fetchReleaseNotes().then(list => {
      if (!stale) setIncoming({ asset: latestAsset, notes: list ? notesNewSince(list, runningNoteIds()) : null });
    });
    return () => { stale = true; };
  }, [latestAsset]);
  const reserved = latestAsset != null && incoming != null;
  // 🔴 中身が決まるまで出さない（取れなくても fetchReleaseNotes は 5 秒で null を返す）。
  // 札が出たまま次の便が配られたときも同じ: 持っている中身は前の便の物なので、次の便の中身が届くまで札ごと引っ込める
  // （前の便の一覧を見せたまま読み込み直すと入るのは次の便／開いていた一覧がその場で差し替わる、の両方を避ける・Codex P2）。
  // 引っ込むのは長くて 5 秒・ロゴの席と浮き層だけなので周りは動かない。「出た」の記録は最初の 1 回だけ。
  const show = reserved && incoming.asset === latestAsset;

  // 読み込み直した後の「更新済み」。この端末で初めて（記録なし）は黙って覚えるだけ —— 初回から言うと嘘になる
  const [updated, setUpdated] = useState<readonly ReleaseNote[]>(NO_NOTES);
  const [updatedSeen, setUpdatedSeen] = useState(false);
  useEffect(() => {
    const ids = runningNoteIds();
    const ack = readAckIds();
    if (ack == null) { writeAckIds(ids); return; }
    const unseen = unseenNoteIds(ids, ack);
    if (unseen.length === 0) return;
    let stale = false;
    void fetchReleaseNotes().then(list => {
      if (stale || !list) return;   // 読めなければ何も言わない（覚えもしない＝次に開いたとき、もう一度試す）
      const want = new Set(unseen);
      const { shown } = splitNotes(list.filter(n => want.has(n.id)));
      if (shown.length === 0) { writeAckIds(ids); return; }   // 後台の修正だけ＝知らせず覚える
      setUpdated(shown);
    });
    return () => { stale = true; };
  }, []);

  const [history, setHistory] = useState<ReleaseHistory>(NO_HISTORY);
  const historyStatus = useRef(history.status);
  historyStatus.current = history.status;

  // 出ていない間は数えない（開単の打鍵ごとに未保存を数え直さない）
  const hasUnsaved = useSlipTabStore(s => (show ? s.hasUnsavedTabs() : false));
  const { pathname } = useLocation();
  const shownAt = useRef<number | null>(null);
  // 出た瞬間の頁と未保存。effect は show だけで回す（頁を移っても数え直さない）
  const latest = useRef({ pathname, hasUnsaved, incoming, updated });
  latest.current = { pathname, hasUnsaved, incoming, updated };
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    if (!show || shownAt.current != null) return;
    shownAt.current = Date.now();
    const notes = latest.current.incoming?.notes;
    traceUsage('BUILD_BANNER_SHOWN', {
      page: noticePageOf(latest.current.pathname), unsaved: latest.current.hasUnsaved,
      // 一覧に出る件数。-1＝更新内容を読めなかった
      notes: notes == null ? -1 : splitNotes(notes).shown.length,
    }, true, 'page:app');
  }, [show]);

  const since = () => (shownAt.current == null ? null : Date.now() - shownAt.current);
  const opened = useCallback(() => {
    traceUsage('BUILD_BANNER_OPEN', { page: noticePageOf(latest.current.pathname), unsaved: latest.current.hasUnsaved, shownMs: since() }, true, 'page:app');
  }, []);
  const doReload = useCallback(() => {
    traceUsage('BUILD_BANNER_RELOAD', { page: noticePageOf(latest.current.pathname), unsaved: latest.current.hasUnsaved, shownMs: since() }, true, 'page:app');
    reloadRef.current();
  }, []);
  const ackUpdated = useCallback(() => {
    writeAckIds(runningNoteIds());
    setUpdatedSeen(true);
    traceUsage('RELEASE_NOTES_OPEN', { page: noticePageOf(latest.current.pathname), kind: 'updated', count: latest.current.updated.length }, true, 'page:app');
  }, []);
  const openHistory = useCallback(() => {
    traceUsage('RELEASE_NOTES_OPEN', { page: noticePageOf(latest.current.pathname), kind: 'history' }, true, 'page:app');
    // 一度取れたら取り直さない（この画面が持っている id は読み込み直すまで変わらない）。失敗は次に開いたとき再試行
    if (historyStatus.current === 'ready' || historyStatus.current === 'loading') return;
    setHistory({ status: 'loading', groups: [] });
    void fetchReleaseNotes().then(list => {
      setHistory(list ? { status: 'ready', groups: historyByDate(list, runningNoteIds(), Date.now()) } : { status: 'failed', groups: [] });
    });
  }, []);

  const incomingNotes = incoming?.notes ?? null;
  const value = useMemo(
    () => ({ show, reserved, hasUnsaved, incoming: incomingNotes, opened, reload: doReload, updated, updatedSeen, ackUpdated, history, openHistory }),
    [show, reserved, hasUnsaved, incomingNotes, opened, doReload, updated, updatedSeen, ackUpdated, history, openHistory],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const POP_W = 360;
/** 回看の中身の高さ（固定＝読み込み中・失敗・件数の違いで小窓が伸び縮みしない・裁定 111） */
const HISTORY_BODY = 'h-72';

type PopKind = 'newer' | 'updated' | 'history';
interface Pop { kind: PopKind; left: number; top?: number; bottom?: number; maxHeight: number }

const ICON_RELOAD = 'M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99';
const ICON_CHECK = 'M4.5 12.75l6 6 9-13.5';

/**
 * 菜单栏の会社ロゴの席。3 つの顔を持つ（上の説明）。`'rail'` は縦の細い列（56px）用＝ロゴより左右 8px ずつ広く浮かべて絵＋短い字、
 * `'icon'` は畳んだ横バー（28px）用＝絵だけ、`'row'` は開いた板・横バー用＝文字つき。どれも重ねるだけなので周りは動かない。
 */
export function NavNewBuildSlot({ variant, children, className = '' }: { variant: 'rail' | 'icon' | 'row'; children: ReactNode; className?: string }) {
  const { t } = useI18n();
  const { show, hasUnsaved, incoming, opened, reload, updated, updatedSeen, ackUpdated, history, openHistory } = useNewBuildNotice();
  const [pop, setPop] = useState<Pop | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const mode = navNoticeMode({ newer: show, updatedCount: updated.length, updatedSeen, updatedPopOpen: pop?.kind === 'updated' });
  const layerToken = `nav-new-build-pop:${variant}`;
  useLayer(layerToken, pop != null);

  // 頁を移った・顔が変わった・中身が差し替わった（次の便）ら閉じる（前の中身の小窓を残さない）
  useEffect(() => { setPop(null); }, [pathname, mode, incoming]);
  useEffect(() => {
    if (!pop) return;
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (popRef.current?.contains(n) || btnRef.current?.contains(n)) return;
      setPop(null);
    };
    // 上に別の層が開いていたら、そちらが先に閉じる（Escape 1 回で 2 段閉じない・layerStack）
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && isTopLayer(layerToken)) setPop(null); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [pop, layerToken]);

  const toggle = () => {
    if (pop) { setPop(null); return; }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    // 右に入らなければ左へ（右側の菜单栏）
    const left = r.right + 8 + POP_W <= window.innerWidth ? r.right + 8 : Math.max(8, r.left - 8 - POP_W);
    // 縦: 席が上半分なら下へ伸ばし、下半分（下の横バー）なら上へ伸ばす。どちらも画面の端まで・溢れたら小窓の中で流す
    const place = r.top + r.height / 2 <= window.innerHeight / 2
      ? { top: Math.max(8, r.top), maxHeight: window.innerHeight - Math.max(8, r.top) - 8 }
      : { bottom: Math.max(8, window.innerHeight - r.bottom), maxHeight: window.innerHeight - Math.max(8, window.innerHeight - r.bottom) - 8 };
    setPop({ kind: mode === 'idle' ? 'history' : mode, left, ...place });
    if (mode === 'newer') opened();
    else if (mode === 'updated') ackUpdated();
    else openHistory();
  };
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;

  // 快捷键（裁定 234・既定キーは持たない）: TabBar が ORDER_SHORTCUT_EVENT を出す。いまの顔の小窓を開け閉めする
  useEffect(() => {
    const onShortcut = (e: Event) => { if ((e as CustomEvent).detail === 'updateNotes') toggleRef.current(); };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, []);

  const covered = mode !== 'idle';
  const box = `absolute inset-y-0 flex items-center justify-center gap-1 overflow-hidden rounded-xl font-bold text-white shadow-md ring-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${variant === 'rail' ? '-inset-x-2 flex-col text-[10px] leading-none' : variant === 'icon' ? 'inset-x-0' : 'inset-x-0 px-2 text-xs'}`;
  const stamp = buildStampOf(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : null);

  return (
    <div className={`relative ${className}`} data-new-build-slot={variant}>
      <div className={covered ? 'invisible' : undefined} aria-hidden={covered || undefined}>{children}</div>
      {mode === 'newer' && (
        <button
          ref={btnRef}
          type="button"
          onClick={toggle}
          aria-expanded={pop != null}
          aria-label={t('build.newer.title')}
          title={t('build.newer.title')}
          data-testid="nav-new-build"
          className={`${box} bg-amber-700 ring-amber-300 hover:bg-amber-800 focus-visible:outline-amber-600 dark:ring-amber-500`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4 shrink-0" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d={ICON_RELOAD} />
          </svg>
          {variant === 'rail' && <span className="whitespace-nowrap">{t('build.newer.navShort')}</span>}
          {variant === 'row' && <span className="min-w-0 truncate">{t('build.newer.navShort')}・{t('build.newer.navRow')}</span>}
        </button>
      )}
      {mode === 'updated' && (
        <button
          ref={btnRef}
          type="button"
          onClick={toggle}
          aria-expanded={pop != null}
          aria-label={t('build.updated.title')}
          title={t('build.updated.title')}
          data-testid="nav-build-updated"
          className={`${box} bg-blue-600 ring-blue-200 hover:bg-blue-700 focus-visible:outline-blue-600 dark:ring-blue-400`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="h-4 w-4 shrink-0" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d={ICON_CHECK} />
          </svg>
          {variant === 'rail' && <span className="whitespace-nowrap">{t('build.updated.navShort')}</span>}
          {variant === 'row' && <span className="min-w-0 truncate">{t('build.updated.navShort')}・{t('build.updated.navRow')}</span>}
        </button>
      )}
      {mode === 'idle' && (
        // ふだんはロゴのまま。上に透明な釦を重ねるだけ（見た目も寸法も変えない）—— 押すと最近の更新
        <button
          ref={btnRef}
          type="button"
          onClick={toggle}
          aria-expanded={pop != null}
          aria-label={t('releaseNotes.history.open')}
          title={t('releaseNotes.history.open')}
          data-testid="nav-release-notes"
          className="absolute inset-0 cursor-pointer rounded-xl hover:ring-2 hover:ring-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        />
      )}
      {pop && (
        <div
          ref={popRef}
          className="fixed z-[80] overflow-y-auto rounded-xl"
          style={{ left: pop.left, top: pop.top, bottom: pop.bottom, width: POP_W, maxHeight: pop.maxHeight }}
          data-testid="nav-new-build-pop"
          data-pop-kind={pop.kind}
        >
          {/* 中身は 3 つのうち必ず 1 つ（同じ浮き層の中の差し替え・裁定 111） */}
          {pop.kind === 'newer' ? (
            <NewBuildBanner show hasUnsaved={hasUnsaved} onReload={reload} notes={incoming} />
          ) : pop.kind === 'updated' ? (
            <div className="rounded-xl border border-line bg-surface-card px-4 py-3 text-sm shadow-lg" role="status" data-testid="build-updated-card">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <span className="font-bold text-content">{t('build.updated.title')}</span>
                {stamp && <span className="ml-auto text-xs text-content-secondary">{t('build.updated.stamp', { m: stamp.m, d: stamp.d, time: `${stamp.hh}:${stamp.mm}` })}</span>}
              </div>
              <div className="mt-2"><ReleaseNotesList notes={updated} first={RELEASE_NOTES_FIRST} /></div>
              <p className="mt-2 flex items-center gap-1.5 border-t border-dashed border-line pt-2 text-xs text-content-secondary">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d={ICON_CHECK} />
                </svg>
                {t('build.updated.current')}
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-line bg-surface-card text-sm shadow-lg" data-testid="release-history-card">
              <div className="flex items-baseline gap-3 px-4 pb-2 pt-3">
                <span className="font-bold text-content">{t('releaseNotes.history.open')}</span>
                <span className="ml-auto text-xs text-content-secondary">{t('releaseNotes.history.range')}</span>
              </div>
              <div className={`${HISTORY_BODY} overflow-y-auto px-4 pb-3`} data-testid="release-history-body" data-status={history.status}>
                {/* 高さは HISTORY_BODY で固定。中の 1 行が入れ替わるだけ */}
                {history.status === 'ready' && history.groups.length > 0 ? history.groups.map(g => (
                  <section key={g.date} className="mb-3 last:mb-0" data-history-date={g.date}>
                    <h4 className="mb-1.5 text-xs font-bold text-content-secondary"><ReleaseNoteDate date={g.date} /></h4>
                    <ReleaseNotesList notes={g.notes} />
                  </section>
                )) : (
                  <p className="text-content-secondary">{t(historyLineKey(history.status))}</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 触る端末（手機・タブレット）用。PC の菜单栏が無いので下の導航の上に浮かべる（流れに差し込まない・111）。
 * PC（幅 768 以上かつ細いポインタ）では出さない —— PC は {@link NavNewBuildSlot} が出す。
 * 🔴 z-40: 弾窓（Modal z-[60]・顧客詳細 z-50）の<b>下</b>に居る。上に居ると、消せない札が弾窓の入力や釦を塞ぐ（Codex P2）。
 * 下の導航（z-50）とは重ならない位置なので、導航より下でも隠れない。
 */
export default function AppNewBuildNotice() {
  const { show, hasUnsaved, reload, incoming } = useNewBuildNotice();
  if (!show) return null;
  return (
    <div
      className="app-new-build-notice pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4 bottom-[calc(72px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:hidden"
      data-testid="app-new-build-notice"
    >
      <div className="pointer-events-auto w-full max-w-xl">
        {/* 消せない札なので一覧は畳んでおく（「更新内容を見る（N 件）」を押して開く・NewBuildBanner の compact） */}
        <NewBuildBanner show hasUnsaved={hasUnsaved} onReload={reload} notes={incoming} compact />
      </div>
    </div>
  );
}

/**
 * 触る端末で札を出したら、頁の<b>いちばん下</b>に札の高さぶんの余白を足す
 * （札が最後の行を隠したままにならない・下へ足すだけなので上の物は 1px も動かない・111）。
 * 次の便の中身を取り直して札が引っ込んでいる間も残す（`reserved`）。
 * Layout の Outlet の<b>後ろ</b>に置くこと。前に置くと頁を押し下げる。
 */
export function AppNewBuildNoticeSpacer() {
  const { reserved } = useNewBuildNotice();
  if (!reserved) return null;
  return <div aria-hidden="true" data-testid="app-new-build-spacer" className="h-48 [@media(min-width:768px)_and_(pointer:fine)]:hidden" />;
}
