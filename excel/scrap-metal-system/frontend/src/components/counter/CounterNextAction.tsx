import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { TranslationKey } from '../../i18n/types';
import { useI18n } from '../../i18n/useI18n';
import {
  counterCueLevel, counterNextActionKey, counterNextActionReady,
  COUNTER_CUE_INITIAL_MS, COUNTER_CUE_STRONG_MS, COUNTER_CUE_VOICE_MS,
  type CounterCueLevel, type CounterPrimaryReason,
} from '../../utils/counterNextAction';
import '../../styles/counter-next-action.css';

interface CueScope {
  key: string;
  blocked: boolean;
  focused: Element | null;
  hidden: boolean;
  onCueVoice?: (target: string) => void;
}
const Context = createContext<CueScope | null>(null);
const EDITOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** 既存の画面の状態を読むだけ。合図は入力・文書送信を一切行わない。 */
export function CounterNextActionScope({ scopeKey, blocked, rootRef, onCueVoice, children }: {
  scopeKey: string;
  blocked: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  /**
   * 久しく押されないときの穏やかな声（大王 2026-10-28 草稿 v10「こちらを押してください」）を鳴らす口。
   * 釦 1 つにつき押せる間 1 回だけ呼ぶ。録音・語の鍵は OCR配音 が用意する —— 渡されなければ黙る。
   */
  onCueVoice?: (target: string) => void;
  children: ReactNode;
}) {
  const [focused, setFocused] = useState<Element | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let live = true;
    const syncFocus = () => {
      if (!live) return;
      const el = document.activeElement;
      setFocused(el && root.contains(el) && el.matches(EDITOR) ? el : null);
    };
    const afterBlur = () => queueMicrotask(syncFocus);
    const syncVisibility = () => setHidden(document.visibilityState === 'hidden');
    root.addEventListener('focusin', syncFocus);
    root.addEventListener('focusout', afterBlur);
    document.addEventListener('visibilitychange', syncVisibility);
    syncFocus();
    syncVisibility();
    return () => {
      live = false;
      root.removeEventListener('focusin', syncFocus);
      root.removeEventListener('focusout', afterBlur);
      document.removeEventListener('visibilitychange', syncVisibility);
    };
  }, [rootRef, scopeKey]);
  return <Context.Provider value={{ key: scopeKey, blocked, focused, hidden, onCueVoice }}>{children}</Context.Provider>;
}

/*
 * 手の絵: Phosphor Icons「hand-tap」(light) — MIT License, Copyright (c) 2020 Phosphor Icons.
 * https://github.com/phosphor-icons/core 。白い手のひら（duotone の地の形）＋細い輪郭（light）の 2 枚重ね。
 * 依存を足さず形だけ写す（大王 2026-10-11 動効 2「精致手势」・草稿 FxGesture.dc.html）。
 */
export const HAND_FILL = 'M216,148v36c0,24-8,40-8,40H72L42.68,174a20,20,0,0,1,34.64-20L96,184V76a20,20,0,0,1,40,0v56a20,20,0,0,1,40,0v16a20,20,0,0,1,40,0Z';
export const HAND_LINE = 'M58,76a58,58,0,0,1,116,0,6,6,0,0,1-12,0,46,46,0,0,0-92,0,6,6,0,0,1-12,0Zm138,46a25.87,25.87,0,0,0-14.59,4.49A26,26,0,0,0,142,110.1V76a26,26,0,0,0-52,0v87l-7.53-12.1a26,26,0,0,0-45,26.13l29.32,50A6,6,0,0,0,77.16,221L47.87,171a14,14,0,0,1,24.25-14,1,1,0,0,0,.1.17l18.68,30A6,6,0,0,0,102,184V76a14,14,0,0,1,28,0v68a6,6,0,0,0,12,0V132a14,14,0,0,1,28,0v20a6,6,0,0,0,12,0v-4a14,14,0,0,1,28,0v36c0,22.13-7.3,37.18-7.37,37.32a6,6,0,0,0,2.69,8A5.83,5.83,0,0,0,208,230a6,6,0,0,0,5.38-3.32c.35-.7,8.63-17.55,8.63-42.68V148A26,26,0,0,0,196,122Z';

/**
 * 釦の字のすぐ右で「押す」手と、指先の波紋。字を隠さない位置（字の右端から少し先）を指で押す。
 * 🔴 文字を持たない（aria-hidden・SVG だけ）—— 釦の textContent は変わらない。
 * 出す・動かすは CSS（`[data-cue-motion="on"]` の内側だけ）。合図の外では display:none。
 */
export function CounterTapHand() {
  return <span className="counter-tap" aria-hidden="true">
    <span className="counter-tap__ripple" />
    <svg className="counter-tap__hand" viewBox="0 0 256 256" focusable="false">
      <path fill="#ffffff" d={HAND_FILL} />
      <path fill="#1d1d1f" d={HAND_LINE} />
    </svg>
  </span>;
}

/** 釦の字を包み、手の位置の基準にする（字の右端）。自前の釦（手書きの「採用」等）もこれで包む */
export function CounterTapLabel({ children }: { children: ReactNode }) {
  return <span className="counter-tap-label">{children}<CounterTapHand /></span>;
}

export function CounterNextAction({ target, disabled = false, paused = false, labelKey, reason = null, cue = true, hintPlacement = 'above', reasonFlash = false, children }: {
  target: string;
  disabled?: boolean;
  paused?: boolean;
  /** 釦の文字が場面で変わる頁（v3.2: 氏名が空なら「お名前を書く」）。合図は釦と同じ言葉で言う */
  labelKey?: TranslationKey;
  /** 押せないときに釦の上の 1 行で言う理由（1 行の席を持つ釦だけ）。押せるときは使わない */
  reason?: CounterPrimaryReason | null;
  /** false＝客に押させたくない釦（破壊的な確かめ・とばす）。合図を付けない */
  cue?: boolean;
  /** 案内の 1 行の出す場所。既定は釦の上の席。'toolrow'＝釦の席を取らず、釦の行のすぐ上（署名頁の道具の行の右半）へ浮かす（署名頁だけ・CSS が位置を持つ） */
  hintPlacement?: 'above' | 'toolrow';
  /** 灰の釦を押された直後（3-13）。理由の行を 1 秒だけ濃い色にする（色だけ・席の高さは変えない） */
  reasonFlash?: boolean;
  children: ReactNode;
}) {
  const scope = useContext(Context);
  const { t, locale } = useI18n();
  const [handled, setHandled] = useState(false);
  const [level, setLevel] = useState<CounterCueLevel>('off');
  const voiceRef = useRef(scope?.onCueVoice);
  useEffect(() => { voiceRef.current = scope?.onCueVoice; });
  const [editing, setEditing] = useState(false);
  const actionKey = counterNextActionKey(target);
  const focused = scope?.focused;
  // 閉じた入力欄はDOM反映後に確認する。削除時にfocusoutが来ない端末でも再開する。
  useLayoutEffect(() => { setEditing(Boolean(focused?.isConnected)); }, [focused, children]);
  const blocked = Boolean(scope?.blocked || paused);
  const ready = counterNextActionReady({ cue, scoped: scope !== null, blocked,
    disabled, editing, hidden: Boolean(scope?.hidden), handled });

  useEffect(() => { setHandled(false); }, [scope?.key, blocked, disabled, locale, target]);
  /* 🔴 手は押せるようになって 1 秒で出し、押されるか条件が崩れるまで<b>同じ間隔で繰り返す</b>
     （動効 2・2.8 秒で 1 巡。手が消えて間を置くので「一直在跳」にはならない）。
     久しく押されなければ段階で強める（大王 2026-10-28 草稿 v10・全客同じ・押せるようになってから）: 1 秒 三層 → 8 秒 光の輪を強く → 16 秒 声 1 回。
     時間が経っても釦は押さない —— 合図は見た目と声だけ。 */
  useEffect(() => {
    setLevel('off');
    if (!ready) return;
    const timers = [
      setTimeout(() => setLevel(counterCueLevel(COUNTER_CUE_INITIAL_MS)), COUNTER_CUE_INITIAL_MS),
      setTimeout(() => setLevel(counterCueLevel(COUNTER_CUE_STRONG_MS)), COUNTER_CUE_STRONG_MS),
      setTimeout(() => voiceRef.current?.(target), COUNTER_CUE_VOICE_MS),
    ];
    return () => timers.forEach(clearTimeout);
  }, [ready, scope?.key, locale, target]);

  // 受付画面の外・押させない釦は元の釦をそのまま返す。
  if (!scope || !cue) return children;
  const shownReason = !ready && disabled && reason && actionKey ? reason : null;
  return <div className="counter-next-action" data-next-action={target}
    data-cue-hint={actionKey ? 'true' : 'false'}
    data-hint-placement={hintPlacement === 'toolrow' ? 'toolrow' : undefined}
    data-cue-active={ready ? 'true' : 'false'} data-cue-motion={ready && level !== 'off' ? 'on' : 'off'}
    data-cue-level={ready ? level : 'off'}
    data-cue-reason={shownReason?.tone}
    data-cue-flash={shownReason && reasonFlash ? 'on' : undefined}
    onClickCapture={event => {
      if (!disabled && event.target instanceof Element
        && event.target.closest('button')?.getAttribute('data-testid') === target) setHandled(true);
    }}>
    {/* 席を常に取る（1 行を持つ釦だけ）。合図が消えたときに釦を飛ばさず、画布の上にも重ねない。 */}
    {actionKey && <p data-no-jump="reserved" className="counter-next-action__hint" lang={locale} aria-live="polite" aria-atomic="true"
      aria-hidden={!ready && !shownReason}>
      <span>{shownReason ? t(shownReason.key, shownReason.params) : t('counterTablet.nextAction.press', { action: t(labelKey ?? actionKey) })}</span>
    </p>}
    {children}
  </div>;
}
