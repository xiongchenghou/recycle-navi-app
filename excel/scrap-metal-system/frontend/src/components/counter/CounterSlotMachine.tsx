import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { trackCounterUx } from '../../hooks/useCounterUx';
import {
  SLOT_SYMBOLS, SLOT_TIMING, markSlotPlayed, slotAlreadyPlayed, slotEase, slotIsReach, slotResultCue, slotResultText,
  slotSfxCue, slotStopPosition, slotTargets, slotTimeline,
  type SlotCue, type SlotSfxKind, type SlotResult, type SlotSymbol, type SlotTier,
} from '../../utils/counterSlot';
import { slotSfx, unlockCounterSlotSfx } from '../../utils/counterSlotSfx';
import '../../styles/counter-slot.css';

const BASE = '/counter-slot/';
const N = SLOT_SYMBOLS.length;
/** 帯は 5 絵 × 3 周（位置は 5 で割った余りで描くので、継ぎ目なく何周でも回る） */
const STRIP = [...SLOT_SYMBOLS, ...SLOT_SYMBOLS, ...SLOT_SYMBOLS];
/** 絵の高さ＝列の高さの 56%（試玩頁 v5） */
const SYMBOL_RATIO = 0.56;
const START: [number, number, number] = [0, 2, 4];

type Phase = 'ready' | 'spinning' | 'done';
export type SlotPhaseListener = (phase: Phase, tier: SlotTier, result: SlotResult) => void;

/**
 * 明細待ちスロット（試玩頁 v5・大王 10-31「照这个效果开发」）。明細を待つ枠の中だけに描く（裁定 111: 枠の外を動かさない）。
 *
 * <p>平時は静止図 rest.jpg（動画の 0.4 秒の 1 枚）。拉杆で同じ枠へ動画（0.4→2.6 秒を切り出したもの）を重ねて流し、
 * 終われば静止図へ戻す。動画が読めない・止まった端末は静止図のまま遊べる。滾輪と看板は程序で上に描く
 * （位置は 832×1120 に対する比・試玩頁の実測）。</p>
 *
 * <p>🔴 結果はサーバが決めて {@code result} で渡す。ここは見せるだけ。声は {@code onCue} で時刻を知らせ、
 * 鳴らすのは OCR配音の側。効果音はここで鳴らし、<b>対応する句と同開同関</b>（{@code cueOn}・utils/counterSlot の slotSfxCue）。</p>
 */
export function CounterSlotMachine({ sessionId, tier, result, cueOn, onCue, onPull, autoStart = false, displayTier, onPhase }: {
  sessionId: string | number;
  tier: SlotTier;
  result: SlotResult;
  /** その句が後台の逐句開関で開いているか（効果音もこれに従う）。省略＝全部開 */
  cueOn?: (cue: SlotCue) => boolean;
  /** 声の時刻（start／reach／結果）。鳴らすのは呼び出し側 */
  onCue?: (cue: SlotCue) => void;
  /** まだ抽いていない機械: 触られたら回さずにこれを呼ぶ（抽くのは {@link CounterSlotLive}）。tier／result は仮 */
  onPull?: () => void;
  /** 描いた直後に回し始める（拉杆の後に抽選の答えが届いて描き直した機械） */
  autoStart?: boolean;
  /** 招牌と結果の声だけこの段の言葉にする（拆単: 特典を選び終えた後の 10 万以上の外れ）。抽選の段は変えない */
  displayTier?: SlotTier;
  /** 段が変わった（拆単の頁が右の格と合図を揃える） */
  onPhase?: SlotPhaseListener;
}) {
  const { t } = useI18n();
  // 抽く前の機械は結果を持たないので「もう遊んだ」の顔にしない
  const played = !onPull && slotAlreadyPlayed(sessionId);
  const [targets] = useState<[SlotSymbol, SlotSymbol, SlotSymbol]>(() => slotTargets(result));
  const [phase, setPhase] = useState<Phase>(played ? 'done' : 'ready');
  const [pulling, setPulling] = useState(false);
  const [reachOn, setReachOn] = useState(false);
  const [win, setWin] = useState(false);
  const [videoOk, setVideoOk] = useState(true);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const reelsRef = useRef<HTMLDivElement | null>(null);
  const stripRefs = useRef<(HTMLDivElement | null)[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pos = useRef<[number, number, number]>(played
    ? [SLOT_SYMBOLS.indexOf(targets[0]), SLOT_SYMBOLS.indexOf(targets[1]), SLOT_SYMBOLS.indexOf(targets[2])]
    : [...START]);
  const timers = useRef<number[]>([]);
  const frames = useRef<number[]>([]);
  const onCueRef = useRef(onCue);
  useEffect(() => { onCueRef.current = onCue; }, [onCue]);
  const cueOnRef = useRef(cueOn);
  useEffect(() => { cueOnRef.current = cueOn; }, [cueOn]);
  const wordsTier = displayTier ?? tier;
  const wordsTierRef = useRef(wordsTier);
  useEffect(() => { wordsTierRef.current = wordsTier; }, [wordsTier]);
  const onPhaseRef = useRef(onPhase);
  useEffect(() => { onPhaseRef.current = onPhase; }, [onPhase]);
  useEffect(() => { onPhaseRef.current?.(phase, tier, result); }, [phase, tier, result]);
  /** 効果音は対応する句が開いているときだけ */
  const sfx = useCallback((kind: SlotSfxKind) => {
    if (cueOnRef.current?.(slotSfxCue(kind, tier, result)) === false) return;
    slotSfx[kind]();
  }, [tier, result]);

  /** 列 ci を位置 p へ描く */
  const place = useCallback((ci: number, p: number) => {
    const strip = stripRefs.current[ci];
    const col = strip?.parentElement;
    if (!strip || !col) return;
    const h = col.clientHeight * SYMBOL_RATIO;
    const wrapped = ((p % N) + N) % N + N;
    strip.style.transform = `translateY(${-(wrapped * h - (col.clientHeight - h) / 2)}px)`;
  }, []);

  const layout = useCallback(() => {
    const col = stripRefs.current[0]?.parentElement;
    if (reelsRef.current && col) reelsRef.current.style.setProperty('--slot-sym', `${col.clientHeight * SYMBOL_RATIO}px`);
    for (let i = 0; i < 3; i++) place(i, pos.current[i]);
  }, [place]);
  useLayoutEffect(() => {
    layout();
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(layout);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout]);

  /** 列 ci を target へ dur ミリ秒で回して止める（咔嗒: 第 1 列はずっと、2・3 列は止まり際だけ） */
  const spin = useCallback((ci: number, target: SlotSymbol, dur: number, spins: number) => {
    const from = pos.current[ci];
    const to = slotStopPosition(from, target, spins);
    const t0 = performance.now();
    let last = Math.floor(from);
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const p = from + (to - from) * slotEase(k);
      pos.current[ci] = p;
      place(ci, p);
      if (Math.floor(p) !== last) {
        last = Math.floor(p);
        if (ci === 0 || k > 0.6) sfx('tick');
      }
      if (k < 1) frames.current[ci] = requestAnimationFrame(step);
      else { pos.current[ci] = to; place(ci, to); }
    };
    frames.current[ci] = requestAnimationFrame(step);
  }, [place, sfx]);

  const restLever = useCallback(() => {
    setPulling(false);
    try { videoRef.current?.pause(); } catch { /* 静止図のまま */ }
  }, []);

  /** 回す本体。触った時と、拉杆で抽いて描き直した時（autoStart）の 2 か所から呼ぶ */
  const run = useCallback(() => {
    unlockCounterSlotSfx();
    markSlotPlayed(sessionId);
    setPhase('spinning');
    const reach = slotIsReach(targets);
    const { stopMs, reachStopMs } = SLOT_TIMING;
    const at = (ms: number, fn: () => void) => { timers.current.push(window.setTimeout(fn, ms)); };
    for (const ev of slotTimeline(targets, result)) {
      at(ev.at, () => {
        switch (ev.type) {
          case 'lever': {
            sfx('lever');
            const v = videoRef.current;
            if (v && videoOk) {
              try {
                v.currentTime = 0;
                const p = v.play();
                if (p) p.then(() => setPulling(true)).catch(() => { /* 静止図のまま回す */ });
                else setPulling(true);
              } catch { /* 静止図のまま回す */ }
            }
            break;
          }
          case 'go':
            spin(0, targets[0], stopMs[0], 4);
            spin(1, targets[1], stopMs[1], 6);
            if (!reach) spin(2, targets[2], stopMs[2], 8);
            else spin(2, targets[2], stopMs[1], 6); // 第 2 列と一緒に回り続け、リーチで止め直す
            break;
          case 'stop0':
          case 'stop1':
            sfx('stop');
            break;
          case 'reach':
            setReachOn(true);
            onCueRef.current?.('slot_reach');
            sfx('reachOn');
            cancelAnimationFrame(frames.current[2]);
            spin(2, targets[2], reachStopMs, 5);
            break;
          case 'stop2':
            slotSfx.reachOff();
            sfx('stop');
            setReachOn(false);
            break;
          case 'result':
            setPhase('done');
            if (result === 'NONE') sfx('miss');
            else { sfx('win'); setWin(true); }
            break;
          case 'resultCue':
            onCueRef.current?.(slotResultCue(wordsTierRef.current, result));
            break;
          case 'rest':
            restLever();
            setWin(false);
            break;
        }
      });
    }
    // 拉杆の動画は 2.2 秒で終わる。止まらない端末でも静止図へ戻す
    at(SLOT_TIMING.leverMs + 200, () => { try { videoRef.current?.pause(); } catch { /* なし */ } });
  }, [sessionId, targets, result, tier, spin, restLever, videoOk, sfx]);

  const start = useCallback(() => {
    if (phase !== 'ready') return;
    if (onPull) { unlockCounterSlotSfx(); onPull(); return; }
    run();
  }, [phase, onPull, run]);

  // 拉杆で抽いて描き直した機械は、もう一度触らせずにそのまま回す。
  // 🔴 起動と後始末を対にする —— StrictMode の仮の外し付けで止められても、付け直しでまた回る（ref で一回きりにすると spinning のまま固まる）
  const runRef = useRef(run);
  useEffect(() => { runRef.current = run; }, [run]);
  useEffect(() => {
    if (!autoStart) return;
    runRef.current();
    return () => {
      timers.current.forEach((id) => window.clearTimeout(id));
      frames.current.forEach((id) => cancelAnimationFrame(id));
      timers.current = [];
      frames.current = [];
      slotSfx.stopAll();
    };
  }, [autoStart]);

  // 明細が届いて外されたら、その場で全部止める（転び途中でも・規則 三）
  useEffect(() => () => {
    timers.current.forEach((id) => window.clearTimeout(id));
    frames.current.forEach((id) => cancelAnimationFrame(id));
    slotSfx.stopAll();
    try { videoRef.current?.pause(); } catch { /* なし */ }
  }, []);

  const text = phase === 'done'
    ? { title: t(slotResultText(wordsTier, result).title), sub: t(slotResultText(wordsTier, result).sub) }
    : phase === 'spinning'
      ? { title: reachOn ? t('counterTablet.slot.reach') : t('counterTablet.slot.start'), sub: '' }
      : { title: t('counterTablet.slot.start'), sub: t('counterTablet.slot.tap') };

  return (
    <div ref={rootRef} data-testid="counter-slot" data-phase={phase} data-result={phase === 'done' ? result : undefined}
      data-targets={targets.join(',')}
      role="button" tabIndex={0} aria-label={t('counterTablet.slot.aria')}
      onClick={start}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } }}
      className={`relative mx-auto h-full max-h-full max-w-full select-none ${phase === 'ready' ? 'cursor-pointer' : ''}`}
      style={{ aspectRatio: '832 / 1120', containerType: 'size' }}>
      <img src={`${BASE}rest.jpg`} alt="" draggable={false}
        className="absolute inset-0 block h-full w-full object-contain" />
      {videoOk && (
        <video ref={videoRef} src={`${BASE}lever.mp4`} muted playsInline preload="auto" aria-hidden="true"
          data-part="video"
          onError={() => { setVideoOk(false); setPulling(false); }}
          onStalled={() => setPulling(false)}
          onEnded={restLever}
          className={`absolute inset-0 block h-full w-full object-contain ${pulling ? 'opacity-100' : 'opacity-0'}`} />
      )}
      {/* 看板の灯り */}
      <div aria-hidden="true"
        className={`pointer-events-none absolute rounded-xl motion-safe:transition-shadow ${win ? 'counter-slot-glow-win' : phase === 'spinning' ? 'counter-slot-glow-spin' : ''}`}
        style={{ left: '17.4%', top: '4%', width: '56.5%', height: '22%' }} />
      {/* 看板（字の席は固定。中身だけ替わる・裁定 111） */}
      <div aria-live="polite" data-part="sign"
        className="pointer-events-none absolute flex flex-col items-center justify-center text-center font-black leading-tight text-[#5a2a00]"
        style={{ left: '24.6%', top: '9.6%', width: '42%', height: '14%' }}>
        <span className="text-[4.6cqw]">{text.title}</span>
        <span className="mt-0.5 min-h-[1.2em] text-[2.9cqw] font-bold">{text.sub}</span>
      </div>
      {/* 滾輪の窓（動画の窓をまるごと覆う） */}
      <div ref={reelsRef} data-part="reels"
        className="absolute grid grid-cols-3 overflow-hidden rounded-[10px] bg-[#111]"
        style={{ left: '26.4%', top: '33.4%', width: '39.8%', height: '20.2%', gap: '2.4%', padding: '0 1.2%' }}>
        {[0, 1, 2].map((ci) => (
          <div key={ci} data-part="col" data-col={ci} data-reach={ci === 2 && reachOn ? 'yes' : undefined}
            className={`relative overflow-hidden rounded-md bg-[#fafaf7] ${ci === 2 && reachOn ? 'outline outline-[3px] -outline-offset-[3px] outline-[#ffc861] shadow-[inset_0_0_18px_#ffc861]' : ''}`}>
            <div ref={(el) => { stripRefs.current[ci] = el; }} className="absolute inset-x-0 top-0 will-change-transform">
              {STRIP.map((s, i) => (
                <img key={i} src={`${BASE}${s}.jpg`} alt="" draggable={false}
                  className="block w-full object-contain mix-blend-multiply" style={{ height: 'var(--slot-sym, 0px)' }} />
              ))}
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(#000a,#0000_28%,#0000_72%,#000a)]" />
          </div>
        ))}
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 z-[2] h-0.5 bg-[#e0302f] shadow-[0_0_6px_#e0302f]" />
      </div>
    </div>
  );
}

/**
 * 抽選の配線（大王 2026-11-02「全面推进」）。客が拉杆を触った瞬間にサーバへ抽きに行き、答えが来たら回す。
 * 段は<b>抽く瞬間の PC の合計</b>で決まる（後端 #1235）ので、頁を開いた時ではなく触った時に抽く。
 *
 * <p>{@code initial} はこの受付がもう抽いてある（頁の再読込）ときの答え。届いていれば普通の機械として出す。
 * 抽けなかった（通信・受付の終了）は機械を待ちの顔へ戻すだけ —— もう一度触れば抽き直す（営業を止めない）。
 * 設定が閉じられていた（OFF）ときは {@code onUnavailable} で機械ごと外す。</p>
 */
export function CounterSlotLive({ sessionId, initial, draw, onUnavailable, cueOn, onCue, displayTier, onPhase }: {
  sessionId: string;
  initial: { tier: SlotTier; result: SlotResult } | null;
  draw: () => Promise<{ tier: SlotTier; result: SlotResult } | null>;
  onUnavailable?: () => void;
  cueOn?: (cue: SlotCue) => boolean;
  onCue?: (cue: SlotCue) => void;
  displayTier?: SlotTier;
  onPhase?: SlotPhaseListener;
}) {
  const [drawn, setDrawn] = useState(initial);
  const [pulled, setPulled] = useState(false);
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const shown = drawn ?? initial;
  // 統計: 機械が本当に画面へ出た・どれだけ出ていたか（status を聞いただけでは出ていない）。
  // 拉杆は根の click が控件名 slot で既に数えている
  useEffect(() => {
    const shownAt = Date.now();
    trackCounterUx('TAP', 'slot-shown');
    return () => trackCounterUx('TAP', 'slot-hidden', Date.now() - shownAt);
  }, []);

  const pull = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    draw().then((r) => {
      if (!alive.current) return;
      if (r == null) { onUnavailable?.(); return; }
      setPulled(true);
      setDrawn(r);
    }).catch(() => { /* 待ちの顔のまま。もう一度触れば抽き直す */ }).finally(() => { busy.current = false; });
  }, [draw, onUnavailable]);

  if (shown) {
    return <CounterSlotMachine key="drawn" sessionId={sessionId} tier={shown.tier} result={shown.result}
      autoStart={pulled} cueOn={cueOn} onCue={onCue} displayTier={displayTier} onPhase={onPhase} />;
  }
  return <CounterSlotMachine key="ready" sessionId={sessionId} tier="MID" result="NONE" onPull={pull}
    cueOn={cueOn} onCue={onCue} onPhase={onPhase} />;
}
