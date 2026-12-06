import { useRef, type ReactNode } from 'react';
import type { TranslationKey } from '../../i18n/types';
import { useI18n } from '../../i18n/useI18n';
import { splitNextGuardPasses } from '../../utils/counterSplitDrink';
import type { SplitTurn } from '../../utils/slipSplitTurn';
import { FacePrimary } from './CounterFaces';

/**
 * 拆単 B2「次の方」（裁定 194〔仮番〕・D 草稿 Lj99Wc A⑤）。前の人の資料は 1 文字も出さない。
 * 先に証明書を取ってもらう（台に残すと次の人が読み取ってしまう）。次の受付が届くまで釦は押せない。
 */
export function CounterSplitNextFace({ ready, onStart }: { ready: boolean; onStart: () => void }) {
  const { t } = useI18n();
  /* 前の頁の主釦と同じ席なので、連打が次の人の「はじめる」へ入らないよう最初の 1 秒は受けない（見た目は変えない） */
  const shownAt = useRef(Date.now());
  return (
    <section data-testid="counter-split-next" className="counter-face-in mx-auto flex h-full w-full max-w-5xl flex-col text-center">
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4">
        <p className="text-3xl text-neutral-600">{t('counterTablet.split.next.thanks')}</p>
        <h1 className="whitespace-pre-line text-5xl font-bold leading-tight text-slate-900">{t('counterTablet.split.next.title')}</h1>
        <p data-testid="counter-split-take" className="mt-2 rounded-2xl border-2 border-amber-300 bg-amber-50 px-8 py-3 text-3xl font-bold text-amber-900">
          {t('counterTablet.split.next.take')}
          <span className="mt-1 block text-xl font-normal">{t('counterTablet.split.next.takeNote')}</span>
        </p>
      </div>
      {/* 釦の器は h-full なので、高さを持たない箱へ入れる（直に置くと頁いっぱいに広がる） */}
      <div className="shrink-0">
        <FacePrimary onClick={() => { if (splitNextGuardPasses(Date.now() - shownAt.current)) onStart(); }} disabled={!ready} testId="counter-split-start"
          reason={{ key: 'counterTablet.split.next.waiting', tone: 'wait' }}>
          {t('counterTablet.split.next.start')}
        </FacePrimary>
      </div>
    </section>
  );
}

/**
 * 署名のあとのスロット＋飲み物（裁定 194〔仮番〕⑧・D 草稿 E3ipruJw）。見た目だけ・判断は utils/counterSplitDrink.ts。
 * 主釦は「次の方 はじめる」と同じ席。格の中身だけが差し替わり、何も動かない（裁定 111）。
 */
export function CounterSplitDrinkFace({ machine, firstCell, invite, hintKey, primaryKey, cue, onPrimary, onTouch }: {
  /** 機械（無い頁は null ＝格を大きく） */
  machine: ReactNode;
  /** 第 1 格の中身（5 千未満は null ＝格なし） */
  firstCell: ReactNode;
  /** 第 2 格の文（機械の無い頁は null） */
  invite: { title: string; sub: string } | null;
  hintKey: TranslationKey;
  primaryKey: TranslationKey;
  cue: boolean;
  onPrimary: () => void;
  onTouch: () => void;
}) {
  const { t } = useI18n();
  const hint = (
    <p data-testid="counter-split-drink-hint" className="flex h-14 items-center justify-center text-center text-xl text-neutral-600">{t(hintKey)}</p>
  );
  return (
    <section data-testid="counter-split-drink" data-machine={machine != null} onPointerDownCapture={onTouch}
      className="counter-face-in mx-auto flex h-full w-full max-w-5xl flex-col text-left">
      <h1 className="shrink-0 pb-3 text-center text-3xl font-bold text-slate-900">{t('counterTablet.split.next.thanksSigned')}</h1>
      {machine != null ? (
        <div className="flex min-h-0 flex-1 gap-4">
          <div className="flex h-full min-w-0 flex-none items-start justify-center" style={{ aspectRatio: '832 / 1120' }}>{machine}</div>
          <div className={`grid min-h-0 min-w-0 flex-1 gap-3 ${firstCell ? 'grid-rows-[176px_1fr_56px]' : 'grid-rows-[1fr_56px]'}`}>
            {firstCell}
            <div data-testid="counter-split-drink-invite" className="flex min-h-0 flex-col justify-center rounded-2xl bg-neutral-100 px-5 py-3">
              <b className="block text-[28px] leading-snug text-slate-900" style={{ wordBreak: 'keep-all', overflowWrap: 'anywhere' }}>{invite?.title}</b>
              <span className="mt-2 block text-xl text-neutral-600">{invite?.sub}</span>
            </div>
            {hint}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-stretch justify-center gap-3">
          <div className="h-[220px]">{firstCell}</div>
          {hint}
        </div>
      )}
      <div className="shrink-0 pt-3">
        <FacePrimary onClick={onPrimary} testId="counter-split-drink-go" cue={cue}>{t(primaryKey)}</FacePrimary>
      </div>
    </section>
  );
}

/** 飲み物の格（うしろの冷蔵庫）・10 万以上の予告の格。文だけ違う */
export function CounterSplitDrinkCell({ titleKey, subKey, tone }: { titleKey: TranslationKey; subKey: TranslationKey | null; tone: 'drink' | 'preview' }) {
  const { t } = useI18n();
  return (
    <div data-testid={`counter-split-drink-cell-${tone}`} data-no-jump="replace"
      className={`flex h-full min-h-0 flex-col justify-center overflow-hidden rounded-2xl px-5 py-3 ${tone === 'drink' ? 'bg-emerald-50' : 'bg-amber-50 ring-1 ring-[#e6c27a]'}`}>
      <b className="block text-[28px] leading-snug text-slate-900">{t(titleKey)}</b>
      {subKey && <span className="mt-2 block text-xl text-neutral-600">{t(subKey)}</span>}
    </div>
  );
}

/**
 * 「1 人目 ／ 2 人」。頁の上に浮かせると確認頁の釦へ被るので、ヘッダの端末名の席を<b>その場で差し替える</b>
 * （接客中の客に端末名は要らない・高さも同じで何も動かない。裁定 111）。
 */
export function CounterSplitTurnChip({ turn }: { turn: SplitTurn }) {
  const { t } = useI18n();
  return (
    <span data-testid="counter-split-turn" data-no-jump="replace"
      className={`shrink-0 whitespace-nowrap rounded-full px-3 text-xl font-bold ${turn.no > 1 ? 'bg-emerald-100 text-emerald-800' : 'bg-neutral-100 text-neutral-700'}`}>
      {t('counterTablet.split.turn', { no: turn.no, of: turn.of })}
    </span>
  );
}

/** 元へ戻した後、iPad を 1 人目へ返す頁（前の人の資料は出さない・D 草稿 D②） */
export function CounterSplitHandBackFace({ ready, onStart }: { ready: boolean; onStart: () => void }) {
  const { t } = useI18n();
  return (
    <section data-testid="counter-split-handback" className="counter-face-in mx-auto flex h-full w-full max-w-5xl flex-col text-center">
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4">
        <p className="text-3xl text-neutral-600">{t('counterTablet.split.handback.lead')}</p>
        <h1 className="whitespace-pre-line text-5xl font-bold leading-tight text-slate-900">{t('counterTablet.split.handback.title')}</h1>
      </div>
      <div className="shrink-0">
        <FacePrimary onClick={onStart} disabled={!ready} testId="counter-split-resign-go"
          reason={{ key: 'counterTablet.split.next.waiting', tone: 'wait' }}>
          {t('counterTablet.split.handback.start')}
        </FacePrimary>
      </div>
    </section>
  );
}

/** 署名し直す前の明細の上の橙の帯。頁が出たときから在るので何も動かさない（111）。各 1 行 */
export function CounterSplitResignBar({ kind }: { kind: 'same' | 'return' }) {
  const { t } = useI18n();
  const title = t(kind === 'same' ? 'counterTablet.split.resign.sameTitle' : 'counterTablet.split.resign.returnTitle');
  const body = t(kind === 'same' ? 'counterTablet.split.resign.sameBody' : 'counterTablet.split.resign.returnBody');
  return (
    <div role="status" data-testid="counter-split-resign" className="flex h-10 min-w-0 shrink flex-col justify-center rounded-[10px] border-l-4 border-orange-600 bg-orange-50 px-3 text-orange-900">
      <p className="truncate text-[15px] font-bold leading-tight" title={title}>{title}</p>
      <p className="truncate text-[12.5px] leading-tight" title={body}>{body}</p>
    </div>
  );
}
