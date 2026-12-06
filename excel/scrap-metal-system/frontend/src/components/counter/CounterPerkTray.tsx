import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { PerkTray, PerkTrayItem } from '../../api/counterPerks';
import type { TranslationKey } from '../../i18n/types';
import type { CounterDrinkPay } from '../../utils/counterDrinkPerk';
import { perkPickTimeoutMs } from '../../utils/counterPerk';
import type { PerkChoice } from '../../utils/counterPerkFlow';
import {
  perkBandKind, perkChosenItem, perkItemName, perkKanbanPosterSrc, perkKanbanVideoSrc, perkOpenVideoSrc, type PerkFlow,
} from '../../utils/counterPerkFlow';
import { subscribeCounterPageCueStarted } from '../../utils/counterPageVoice';
import { COUNTER_DRINK_BAND_HEIGHT } from './CounterDrinkBand';
import '../../styles/counter-perk.css';

/**
 * 5 万以上の特典（大王 2026-10-25・D 草稿 MreiqSQC51Cz1jxUbPMuZZ）の見た目だけ。流れの判断は `utils/counterPerkFlow.ts`。
 *
 * <p>{@link CounterPerkOverlay} は明細頁の上に<b>重ねる</b>（開場・盆・大きく）。明細の表と合計は下で動かない（裁定 111）。
 * {@link CounterPerkBand} は確定前の釦の帯と同じ高さで、下の帯を差し替える（PC の「出納帳へ記入」まで・裁定 66）。</p>
 */
export interface CounterPerkView {
  flow: PerkFlow;
  tray: PerkTray;
  pay: CounterDrinkPay;
  onChoose: (choice: PerkChoice) => void;
  onReopen: () => void;
  /** 大きくの頁の「明細に戻る」 */
  onBack: () => void;
  /** 看板娘（V225）で出す（盆が全部飲み物で後台が K）。無ければ今までの開場 */
  kanban?: boolean;
  /** 看板娘の 1 本目が終わった（読めなかった）→ 盆へ */
  onOpenDone?: () => void;
}

function PerkPhoto({ item, className }: { item: PerkTrayItem; className: string }) {
  return item.photo ? (
    <img src={item.photo} alt="" draggable={false} className={`${className} object-contain`} />
  ) : (
    <span aria-hidden className={`${className} flex items-center justify-center text-5xl`}>{item.drink ? '🥤' : '🎁'}</span>
  );
}

type OverlayProps = CounterPerkView & {
  /** 大きくの頁の戻る釦の文字（拆単の頁へ戻るときは明細ではない） */
  backLabelKey?: TranslationKey;
};

export function CounterPerkOverlay(props: OverlayProps) {
  if (props.flow.phase === 'band') return null;
  return props.kanban ? <CounterPerkKanban {...props} /> : <CounterPerkClassic {...props} />;
}

function CounterPerkClassic({ flow, tray, pay, onChoose, onBack, backLabelKey = 'counterTablet.perk.backToDetails' }: OverlayProps) {
  const { t, locale } = useI18n();
  const drinkWords = tray.allDrink;
  const chosen = perkChosenItem(flow, tray);
  return (
    <div className="cpk cpk-dim" data-testid="counter-perk-overlay" data-perk-phase={flow.phase} role="dialog" aria-modal="true">
      <div className="cpk-stage">
        <div className="cpk-glow" />
        {flow.phase === 'open' && (
          <>
            <video
              data-testid="counter-perk-open-video"
              className="absolute inset-0 h-full w-full object-cover"
              src={perkOpenVideoSrc(tray.openVideo)}
              autoPlay
              muted
              playsInline
              preload="auto"
            />
            <div className="cpk-open-words absolute inset-x-0 top-14 px-10 text-center">
              <p className="text-[38px] font-semibold tracking-[0.1em] text-[var(--cpk-gold-ink)]" style={{ textWrap: 'balance' }}>
                {t('counterTablet.perk.openLine')}
              </p>
              <p className="mt-3 text-[22px] tracking-[0.06em] text-[var(--cpk-cream)]">
                {t(drinkWords ? 'counterTablet.perk.openLine2Drink' : 'counterTablet.perk.openLine2Item')}
              </p>
            </div>
          </>
        )}
        {flow.phase === 'pick' && (
          <div className="absolute inset-0 flex flex-col px-10 pb-4 pt-6">
            <p className="text-center text-[28px] font-extrabold text-[var(--cpk-gold-ink)]" style={{ textWrap: 'balance' }}>
              {t(drinkWords ? 'counterTablet.perk.pickDrink' : 'counterTablet.perk.pickItem')}
            </p>
            <div className="cpk-tray-plate" />
            <div className="relative mx-auto mt-4 grid min-h-0 w-full max-w-[760px] flex-1 grid-cols-3 grid-rows-2 gap-x-4 gap-y-3"
                 data-testid="counter-perk-tray">
              {tray.items.map((item, i) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid="counter-perk-item"
                  data-perk-id={item.id}
                  data-selected={flow.choice === item.id}
                  onClick={() => onChoose(item.id)}
                  className="cpk-item flex min-h-0 items-center justify-center gap-3 rounded-2xl px-3 py-2"
                  style={{ animationDelay: `${i * 120}ms` }}
                >
                  <PerkPhoto item={item} className="h-full max-h-[120px] w-[42%] flex-none rounded-xl" />
                  <span className="min-w-0 text-[22px] font-bold leading-tight text-[#fff3da]">{perkItemName(item, locale)}</span>
                </button>
              ))}
            </div>
            <div className="relative mt-4 flex justify-center gap-4">
              <button type="button" data-testid="counter-perk-omakase" onClick={() => onChoose('OMAKASE')}
                      className="cpk-alt min-h-[56px] rounded-full bg-[rgba(255,230,180,0.12)] px-8 text-lg">
                {t('counterTablet.perk.omakase')}
              </button>
              <button type="button" data-testid="counter-perk-decline" onClick={() => onChoose('DECLINED')}
                      className="cpk-alt min-h-[56px] rounded-full px-8 text-lg">
                {t('counterTablet.perk.decline')}
              </button>
            </div>
            <div className="cpk-timer relative mx-6 mt-3" aria-hidden>
              <i key={flow.since} style={{ animationDuration: `${perkPickTimeoutMs(tray)}ms` }} />
            </div>
          </div>
        )}
        {flow.phase === 'confirm' && (
          <div className="absolute inset-0 flex items-center justify-center gap-8 px-12" data-testid="counter-perk-confirm">
            {chosen && (
              <div className="cpk-item cpk-big flex h-[260px] w-[240px] flex-none flex-col items-center justify-center gap-3 rounded-3xl p-4"
                   data-selected="true">
                <PerkPhoto item={chosen} className="h-[170px] w-full rounded-xl" />
                <span className="text-center text-2xl font-bold text-[#fff3da]">{perkItemName(chosen, locale)}</span>
              </div>
            )}
            <div className="cpk-big min-w-0 max-w-[460px]">
              <p className="text-[40px] font-extrabold text-[var(--cpk-gold-ink)]">{t('counterTablet.perk.okTitle')}</p>
              <p className="mt-2 text-[21px] leading-relaxed text-[var(--cpk-cream)]">
                {perkConfirmText(flow, tray, pay, locale, t)}
              </p>
            </div>
            {/* 頁が出た時から下端に浮かせて置く（裁定 111: 出ても他を動かさない）。待たずに明細へ・6.5 秒の自動も残る */}
            <button type="button" data-testid="counter-perk-back" onClick={onBack}
                    className="cpk-alt absolute bottom-8 left-1/2 min-h-[56px] -translate-x-1/2 rounded-full px-8 text-lg">
              {t(backLabelKey)}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 声が鳴り始めるまで動画を待たせる保険（開口前の間 0.3 秒＋iOS の遅れ。合成音声へ落ちた・句を切ったときもこれで動き出す） */
const KANBAN_VOICE_WAIT_MS = 1500;
/** 1 本目が読めなかったとき、静止画と字幕で見せる長さ（草稿「定格照片＋字幕」） */
const KANBAN_NOVIDEO_OPEN_MS = 3500;

/**
 * {@code key} が変わってから、特典の声（p17_special_*）が鳴り始めたら true。鳴らなくても {@link KANBAN_VOICE_WAIT_MS} で true。
 * 動画の口と声を揃えるため（声は開口前の間と iOS の遅れで 0.3〜1 秒遅れて始まる）。key＝null は待たない（false のまま）。
 */
/** 読点の後でだけ折る（「…、お／ひとつ…」のように語の途中で折れない）。読点の無い英中はそのまま */
function PhraseLines({ text }: { text: string }) {
  const parts = text.split(/(?<=、)/);
  return <>{parts.map((p, i) => <span key={i} className="inline-block">{p}</span>)}</>;
}

function useKanbanVoiceGate(key: string | null): boolean {
  const [goFor, setGoFor] = useState<string | null>(null);
  useEffect(() => {
    if (key == null) return;
    const go = () => setGoFor(key);
    const off = subscribeCounterPageCueStarted((cue) => { if (cue.startsWith('p17_special')) go(); });
    const timer = window.setTimeout(go, KANBAN_VOICE_WAIT_MS);
    return () => { off(); window.clearTimeout(timer); };
  }, [key]);
  return key != null && goFor === key;
}

/** 動画を頭から鳴らす（音は録音側が持つので常に無音）。拒まれたら静止画のまま */
function playFromStart(el: HTMLVideoElement | null): void {
  if (!el) return;
  try {
    el.muted = true;
    el.currentTime = 0;
    void el.play()?.catch?.(() => undefined);
  } catch { /* 静止画のまま */ }
}

/** 札の周りに散る金の粒（位置は札の番号から決める —— 描くたびに揺れない） */
function KanbanSparks({ index }: { index: number }) {
  return (
    <span className="cpk-kb-sparks" aria-hidden>
      {Array.from({ length: 14 }, (_, i) => {
        const a = ((i * 360) / 14 + index * 23) * (Math.PI / 180);
        const r = 120 + ((i * 37 + index * 11) % 120);
        const style = {
          left: '50%', top: '42%',
          '--dx': `${Math.round(Math.cos(a) * r)}px`, '--dy': `${Math.round(Math.sin(a) * r)}px`,
          animationDelay: `${0.45 + index * 0.14 + ((i * 7) % 5) * 0.04}s`,
        } as CSSProperties;
        return <i key={i} className="cpk-kb-sp" style={style} />;
      })}
    </span>
  );
}

/**
 * 看板娘の特典（V225・大王 2026-11-21・D 草稿 2ronW8gd5WcHESxNqo4icg）。流れ・時計・送信は今までと同じ（utils/counterPerkFlow.ts）。
 *
 * <ul>
 *   <li>開場: 1 本目を全面。声が鳴り始めたら動画も始め、終わったら盆へ（{@code onOpenDone}）。読めなければ静止画＋字幕で 3.5 秒</li>
 *   <li>盆: 左 52% に 2 本目（開場の録音が続けて「お選びください」を言う）・右に飲み物の大札。開場から来たときだけ動かし、
 *       「変更」で戻ったときは静止画（声の無い口を動かさない）。1 回で止める</li>
 *   <li>大きく: 左に 3 本目（「かしこまりました」の録音と揃える）・右に選んだ物と文。「明細に戻る」は今まで通り</li>
 * </ul>
 */
function CounterPerkKanban({ flow, tray, pay, onChoose, onBack, onOpenDone, backLabelKey = 'counterTablet.perk.backToDetails' }: OverlayProps) {
  const { t, locale } = useI18n();
  const phase = flow.phase;
  const v1 = useRef<HTMLVideoElement>(null);
  const v2 = useRef<HTMLVideoElement>(null);
  const v3 = useRef<HTMLVideoElement>(null);
  /** 開場から来た盆だけ 2 本目を動かす（この部品は帯の間は外れるので、作られた時の段で分かる） */
  const sawOpen = useRef(phase === 'open');
  const [failed, setFailed] = useState<{ 1?: boolean; 2?: boolean; 3?: boolean }>({});
  const gate = useKanbanVoiceGate(phase === 'open' || phase === 'confirm' ? `${phase}:${flow.since}` : null);

  useEffect(() => {
    if (phase === 'open' && gate) playFromStart(v1.current);
    if (phase === 'confirm' && gate) playFromStart(v3.current);
  }, [phase, gate]);
  useEffect(() => {
    if (phase !== 'open') v1.current?.pause();
    if (phase === 'pick' && sawOpen.current) playFromStart(v2.current);
    else v2.current?.pause();
    if (phase !== 'confirm') v3.current?.pause();
  }, [phase]);
  /* 1 本目が読めない → 静止画と字幕を見せてから盆へ（時計の保険より先に） */
  useEffect(() => {
    if (phase !== 'open' || !failed[1] || !onOpenDone) return;
    const timer = window.setTimeout(onOpenDone, KANBAN_NOVIDEO_OPEN_MS);
    return () => window.clearTimeout(timer);
  }, [phase, failed, onOpenDone]);

  const clip = phase === 'open' ? 1 : phase === 'pick' ? 2 : 3;
  const videoClass = (n: 1 | 2 | 3) => (clip === n && !failed[n] ? 'opacity-100' : 'opacity-0');
  const chosen = perkChosenItem(flow, tray);
  const cols = tray.items.length > 4 ? 3 : 2;
  const video = (n: 1 | 2 | 3, ref: React.RefObject<HTMLVideoElement | null>) => (
    <video
      ref={ref}
      data-clip={n}
      data-testid={n === 1 ? 'counter-perk-open-video' : `counter-perk-kanban-video-${n}`}
      className={videoClass(n)}
      src={perkKanbanVideoSrc(n)}
      muted
      playsInline
      preload="auto"
      onEnded={n === 1 ? () => onOpenDone?.() : undefined}
      onError={() => setFailed((f) => ({ ...f, [n]: true }))}
    />
  );
  return (
    <div className="cpk cpk-kb" data-testid="counter-perk-overlay" data-perk-phase={phase} data-perk-kanban="true" role="dialog" aria-modal="true">
      <div className="cpk-kb-vbox">
        <img data-clip={clip} src={perkKanbanPosterSrc(clip)} alt="" draggable={false} />
        {video(1, v1)}
        {video(2, v2)}
        {video(3, v3)}
        {phase === 'open' && (
          <p className="cpk-kb-sub">
            {t('counterTablet.perk.openLine')}
            <small>{t('counterTablet.perk.openLine2Drink')}</small>
          </p>
        )}
      </div>
      <div className="cpk-kb-vign" />
      {phase === 'pick' && (
        <>
          <p className="cpk-kb-panel cpk-kb-title"><PhraseLines text={t('counterTablet.perk.pickDrink')} /></p>
          <div className="cpk-kb-panel cpk-kb-tray" data-testid="counter-perk-tray" data-cols={cols} style={{ '--cpk-kb-cols': cols } as CSSProperties}>
            {tray.items.map((item, i) => (
              <button
                key={item.id}
                type="button"
                data-testid="counter-perk-item"
                data-perk-id={item.id}
                data-selected={flow.choice === item.id}
                onClick={() => onChoose(item.id)}
                className="cpk-kb-drink"
                style={{ animationDelay: `${i * 0.14}s`, '--cpk-kb-shine': `${0.7 + i * 0.15}s`, '--cpk-kb-ring': `${0.55 + i * 0.15}s` } as CSSProperties}
              >
                {item.photo ? <img src={item.photo} alt="" draggable={false} /> : <span aria-hidden className="cpk-kb-noimg">🥤</span>}
                <span className="cpk-kb-ring" aria-hidden />
                <KanbanSparks index={i} />
                <span className="cpk-kb-name"><span>{perkItemName(item, locale)}</span></span>
              </button>
            ))}
          </div>
          <div className="cpk-kb-panel cpk-kb-more">
            <button type="button" data-testid="counter-perk-omakase" className="cpk-kb-omk" onClick={() => onChoose('OMAKASE')}>
              {t('counterTablet.perk.omakase')}
            </button>
            <button type="button" data-testid="counter-perk-decline" className="cpk-kb-dcl" onClick={() => onChoose('DECLINED')}>
              {t('counterTablet.perk.decline')}
            </button>
          </div>
          <div className="cpk-kb-panel cpk-kb-timer" aria-hidden>
            <i key={flow.since} style={{ animationDuration: `${perkPickTimeoutMs(tray)}ms` }} />
          </div>
        </>
      )}
      {phase === 'confirm' && (
        <>
          <div className="cpk-kb-panel cpk-kb-ok" data-testid="counter-perk-confirm">
            <div className="cpk-kb-okcard" data-selected="true">
              {chosen?.photo ? <img src={chosen.photo} alt="" draggable={false} />
                : chosen ? <span aria-hidden>🥤</span>
                  : <span>{flow.choice === 'OMAKASE' ? t('counterTablet.perk.omakase') : '✓'}</span>}
            </div>
            <p className="cpk-kb-okt">{t('counterTablet.perk.okTitle')}</p>
            <p className="cpk-kb-oks">{perkConfirmText(flow, tray, pay, locale, t)}</p>
          </div>
          {/* 頁が出た時から左上に置く（裁定 111）。待たずに明細へ・7 秒の自動も残る */}
          <button type="button" data-testid="counter-perk-back" className="cpk-kb-back" onClick={onBack}>
            ‹ {t(backLabelKey)}
          </button>
        </>
      )}
    </div>
  );
}

type Translate = ReturnType<typeof useI18n>['t'];

function perkConfirmText(flow: PerkFlow, tray: PerkTray, pay: CounterDrinkPay, locale: string, t: Translate): string {
  const chosen = perkChosenItem(flow, tray);
  const cash = pay === 'CASH';
  if (flow.choice === 'DECLINED') return t(cash ? 'counterTablet.perk.okDeclinedCash' : 'counterTablet.perk.okDeclinedSlip');
  const name = chosen ? perkItemName(chosen, locale)
    : t(tray.allDrink ? 'counterTablet.perk.someDrink' : 'counterTablet.perk.someItem');
  return t(cash ? 'counterTablet.perk.okWithCash' : 'counterTablet.perk.okWithSlip', { name });
}

/** 選んだ後の文（帯と拆単の頁の格で同じ言葉） */
function perkBandWords(flow: PerkFlow, tray: PerkTray, pay: CounterDrinkPay, locale: string, t: Translate) {
  const kind = perkBandKind(flow, tray);
  const chosen = perkChosenItem(flow, tray);
  const cash = pay === 'CASH';
  const timeout = kind === 'timeoutDrink' || kind === 'timeoutItem';
  const title = kind === 'item' && chosen ? t('counterTablet.perk.bandItem', { name: perkItemName(chosen, locale) })
    : kind === 'omakase' ? t(tray.allDrink ? 'counterTablet.perk.bandOmakaseDrink' : 'counterTablet.perk.bandOmakaseItem')
      : kind === 'declined' ? t(cash ? 'counterTablet.perk.bandDeclinedCash' : 'counterTablet.perk.bandDeclinedSlip')
        : t(kind === 'timeoutDrink' ? 'counterTablet.perk.bandTimeoutDrink' : 'counterTablet.perk.bandTimeoutItem');
  const sub = timeout ? t('counterTablet.perk.bandTimeoutSub')
    : kind === 'declined' ? null
      : t(cash ? 'counterTablet.perk.bandWithCash' : 'counterTablet.perk.bandWithSlip');
  return { kind, chosen, timeout, title, sub };
}

/** 拆単の頁の第 1 格（選んだ物と「変更」。帯と同じ言葉・高さは格が持つ） */
export function CounterPerkCell({ flow, tray, pay, onReopen }: CounterPerkView) {
  const { t, locale } = useI18n();
  const { kind, chosen, title, sub } = perkBandWords(flow, tray, pay, locale, t);
  return (
    <div role="status" aria-live="polite" data-testid="counter-split-drink-perk" data-perk-band={kind}
         className="relative flex h-full min-h-0 w-full items-center gap-3 overflow-hidden rounded-2xl bg-white p-3 ring-1 ring-[#e6c27a]">
      <span className="flex h-full max-h-[120px] w-[88px] flex-none items-center justify-center overflow-hidden rounded-xl bg-[#1d1710]">
        {chosen ? <PerkPhoto item={chosen} className="h-full w-full" />
          : <span aria-hidden className="text-3xl">{kind === 'declined' ? '🙇' : tray.allDrink ? '🥤' : '🎁'}</span>}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <b className="block text-[22px] leading-snug text-slate-900" data-testid="counter-split-drink-perk-text">{title}</b>
        {sub && <small className="block text-[15px] text-slate-500">{sub}</small>}
      </span>
      <button type="button" data-testid="counter-split-drink-perk-change" onClick={onReopen}
              className="min-h-[48px] flex-none rounded-full border-[1.5px] border-[#9cc3f5] px-4 text-base font-bold text-[#0071e3]">
        {t('counterTablet.perk.change')}
      </button>
    </div>
  );
}

export function CounterPerkBand({ flow, tray, pay, onReopen }: CounterPerkView) {
  const { t, locale } = useI18n();
  const { kind, chosen, timeout, title, sub } = perkBandWords(flow, tray, pay, locale, t);
  const body = (
    <>
      <span className="flex h-full w-[72px] flex-none items-center justify-center overflow-hidden rounded-xl bg-[#1d1710]">
        {chosen ? <PerkPhoto item={chosen} className="h-full w-full" />
          : <span aria-hidden className="text-3xl">{kind === 'declined' ? '🙇' : tray.allDrink ? '🥤' : '🎁'}</span>}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <b className="block text-[22px] leading-snug text-slate-900" data-testid="counter-perk-band-text">{title}</b>
        {sub && <small className="block text-[15px] text-slate-500">{sub}</small>}
      </span>
      <span className="absolute right-3 top-2 text-sm font-semibold text-emerald-700" data-testid="counter-details-confirmed">
        ✓ {t('counterTablet.details.confirmed')}
      </span>
    </>
  );
  const frame = 'relative flex w-full items-center gap-4 overflow-hidden rounded-2xl bg-white py-2 pl-2 pr-4 ring-1 ring-[#e6c27a]';
  /* 時間切れの帯は帯ごと押して盆へ戻る・選んだ後は右の「変更」 */
  return timeout ? (
    <button type="button" data-testid="counter-perk-band" data-perk-band={kind} onClick={onReopen}
            className={frame} style={{ height: COUNTER_DRINK_BAND_HEIGHT }}>
      {body}
    </button>
  ) : (
    <div role="status" aria-live="polite" data-testid="counter-perk-band" data-perk-band={kind}
         className={frame} style={{ height: COUNTER_DRINK_BAND_HEIGHT }}>
      {body}
      <button type="button" data-testid="counter-perk-band-change" onClick={onReopen}
              className="mt-5 min-h-[48px] flex-none rounded-full border-[1.5px] border-[#9cc3f5] px-5 text-base font-bold text-[#0071e3]">
        {t('counterTablet.perk.change')}
      </button>
    </div>
  );
}
