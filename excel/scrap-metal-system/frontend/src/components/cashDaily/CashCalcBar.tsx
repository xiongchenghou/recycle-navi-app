import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';
import type { ReplenishKind } from '../../types/cashDaily';
import { signedYen, yen, type CashClueTarget, type CashDailyFigures } from '../../utils/cashDaily';
import {
  countedShown, diffTileTone, slimBarVisible, tileClues, tileTopAmount,
  type CashTile, type CountedTileSub, type DiffTileSub, type InitTileSub, type SpentTilePart, type TopTileSub,
} from '../../utils/cashDailyTiles';
import { DIFF_TONE_PILL } from './CashMiniFormula';
import '../../styles/cash-calc.css';

/** 磁貼の下の一行の材料。どれを出すかは utils/cashDailyTiles が決め、ここは文言にして並べるだけ */
export interface CashTileSubs {
  init: InitTileSub;
  top: TopTileSub;
  spent: SpentTilePart[];
  counted: CountedTileSub;
  diff: DiffTileSub;
}

interface Props {
  figures: CashDailyFigures;
  settled: boolean;
  /** 押せない理由（後端の新口径が未稼働など）。あれば「決算する」を止め、理由を画面に出す */
  settleBlockedNote?: string;
  onSettle: () => void;
  onJump: (target: CashClueTarget) => void;
  /** 磁貼を押したとき（①② は小窓・それ以外は飛ぶ。決めるのは utils/cashDailyTiles の tileAction） */
  onTile: (tile: CashTile) => void;
  /** ② の磁貼の下の「＋入れる／−取り出す／⇄両替」: その種類で ② の小窓を開き、記録を書き始める */
  onTopAction: (kind: ReplenishKind) => void;
  /** ② の記録を書けない日（書き込みの退役）。ボタンは見せたまま押せなくする */
  topActionsDisabled?: boolean;
  subs: CashTileSubs;
  /** v3（伝票合計を引き、印紙代は決算時に取り出す）の日。①＋② の小計を挟み、③ と「あるはずの額」の見出しが変わる */
  v3?: boolean;
  /** 取り出す印紙代（v3 の決算前・印紙代のある日だけ）。橙の一行で「取り出してから数えて」と出す */
  /** 未取り出し（todo）は橙で促す。取り出し済み（done）は緑で済んだことだけ示す（同額の二重取り出しを招かない） */
  stamp?: { kind: 'todo' | 'done'; total: number; count: number } | null;
  /** 旧い計算（印紙代を引いた後の額）で決算した日。灰色の注記を一行 */
  legacyNote?: boolean;
}

/**
 * 算式の磁貼（v4・大王 2026-10-20「照 v4 做」・D 草稿 v5）。① ＋ ② − ③ ＝ あるはずの額 ／ ④ ／ 差額 を 1 枚ずつ大きく並べる。
 * ①② は押すと入力の小窓（PR2・画面の塊①②は畳んだ）、③④・差額は押すとその塊へ飛ぶ。② の下に「＋入れる／−取り出す／⇄両替」。
 * 下へ送って磁貼が上へ抜けると、上に 44px の細い算式条が貼り付く（数字と差額と「決算する」だけ）。
 * 差額が 0 でないときだけ 3 つの手がかり（押すと該当の塊へ飛んで光る）。判断は utils/cashDaily・utils/cashDailyTiles の関数。
 * 印紙代の取り出し・手がかり・草稿の注記は常時は出さず「ⓘ 説明」を押すと開く（大王 2026-10-20「太占空间」）。
 * 印紙代の取り出しは ④ の STEP 1 カードが大きく常時出しているので、ここを畳んでも見落とさない。
 * 全画面の決算台は次の便（PR3）。④ の入力はまだ画面の ④ の塊。
 */
const INFO_LAYER = 'cash-calc-info';

/** 細い算式条の基準になるスクロールの枠（画面の main は overflow-auto。window ではない） */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === 'auto' || oy === 'scroll') return p;
  }
  return null;
}

const TONE_TILE = {
  wait: 'border-line',
  ok: 'border-emerald-500 dark:border-emerald-400',
  bad: 'border-red-500 dark:border-red-400',
} as const;
const TONE_AMOUNT = {
  wait: 'text-content-tertiary',
  ok: 'text-emerald-700 dark:text-emerald-300',
  bad: 'text-red-700 dark:text-red-300',
} as const;
/** ② の磁貼の下の 3 つ（左から 入れる・取り出す・両替。草稿 v5 の順） */
const TOP_ACTIONS: ReplenishKind[] = ['IN', 'OUT', 'EXCHANGE'];

export default function CashCalcBar({ figures, settled, settleBlockedNote, onSettle, onJump, onTile, onTopAction, topActionsDisabled = false, subs, v3 = false, stamp = null, legacyNote = false }: Props) {
  const { t } = useI18n();
  const { initTotal, topTotal, spent, expected, countedTotal, difference, status } = figures;
  const tone = diffTileTone(countedTotal, difference);
  const counted = countedShown(countedTotal);
  const clues = tileClues(countedTotal, difference);
  const clueLabel = { top: t('cashDaily.clue.top'), ledger: t('cashDaily.clue.ledger'), init: t('cashDaily.clue.init') } as const;
  const stampTodo = stamp?.kind === 'todo';
  const pending = (stampTodo ? 1 : 0) + (clues.length > 0 ? 1 : 0);
  const [infoOpen, setInfoOpen] = useState(false);
  const infoRef = useRef<HTMLDivElement>(null);
  useLayer(INFO_LAYER, infoOpen);
  useEffect(() => {
    if (!infoOpen) return;
    const onDown = (e: MouseEvent) => { if (!infoRef.current?.contains(e.target as Node)) setInfoOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && isTopLayer(INFO_LAYER)) setInfoOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [infoOpen]);

  // 磁貼の列が上へ抜けきったら細い算式条を出す。IntersectionObserver の無い環境（jsdom・古い端末）では出さない＝磁貼だけ
  const tilesRef = useRef<HTMLElement>(null);
  const [slim, setSlim] = useState(false);
  useEffect(() => {
    const el = tilesRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => {
      setSlim(slimBarVisible({ isIntersecting: e.isIntersecting, top: e.boundingClientRect.top }, e.rootBounds?.top ?? 0));
    }, { root: scrollParent(el), threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const settleDisabled = settled || !!settleBlockedNote;
  const settleLabel = settled ? t('cashDaily.bar.settled') : t('cashDaily.bar.settle');
  const press = () => { setInfoOpen(false); onSettle(); };
  /** 磁貼を押す: 「ⓘ 説明」を先に閉じる（#1009）。鍵盤で押すと外側の mousedown が来ないので、ここで閉じないと決算台の覆いの後ろに層ごと残る */
  const pressTile = (tile: CashTile) => { setInfoOpen(false); onTile(tile); };

  const initSub = (s: InitTileSub): ReactNode => {
    switch (s.kind) {
      case 'legacy': return t('cashDaily.tile.init.legacy');
      case 'carried': return t('cashDaily.tile.init.carried', { date: s.date });
      case 'empty': return <span className="font-bold text-amber-700 dark:text-amber-300">{t('cashDaily.tile.init.empty')}</span>;
      case 'set': return t('cashDaily.tile.init.set', { time: s.time, by: s.by });
      case 'none': return null;
    }
  };
  const topSub = (s: TopTileSub): ReactNode => s.kind === 'none' || s.kind === 'lump'
    ? t(`cashDaily.tile.top.${s.kind}` as TranslationKey)
    : s.recKind
      ? t('cashDaily.tile.top.some', { count: s.count, time: s.time, kind: t(`cashDaily.b2rec.kind.${s.recKind}` as TranslationKey) })
      : t('cashDaily.tile.top.someNoKind', { count: s.count, time: s.time });
  const spentSub = (parts: SpentTilePart[]): ReactNode => parts.map((p, i) => (
    <span key={p.key} className={p.warn ? 'font-bold text-amber-700 dark:text-amber-300' : undefined}>
      {i > 0 && <span className="font-normal text-content-secondary">{t('cashDaily.tile.spent.sep')}</span>}
      {t(`cashDaily.tile.spent.${p.key}` as TranslationKey, { count: p.n })}
    </span>
  ));
  const countedSub = (s: CountedTileSub): ReactNode => s === 'stampFirst'
    ? <span className="font-bold text-amber-700 dark:text-amber-300">{t('cashDaily.tile.counted.stampFirst', { amount: yen(stamp?.total ?? 0) })}</span>
    : t(`cashDaily.tile.counted.${s}` as TranslationKey);
  const diffSub = (s: DiffTileSub): string => s.kind === 'settled'
    ? t('cashDaily.tile.diff.settled', { time: s.time, by: s.by })
    : s.kind === 'changedAfter'
      ? t('cashDaily.tile.diff.changedAfter', { amount: signedYen(s.settledDifference) })
      : t(`cashDaily.tile.diff.${s.kind}` as TranslationKey);

  const tileBox = 'flex min-w-0 flex-col rounded-[14px] border bg-surface-card shadow-sm';
  const tileMain = 'flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-[14px] px-3.5 py-2.5 text-left';
  const tileButton = `${tileMain} hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600`;
  // 計算の値（data-testid の中は見出しと数字だけ。下の一行は外に置く —— 試験は textContent をそのまま読む）
  const figure = (key: string, label: string, value: string, amountCls = 'text-content') => (
    <span className="flex min-w-0 flex-col leading-tight" data-testid={`calc-${key}`}>
      <small className="text-[13px] font-bold text-content-secondary">{label}</small>
      <b className={`cc-amount font-extrabold tabular-nums ${amountCls}`}>{value}</b>
    </span>
  );
  // 並び方は styles/cash-calc.css（磁貼の列の幅で決める）。演算子の列を畳む幅では、演算子を見出しの頭に小さく付ける（cc-opi）
  const opInline = (s: string, extra = '') => <span aria-hidden="true" className={`cc-opi mr-1 text-[15px] font-extrabold text-content-tertiary ${extra}`}>{s}</span>;
  const op = (s: string, area: string) => <span aria-hidden="true" className={`cc-op ${area} items-center justify-center text-[20px] font-extrabold text-content-tertiary`}>{s}</span>;
  // 下の一行は省略せず折り返す —— ③ の橙の警告（要確認・未記入）は後ろに付くので、1 行で切ると狭い幅でいちばん大事な所が「…」に消える
  const sub = (node: ReactNode, testId: string) => (
    <span className="block w-full min-w-0 text-[13px] text-content-secondary [overflow-wrap:anywhere]" data-testid={testId}>{node}</span>
  );
  const tile = (target: Exclude<CashTile, 'diff' | 'top'>, body: ReactNode, opi: string | null, area: string) => (
    <button type="button" onClick={() => pressTile(target)} data-testid={`calc-tile-${target}`} className={`${tileBox} ${tileButton} border-line ${area}`}>
      <span className="flex min-w-0 items-start">{opi && opInline(opi)}{body}</span>
    </button>
  );

  return (
    <>
      {/* 細い算式条: 高さ 0 の貼り付き枠（列の gap を -mb-3 で打ち消す）。中身は磁貼が上へ抜けたときだけ */}
      <div className="sticky top-0 z-sticky -mb-3 h-0">
        {slim && (
          <div role="region" aria-label={t('cashDaily.mbar.aria')} data-testid="calc-mbar"
            className="absolute inset-x-0 top-0 flex h-[44px] flex-nowrap items-center gap-x-3.5 overflow-x-auto overflow-y-hidden whitespace-nowrap rounded-b-xl border-b border-line bg-surface-card/95 px-3 text-sm text-content shadow-md backdrop-blur">
            {/* 1 行・高さ固定（折り返すと h-0 の枠からはみ出して下の表を覆う・#1020 Codex P2）。狭い画面では ①②③ と ＝ を省き、④・差額・決算を残す */}
            <span className="hidden shrink-0 md:inline">① <b className="tabular-nums">{yen(initTotal)}</b></span>
            <span className="hidden shrink-0 md:inline">＋ ② <b className="tabular-nums">{tileTopAmount(topTotal)}</b></span>
            <span className="hidden shrink-0 md:inline">− ③ <b className="tabular-nums">{yen(spent)}</b></span>
            <span className="hidden shrink-0 sm:inline">＝ {t('cashDaily.mbar.expected')} <b className="tabular-nums">{yen(expected)}</b></span>
            <span className="shrink-0">④ <b className="tabular-nums">{counted ? yen(countedTotal) : '—'}</b></span>
            <span className={`shrink-0 rounded-lg px-2.5 py-0.5 font-extrabold tabular-nums ${DIFF_TONE_PILL[tone]}`} data-tone={tone}>
              {t('cashDaily.bar.diff')} {tone === 'wait' ? '—' : signedYen(difference)}
            </span>
            <button type="button" disabled={settleDisabled} onClick={press} data-testid="calc-mbar-settle"
              className="ml-auto h-8 shrink-0 rounded-lg bg-blue-600 px-3.5 text-sm font-extrabold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{settleLabel}</button>
          </div>
        )}
      </div>

      {/* 弾出（ⓘ 説明）はこの区画（relative＝位置の基準）の右端に揃える。ボタンに揃えると、狭い画面で左へはみ出して読めない */}
      <section ref={tilesRef} className="relative" aria-label={t('cashDaily.tile.aria')} data-testid="cash-calc-bar">
        <div className="cc-cq"><div className="cc-grid">
          {tile('init', <span className="flex min-w-0 flex-col gap-0.5">{figure('init', t('cashDaily.bar.init'), yen(initTotal))}{sub(initSub(subs.init), 'calc-sub-init')}</span>, null, 'cc-a1')}
          {op('＋', 'cc-p1')}
          {/* ② は押すと小窓、下の 3 つは種類を決めて小窓を開く（その場で記録を書き始める） */}
          <div className={`${tileBox} cc-a2 border-line`} data-testid="calc-tile-top-box">
            <button type="button" onClick={() => pressTile('top')} data-testid="calc-tile-top" className={`${tileButton} rounded-b-none`}>
              <span className="flex min-w-0 items-start">{opInline('＋')}<span className="flex min-w-0 flex-col gap-0.5">{figure('top', t('cashDaily.bar.top'), tileTopAmount(topTotal))}{sub(topSub(subs.top), 'calc-sub-top')}</span></span>
            </button>
            <div role="group" aria-label={t('cashDaily.tile.top.actions')} className="flex border-t border-line" data-testid="calc-top-actions">
              {TOP_ACTIONS.map((k, i) => (
                <button key={k} type="button" disabled={topActionsDisabled} onClick={() => onTopAction(k)} data-testid={`calc-top-act-${k}`}
                  className={`min-w-0 flex-1 whitespace-nowrap px-0.5 py-[7px] text-center text-[13px] font-bold text-blue-700 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent dark:text-blue-300 dark:hover:bg-blue-950/40 max-sm:text-[12px] ${i > 0 ? 'border-l border-line' : 'rounded-bl-[14px]'} ${i === TOP_ACTIONS.length - 1 ? 'rounded-br-[14px]' : ''}`}>
                  {t(`cashDaily.b2rec.kind.${k}` as TranslationKey)}
                </button>
              ))}
            </div>
          </div>
          {op('＝', 'cc-p2')}
          {/* ①＋② の小計（大王 2026-10-24）: どの日も常に出す（② が 0 なら ① と同額）。計算の結果なので押せない破線の枠 */}
          <div className={`${tileBox} cc-a3 border-dashed border-line-strong bg-surface-alt`} data-testid="calc-tile-subtotal">
            <div className={tileMain}>
              <span className="flex min-w-0 items-start">
                {opInline('＝')}
                <span className="flex min-w-0 flex-col gap-0.5">
                  {figure('subtotal', t('cashDaily.bar.subtotal'), yen(initTotal + topTotal))}
                  {sub(t('cashDaily.tile.subtotal.sub'), 'calc-sub-subtotal')}
                </span>
              </span>
            </div>
          </div>
          {op('−', 'cc-p3')}
          {tile('spent', <span className="flex min-w-0 flex-col gap-0.5">{figure('spent', t(v3 ? 'cashDaily.bar.spentV3' : 'cashDaily.bar.spent'), yen(spent))}{sub(spentSub(subs.spent), 'calc-sub-spent')}</span>, '−', 'cc-a4')}
          {op('＝', 'cc-p4')}
          {/* ＝ は計算の結果なので押せない（飛ぶ先が無い）。破線の枠で「入力ではない」と見せる。 */}
          <div className={`${tileBox} cc-a5 border-dashed border-line-strong bg-surface-alt`} data-testid="calc-tile-expected">
            <div className={tileMain}>
              <span className="flex min-w-0 items-start">
                {opInline('＝', 'cc-opi-a5')}
                <span className="flex min-w-0 flex-col gap-0.5">
                  {figure('expected', t(v3 ? 'cashDaily.bar.expectedV3' : 'cashDaily.bar.expected'), yen(expected), 'text-blue-600 dark:text-blue-300')}
                  {sub(t('cashDaily.tile.expected.sub'), 'calc-sub-expected')}
                </span>
              </span>
            </div>
          </div>
          <span aria-hidden="true" className="cc-op cc-p5" />
          {tile('counted', <span className="flex min-w-0 flex-col gap-0.5">{figure('counted', `④ ${t('cashDaily.bar.counted')}`, counted ? yen(countedTotal) : '—', counted ? 'text-content' : 'text-content-tertiary')}{sub(countedSub(subs.counted), 'calc-sub-counted')}</span>, null, 'cc-a6')}
          <div className={`${tileBox} cc-a7 border-2 ${TONE_TILE[tone]}`} data-testid="calc-tile-diff" data-tone={tone}>
            <button type="button" onClick={() => pressTile('diff')} className={tileButton}>
              <span className="flex min-w-0 flex-col leading-tight" data-testid="calc-diff" data-status={status}>
                <small className="text-[13px] font-bold text-content-secondary">{t('cashDaily.tile.diff.label')}</small>
                <b className={`cc-amount font-extrabold tabular-nums ${TONE_AMOUNT[tone]}`}>{tone === 'wait' ? '—' : signedYen(difference)}</b>
              </span>
              {sub(diffSub(subs.diff), 'calc-sub-diff')}
            </button>
            <div className="flex items-center gap-2 px-2.5 pb-2.5">
              <div ref={infoRef}>
                <button
                  type="button" onClick={() => setInfoOpen(o => !o)} aria-expanded={infoOpen} data-testid="calc-info"
                  className="relative h-11 rounded-xl border border-line bg-surface-card px-3 text-sm font-bold text-amber-800 hover:bg-surface-alt dark:text-amber-200"
                >
                  {t('cashDaily.bar.info')}
                  {pending > 0 && (
                    <span className="absolute -right-1.5 -top-1.5 rounded-full bg-orange-700 px-1.5 text-[11px] leading-[18px] text-white" data-testid="calc-info-badge">{pending}</span>
                  )}
                </button>
                {infoOpen && (
                  <div className="absolute right-0 top-full z-20 mt-2 w-[min(460px,100%)] rounded-xl border border-line bg-surface-card p-3 shadow-xl" role="dialog" data-testid="calc-info-pop">
                    {stampTodo && stamp && (
                      <p className="mb-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm font-bold tabular-nums text-amber-800 dark:bg-amber-950/40 dark:text-amber-200" data-testid="calc-stamp">
                        <span>{t('cashDaily.bar.stampLine')}</span>
                        <span>{t('cashDaily.bar.stampCalc', { count: stamp.count, amount: yen(stamp.total) })}</span>
                        <span className="font-semibold">{t('cashDaily.bar.stampWhy')}</span>
                      </p>
                    )}
                    {clues.length > 0 && (
                      <div className="mb-2 flex flex-col items-start gap-1 rounded-lg bg-amber-50 px-3 py-2 text-[13px] font-bold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200" data-testid="calc-clues">
                        <span>{t('cashDaily.clue.title', { amount: yen(difference), direction: t(difference < 0 ? 'cashDaily.clue.short' : 'cashDaily.clue.over') })}</span>
                        {clues.map(target => (
                          <button key={target} type="button" onClick={() => { setInfoOpen(false); onJump(target); }} data-testid={`clue-${target}`}
                            className="min-h-7 text-left underline underline-offset-2 hover:opacity-80">{clueLabel[target]}</button>
                        ))}
                      </div>
                    )}
                    <p className="text-[13px] text-content-tertiary">{t('cashDaily.bar.draftNote')}</p>
                  </div>
                )}
              </div>
              <button
                type="button" disabled={settleDisabled} onClick={press} data-testid="calc-settle"
                className="h-11 min-w-0 flex-1 rounded-xl bg-blue-600 px-4 text-base font-extrabold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >{settleLabel}</button>
            </div>
          </div>
        </div></div>
        {stamp?.kind === 'done' && (
          <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-bold tabular-nums text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200" data-testid="calc-stamp-done">
            {t('cashDaily.b4.step1Done', { amount: yen(stamp.total), count: stamp.count })}
          </p>
        )}
        {legacyNote && (
          <p data-no-jump="initial" className="mt-2 rounded-lg bg-surface-alt px-3 py-1.5 text-[13px] text-content-secondary" data-testid="calc-legacy-note">{t('cashDaily.bar.legacyNote')}</p>
        )}
        {settleBlockedNote && !settled && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-1.5 text-[13px] font-bold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200" role="status" data-testid="calc-settle-blocked">{settleBlockedNote}</p>
        )}
      </section>
    </>
  );
}
