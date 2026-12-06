import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';
import type { Locale, TranslationKey } from '../../i18n/types';
import { trackCounterUx } from '../../hooks/useCounterUx';
import {
  SLOT_SYMBOLS, SLOT_TIMING, markSlotPlayed, slotAlreadyPlayed, slotIsReach, slotResultCue, slotResultText, slotSfxCue,
  slotStopPosition, slotTargets, slotTimeline,
  type SlotCue, type SlotResult, type SlotSfxKind, type SlotSymbol, type SlotTier, type SlotVisitRecordView,
} from '../../utils/counterSlot';
import { slotHoldEndMs, slotSignLen, slotVoiceOnEnter } from '../../utils/counterSlotStage';
import { slotSfx, unlockCounterSlotSfx } from '../../utils/counterSlotSfx';
import '../../styles/counter-slot-stage.css';

const BASE = '/counter-slot/full/';
const STAGE_W = 1024;
const STAGE_H = 768;
/** 舞台の下の余り。1024×744 では底 24px を切って全幅で見せる（草稿の倍率） */
const MIN_VISIBLE_H = 744;
const REELS = [{ x: 288, w: 130 }, { x: 449, w: 128 }, { x: 609, w: 129 }];
const RY = 257;
const RH = 240;
const RCX = 377;
const PX = 838;
const PY = 497;
const LEN = 245;
const TILT = 47;
/** 手で引いて、ここまで来たら発射 */
const FIRE_K = 0.62;
const DRAG_RANGE = 420;
const DEMO_CYCLE_MS = 2800;
/** 抽けなかったとき、レバーが戻るのを見せてから言い直す */
const RETRY_AFTER_MS = 650;
const BULBS = [[436, 112], [526, 98], [616, 92], [706, 86], [796, 84], [884, 84], [972, 86], [1062, 92], [1150, 100], [1238, 112], [1270, 188], [1270, 276], [402, 276], [402, 188]];
const LANGS: Array<{ value: Locale; label: string }> = [
  { value: 'ja-JP', label: '日本語' }, { value: 'en-US', label: 'EN' }, { value: 'zh-CN', label: '中文' },
];

type Phase = 'ready' | 'pull' | 'spin' | 'reach' | 'done';
interface Reel { pos: number; v: number; linear: number; from: number; to: number; t0: number; dur: number; quad: boolean; bounceT: number; bounce: number }
interface Coin { x: number; y: number; vx: number; vy: number; a: number; va: number; r: number }
interface LeverAnim { t0: number; d: number; from: number; to: number; e?: (k: number) => number; next?: LeverAnim }

const newReel = (pos: number): Reel => ({ pos, v: 0, linear: 0, from: 0, to: 0, t0: 0, dur: 0, quad: false, bounceT: 0, bounce: 0 });
const truckText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function hiDpi(canvas: HTMLCanvasElement | null, w: number, h: number): CanvasRenderingContext2D | null {
  if (!canvas) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  let ctx: CanvasRenderingContext2D | null = null;
  try { ctx = canvas.getContext('2d'); } catch { /* 描けない端末は絵のまま */ }
  ctx?.scale(dpr, dpr);
  return ctx;
}

const leverTheta = (k: number) => k * 2.3;
function ballAt(k: number) {
  const t = leverTheta(k);
  const p = 1 + LEN * Math.sin(t) / 700;
  return { x: PX + (TILT * Math.cos(t) + 16 * Math.sin(t)) * p, y: PY - LEN * Math.cos(t) * p, r: 25 * p, p };
}

function drawLever(c: CanvasRenderingContext2D, k: number) {
  c.clearRect(0, 0, 244, 568);
  c.save();
  c.translate(-780, -200);
  const b = ballAt(k);
  const dx = b.x - PX; const dy = b.y - PY; const L = Math.hypot(dx, dy) || 1;
  const nx = -dy / L; const ny = dx / L; const w0 = 7.5; const w1 = 5.5 * b.p;
  c.save();
  c.globalAlpha = 0.28;
  c.filter = 'blur(8px)';
  c.strokeStyle = '#000';
  c.lineWidth = 14;
  c.beginPath(); c.moveTo(PX + 10, PY + 8); c.lineTo(b.x + 12, b.y + 14); c.stroke();
  c.beginPath(); c.arc(b.x + 14, b.y + 18, b.r, 0, 7); c.fillStyle = '#000'; c.fill();
  c.restore();
  const collar = () => {
    const g = c.createRadialGradient(PX - 5, PY - 6, 2, PX, PY, 17);
    g.addColorStop(0, '#fff'); g.addColorStop(0.35, '#bcbcbc'); g.addColorStop(0.75, '#3a3a3c'); g.addColorStop(1, '#141416');
    c.fillStyle = g; c.beginPath(); c.arc(PX, PY, 16, 0, 7); c.fill();
  };
  if (k < 0.5) collar();
  const g = c.createLinearGradient(PX + nx * w0, PY + ny * w0, PX - nx * w0, PY - ny * w0);
  g.addColorStop(0, '#1c1c1e'); g.addColorStop(0.28, '#8a8a8e'); g.addColorStop(0.46, '#fff6e8'); g.addColorStop(0.6, '#a6a2a0'); g.addColorStop(1, '#1c1c1e');
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(PX + nx * w0, PY + ny * w0); c.lineTo(b.x + nx * w1, b.y + ny * w1); c.lineTo(b.x - nx * w1, b.y - ny * w1); c.lineTo(PX - nx * w0, PY - ny * w0);
  c.closePath(); c.fill();
  if (k >= 0.5) collar();
  const r = b.r;
  const bg = c.createRadialGradient(b.x - r * 0.34, b.y - r * 0.42, r * 0.06, b.x, b.y, r);
  bg.addColorStop(0, '#ff9d8c'); bg.addColorStop(0.3, '#ee2c24'); bg.addColorStop(0.78, '#a10e0e'); bg.addColorStop(1, '#4c0505');
  c.fillStyle = bg; c.beginPath(); c.arc(b.x, b.y, r, 0, 7); c.fill();
  c.fillStyle = 'rgba(255,255,255,.85)'; c.beginPath(); c.ellipse(b.x - r * 0.36, b.y - r * 0.46, r * 0.2, r * 0.12, -0.6, 0, 7); c.fill();
  c.strokeStyle = 'rgba(255,190,120,.35)'; c.lineWidth = 1.5; c.beginPath(); c.arc(b.x, b.y, r * 0.86, 0.5, 1.9); c.stroke();
  c.restore();
}

function drawReels(c: CanvasRenderingContext2D, reels: Reel[], icons: Record<string, HTMLImageElement>, reachOn: boolean, now: number) {
  c.clearRect(0, 0, 480, 256);
  const N = SLOT_SYMBOLS.length;
  REELS.forEach((R, ci) => {
    const r = reels[ci];
    const x = R.x - 280; const y = RY - 250; const w = R.w; const h = RH; const cx = x + w / 2; const cy = RCX - 250;
    c.save();
    c.beginPath(); c.roundRect(x, y, w, h, 5); c.clip();
    const bgd = c.createLinearGradient(0, y, 0, y + h);
    bgd.addColorStop(0, '#3d3a33'); bgd.addColorStop(0.17, '#c9c3b3'); bgd.addColorStop(0.5, '#fbf8ef'); bgd.addColorStop(0.83, '#c9c3b3'); bgd.addColorStop(1, '#3d3a33');
    c.fillStyle = bgd; c.fillRect(x, y, w, h);
    const ghosts = r.v > 5 ? 3 : 1; const R0 = 132; const D = 0.74; const SZ = 110;
    for (let s = 0; s < ghosts; s++) {
      const pos = r.pos + r.bounce + (ghosts > 1 ? (s - 1) * 0.11 : 0);
      c.globalAlpha = ghosts > 1 ? 0.42 : 1;
      const base = Math.floor(pos);
      for (let j = base - 2; j <= base + 3; j++) {
        const phi = (j - pos) * D;
        if (Math.abs(phi) > 1.5) continue;
        const ic = icons[SLOT_SYMBOLS[((j % N) + N) % N]];
        if (!ic?.complete || !ic.naturalWidth) continue;
        const hh = SZ * Math.cos(phi); const yy = cy + R0 * Math.sin(phi) - hh / 2;
        c.globalCompositeOperation = 'multiply';
        c.drawImage(ic, cx - SZ / 2, yy, SZ, hh);
        c.globalCompositeOperation = 'source-over';
      }
    }
    c.globalAlpha = 1;
    const sh = c.createLinearGradient(0, y, 0, y + h);
    sh.addColorStop(0, 'rgba(0,0,0,.72)'); sh.addColorStop(0.24, 'rgba(0,0,0,0)'); sh.addColorStop(0.76, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.72)');
    c.fillStyle = sh; c.fillRect(x, y, w, h);
    const sd = c.createLinearGradient(x, 0, x + w, 0);
    sd.addColorStop(0, 'rgba(0,0,0,.26)'); sd.addColorStop(0.12, 'rgba(0,0,0,0)'); sd.addColorStop(0.88, 'rgba(0,0,0,0)'); sd.addColorStop(1, 'rgba(0,0,0,.26)');
    c.fillStyle = sd; c.fillRect(x, y, w, h);
    const gl = c.createLinearGradient(x, y, x + w * 0.8, y + h * 0.45);
    gl.addColorStop(0, 'rgba(255,255,255,.2)'); gl.addColorStop(0.4, 'rgba(255,255,255,.04)'); gl.addColorStop(0.42, 'rgba(255,255,255,0)');
    c.fillStyle = gl; c.fillRect(x, y, w, h);
    c.restore();
    if (ci === 2 && reachOn) {
      c.save();
      c.strokeStyle = '#ffc861'; c.lineWidth = 4; c.shadowColor = '#ffb020'; c.shadowBlur = 18 + 8 * Math.sin(now / 90);
      c.beginPath(); c.roundRect(x + 1, y + 1, w - 2, h - 2, 6); c.stroke();
      c.restore();
    }
  });
  c.save();
  c.strokeStyle = '#ff3b30'; c.lineWidth = 2; c.shadowColor = '#ff3b30'; c.shadowBlur = 8;
  c.beginPath(); c.moveTo(4, RCX - 250); c.lineTo(462, RCX - 250); c.stroke();
  c.restore();
}

/**
 * 全屏のスロット頁（大王 2026-11-07「照草稿全做」・D 草稿 Kxt825・裁定〔仮番〕）。
 *
 * <p>頁いっぱいに実景の機台。指でレバーを引く／機台のどこを押しても自動で引く。来店記録と「入力中」は底の細い帯へ、
 * 「前へ」と言語は角へ。🔴 結果はサーバが決める（{@code draw}）。ここは見せるだけ。抽けなければ「もう一度」＝数えない。</p>
 *
 * <p>頁の外（transform を持つ祖先）に閉じ込められないよう body へ出す。明細の頁は後ろに置いたまま。</p>
 */
export function CounterSlotStage({
  sessionId, initial, draw, onUnavailable, cueOn, onCue, record, after, onBack, onViewDetails, onBusy, pageCue, overlay,
}: {
  sessionId: string;
  initial: { tier: SlotTier; result: SlotResult } | null;
  draw: () => Promise<{ tier: SlotTier; result: SlotResult } | null>;
  /** 設定が閉じられていた・絵が読めない: 機台を外して明細の骨格へ（営業を止めない） */
  onUnavailable: () => void;
  cueOn: (cue: SlotCue) => boolean;
  onCue: (cue: SlotCue) => void;
  record: SlotVisitRecordView | null;
  /** 確定の後に戻った機台: 細い帯は「確認済み・お支払い」と「明細を見る」 */
  /** total は明細と同じ表示用の文字列（「¥12,345」・display.total）。無ければ金額を出さない */
  after: { total: string | null; drinkKey: TranslationKey | null } | null;
  onBack: (() => void) | null;
  onViewDetails: () => void;
  /** 回し始め（いつ頁を替えてよいかの時刻）／終わり（null） */
  onBusy: (until: number | null) => void;
  /** 入った時に鳴っている頁の声。あれば案内の声で切らない */
  pageCue: string | null;
  overlay?: ReactNode;
}) {
  const { t, locale, setLocale } = useI18n();
  const played = initial != null || slotAlreadyPlayed(sessionId);
  const [phase, setPhase] = useState<Phase>(initial ? 'done' : 'ready');
  const [drawn, setDrawn] = useState(initial);
  const [retry, setRetry] = useState(false);
  const [overlayOn, setOverlayOn] = useState(false);
  const [flashOn, setFlashOn] = useState(false);
  const [targets, setTargets] = useState<[SlotSymbol, SlotSymbol, SlotSymbol] | null>(() => (initial ? slotTargets(initial.result) : null));

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const reelsCv = useRef<HTMLCanvasElement | null>(null);
  const leverCv = useRef<HTMLCanvasElement | null>(null);
  const fxCv = useRef<HTMLCanvasElement | null>(null);
  const handRef = useRef<HTMLDivElement | null>(null);
  const chipRef = useRef<HTMLDivElement | null>(null);
  const hitRef = useRef<HTMLDivElement | null>(null);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const busy = useRef(false);
  const alive = useRef(true);
  const timers = useRef<number[]>([]);
  /* 既に抽いてある（頁の再読込・明細から戻った）: その絵で止めておく。もう一度回さない */
  const reels = useRef<Reel[]>(targets ? targets.map((s) => newReel(SLOT_SYMBOLS.indexOf(s))) : [newReel(0), newReel(2), newReel(4)]);
  const lever = useRef({ k: 0, drag: false, base: 0, y0: 0, moved: false, anim: null as LeverAnim | null, demoT0: 0 });
  const coins = useRef<{ list: Coin[]; on: boolean; tick: number }>({ list: [], on: false, tick: 0 });
  const propsRef = useRef({ onBusy, onCue, onUnavailable, cueOn, draw });
  propsRef.current = { onBusy, onCue, onUnavailable, cueOn, draw };
  const reduceMotion = useRef(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const at = useCallback((ms: number, fn: () => void) => { timers.current.push(window.setTimeout(fn, ms)); }, []);

  const startWin = useCallback(() => {
    setOverlayOn(true);
    if (reduceMotion.current) return;
    setFlashOn(true);
    at(620, () => setFlashOn(false));
    coins.current.on = true;
    at(1500, () => { coins.current.on = false; });
    for (let i = 0; i < 34; i++) coins.current.list.push(newCoin());
  }, [at]);

  /** 答えを受け取ってから回す。時刻は拉杆からなので、通信にかかった分だけ前へ詰める */
  const run = useCallback((r: { tier: SlotTier; result: SlotResult }, pulledAt: number) => {
    const tg = slotTargets(r.result);
    setTargets(tg);
    setDrawn(r);
    markSlotPlayed(sessionId);
    const hold = slotHoldEndMs(tg, r.result, r.tier);
    propsRef.current.onBusy(pulledAt + hold);
    const sfx = (kind: SlotSfxKind) => {
      if (propsRef.current.cueOn(slotSfxCue(kind, r.tier, r.result))) slotSfx[kind]();
    };
    const reach = slotIsReach(tg);
    const { stopMs, reachStopMs } = SLOT_TIMING;
    const stopAt = (ci: number, spins: number, dur: number, quad: boolean) => {
      const reel = reels.current[ci];
      reel.linear = 0;
      reel.from = reel.pos;
      reel.to = slotStopPosition(reel.pos, tg[ci], spins);
      reel.t0 = performance.now();
      reel.dur = dur;
      reel.quad = quad;
    };
    const elapsed = Date.now() - pulledAt;
    for (const ev of slotTimeline(tg, r.result)) {
      if (ev.type === 'lever') continue;
      at(Math.max(0, ev.at - elapsed), () => {
        switch (ev.type) {
          case 'go':
            setPhase('spin');
            stopAt(0, 4, stopMs[0], false);
            stopAt(1, 6, stopMs[1], false);
            if (reach) { reels.current[2].t0 = 0; reels.current[2].linear = 9; } else stopAt(2, 8, stopMs[2], false);
            break;
          case 'stop0':
          case 'stop1':
            sfx('stop');
            break;
          case 'reach':
            setPhase('reach');
            propsRef.current.onCue('slot_reach');
            sfx('reachOn');
            stopAt(2, 1, reachStopMs, true);
            break;
          case 'stop2':
            slotSfx.reachOff();
            sfx('stop');
            break;
          case 'result':
            setPhase('done');
            if (r.result === 'NONE') sfx('miss');
            else { sfx('win'); startWin(); }
            break;
          case 'resultCue':
            propsRef.current.onCue(slotResultCue(r.tier, r.result));
            break;
          case 'rest':
            setOverlayOn(false);
            coins.current.on = false;
            break;
        }
      });
    }
    at(Math.max(0, hold - elapsed), () => { busy.current = false; propsRef.current.onBusy(null); });
  }, [sessionId, at, startWin]);

  const fire = useCallback(() => {
    if (phaseRef.current !== 'ready' || busy.current) return;
    busy.current = true;
    unlockCounterSlotSfx();
    const L = lever.current;
    L.drag = false;
    const pulledAt = Date.now();
    setPhase('pull');
    setRetry(false);
    propsRef.current.onBusy(pulledAt + 8000);
    if (propsRef.current.cueOn('slot_start')) slotSfx.lever();
    L.anim = {
      t0: performance.now(), d: 180 * (1 - L.k) + 30, from: L.k, to: 1,
      next: { t0: 0, d: 430, from: 1, to: 0, e: (k) => 1 - Math.pow(1 - k, 3) + 0.03 * Math.sin(k * 12) * (1 - k) },
    };
    const failed = () => {
      at(Math.max(0, RETRY_AFTER_MS - (Date.now() - pulledAt)), () => {
        busy.current = false;
        setPhase('ready');
        setRetry(true);
        propsRef.current.onBusy(null);
      });
    };
    propsRef.current.draw().then((r) => {
      if (!alive.current) return;
      if (r == null) { busy.current = false; propsRef.current.onBusy(null); propsRef.current.onUnavailable(); return; }
      run(r, pulledAt);
    }).catch(() => { if (alive.current) failed(); });
  }, [at, run]);

  /* 舞台の倍率: 横いっぱい。縦が足りなければ縦に合わせて真ん中（縦長の端末でも機台が切れない） */
  useLayoutEffect(() => {
    const fit = () => {
      const root = rootRef.current; const stage = stageRef.current;
      if (!root || !stage) return;
      const W = root.clientWidth; const H = root.clientHeight;
      if (!W || !H) return;
      const s = Math.min(W / STAGE_W, H / MIN_VISIBLE_H);
      const left = Math.max(0, (W - STAGE_W * s) / 2);
      const top = Math.max(0, (H - STAGE_H * s) / 2);
      stage.style.transform = `translate(${left}px,${top}px) scale(${s})`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  /* 帧循環。手本の手・レバー・滾輪・金貨を同じ 1 本で描く */
  useEffect(() => {
    const rc = hiDpi(reelsCv.current, 480, 256);
    const lc = hiDpi(leverCv.current, 244, 568);
    const fx = hiDpi(fxCv.current, 1024, 768);
    const icons: Record<string, HTMLImageElement> = {};
    SLOT_SYMBOLS.forEach((s) => { const img = new Image(); img.src = `${BASE}i-${s}.jpg`; icons[s] = img; });
    let raf = 0;
    let last = performance.now();
    lever.current.demoT0 = last;
    const frame = (now: number) => {
      const dt = Math.min(50, now - last);
      last = now;
      const ph = phaseRef.current;
      reels.current.forEach((r, ci) => tickReel(r, ci, now, dt, ph !== 'ready' && propsRef.current.cueOn('slot_start')));
      const L = lever.current;
      const canPlay = ph === 'ready';
      let demoK: number | null = null;
      let handShown = false;
      let press = false;
      if (canPlay && now > L.demoT0 && !L.drag && !L.anim && !reduceMotion.current) {
        const u = (now - L.demoT0) % DEMO_CYCLE_MS;
        if (u < 1500) {
          handShown = true;
          demoK = u < 420 ? 0 : u < 1200 ? 0.34 * (1 - Math.pow(1 - (u - 420) / 780, 2)) : 0.34 * (1 - (u - 1200) / 300);
        }
        press = u > 360 && u < 1300;
      }
      if (L.anim) {
        const a = L.anim;
        if (!a.t0) a.t0 = now;
        const k = Math.min(1, (now - a.t0) / a.d);
        L.k = a.from + (a.to - a.from) * (a.e ? a.e(k) : k);
        if (k >= 1) L.anim = a.next ?? null;
      } else if (demoK != null) L.k = demoK;
      else if (!L.drag && L.k > 0) L.k = Math.max(0, L.k - dt * 0.004);
      const b = ballAt(L.k);
      const hand = handRef.current;
      if (hand) {
        hand.hidden = !handShown;
        hand.dataset.press = press ? '1' : '';
        if (handShown) hand.style.transform = `translate(${b.x - 20}px,${b.y - 2}px)`;
      }
      if (chipRef.current) chipRef.current.style.opacity = canPlay ? '1' : '0';
      if (lc) drawLever(lc, L.k);
      if (rc) drawReels(rc, reels.current, icons, ph === 'reach', now);
      const C = coins.current;
      if (C.on && now - C.tick > 90) { C.tick = now; for (let i = 0; i < 3; i++) C.list.push(newCoin()); }
      if (fx) drawCoins(fx, C, dt);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  /* 入った時の案内の声 */
  const enterVoice = useRef({ phase, after: after != null, pageCue });
  useEffect(() => {
    if (slotVoiceOnEnter(enterVoice.current)) propsRef.current.onCue('slot_start');
  }, []);

  /* 統計（裁定 150 と同じ名前）・外れたら全部止める */
  useEffect(() => {
    alive.current = true;
    const shownAt = Date.now();
    trackCounterUx('TAP', 'slot-shown');
    const held = timers;
    return () => {
      alive.current = false;
      held.current.forEach((id) => window.clearTimeout(id));
      held.current = [];
      slotSfx.stopAll();
      if (busy.current) { busy.current = false; propsRef.current.onBusy(null); }
      trackCounterUx('TAP', 'slot-hidden', Date.now() - shownAt);
    };
  }, []);

  const stageY = (clientY: number) => {
    const r = stageRef.current?.getBoundingClientRect();
    if (!r || !r.width) return 0;
    return (clientY - r.top) / (r.width / STAGE_W);
  };

  const tier = drawn?.tier ?? 'MID';
  const result = drawn?.result ?? 'NONE';
  const words = slotResultText(tier, result);
  const sign = phase === 'done' ? { a: t(words.title), b: t(words.sub) }
    : phase === 'reach' ? { a: t('counterTablet.slot.reach'), b: '' }
      : phase !== 'ready' ? { a: t('counterTablet.slot.stage.start'), b: '' }
        : retry ? { a: t('counterTablet.slot.stage.retry'), b: t('counterTablet.slot.stage.retrySub') }
          : { a: t('counterTablet.slot.stage.ready'), b: t('counterTablet.slot.stage.readySub') };

  const body = (
    <div ref={rootRef} className="ss-dev" data-testid="counter-slot-stage" data-phase={phase} data-overlay={overlayOn ? '1' : ''}
      data-result={phase === 'done' ? result : undefined} data-after={after ? '1' : ''} data-played={played ? '1' : ''}
      data-targets={targets?.join(',')}>
      <div ref={stageRef} className="ss-stage">
        <div className="ss-cam">
          <img className="ss-hero" alt="" draggable={false} src={`${BASE}hero.jpg`} onError={() => propsRef.current.onUnavailable()} />
          <div aria-hidden="true">
            {BULBS.map(([x, y], i) => (
              <i key={i} className="ss-bulb" style={{ left: x * 0.6154, top: y * 0.6154, ['--i' as string]: i }} />
            ))}
          </div>
          <canvas ref={reelsCv} className="ss-cv ss-reels" />
          <div className="ss-glint" aria-hidden="true"><i /></div>
          <div className="ss-sign" data-part="sign" aria-live="polite" data-len={slotSignLen(sign.a)} data-tone={phase === 'reach' ? 'reach' : ''}>
            <div className="ss-sign-a">{sign.a}</div>
            <div className="ss-sign-b">{sign.b}</div>
          </div>
          <div className="ss-dim" />
          {/* 手が利かなくても遊べる: 機台のどこを押しても自動で引く */}
          <div className="ss-tap" data-testid="counter-slot" role="button" tabIndex={0} aria-label={t('counterTablet.slot.aria')}
            onClick={fire}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(); } }} />
          <canvas ref={leverCv} className="ss-cv ss-lever" />
          <div ref={chipRef} className="ss-chip" aria-hidden="true">{t('counterTablet.slot.stage.chip')}</div>
          <div ref={hitRef} className="ss-lever-hit" data-part="lever"
            onPointerDown={(e) => {
              if (phaseRef.current !== 'ready' || busy.current) return;
              e.preventDefault();
              try { hitRef.current?.setPointerCapture(e.pointerId); } catch { /* なくても引ける */ }
              unlockCounterSlotSfx();
              const L = lever.current;
              L.drag = true; L.moved = false; L.y0 = stageY(e.clientY); L.base = L.k; L.anim = null;
            }}
            onPointerMove={(e) => {
              const L = lever.current;
              if (!L.drag) return;
              const d = stageY(e.clientY) - L.y0;
              if (Math.abs(d) > 6) L.moved = true;
              L.k = Math.max(0, Math.min(1, L.base + d / DRAG_RANGE));
              if (L.k >= FIRE_K) {
                try { hitRef.current?.releasePointerCapture(e.pointerId); } catch { /* なし */ }
                trackCounterUx('TAP', 'slot');
                fire();
              }
            }}
            onPointerUp={() => {
              const L = lever.current;
              if (!L.drag) return;
              L.drag = false;
              if (!L.moved) { trackCounterUx('TAP', 'slot'); fire(); } else L.demoT0 = performance.now() + 900;
            }}
            onPointerCancel={() => { lever.current.drag = false; }} />
          <div ref={handRef} className="ss-hand" hidden aria-hidden="true">
            <svg viewBox="0 0 256 256"><path fill="#fff" d="M216,116v36a80,80,0,0,1-80,80c-44.18,0-55.81-24-93.32-90a20,20,0,0,1,34.64-20L96,152V44a20,20,0,0,1,40,0v56a20,20,0,0,1,40,0v16a20,20,0,0,1,40,0Z" /><path fill="#0058b0" d="M196,90a25.87,25.87,0,0,0-14.59,4.49A26,26,0,0,0,142,78.1V44a26,26,0,0,0-52,0v87l-7.53-12.1a26,26,0,0,0-45,26.07l4.67,8.25c34,60,48.07,84.77,93.86,84.77a86.1,86.1,0,0,0,86-86V116A26,26,0,0,0,196,90Zm14,62a74.09,74.09,0,0,1-74,74c-38.8,0-50-19.83-83.42-78.69L47.89,139l0,0A14,14,0,0,1,53,119.88,13.87,13.87,0,0,1,60,118a14,14,0,0,1,12.15,7l.1.17,18.68,30A6,6,0,0,0,102,152V44a14,14,0,0,1,28,0v68a6,6,0,0,0,12,0V100a14,14,0,0,1,28,0v20a6,6,0,0,0,12,0v-4a14,14,0,0,1,28,0Z" /></svg>
          </div>
        </div>
        <div className="ss-win" data-part="win">
          <div className="ss-rays" />
          <canvas ref={fxCv} className="ss-cv ss-fx" />
          <div className="ss-win-disc">{targets && <img alt="" src={`${BASE}i-${targets[0]}.jpg`} />}</div>
          <div className="ss-win-a">{result !== 'NONE' ? t(words.title) : ''}</div>
          <div className="ss-win-b">{result !== 'NONE' ? t(words.sub) : ''}</div>
        </div>
        <div className={`ss-flash${flashOn ? ' on' : ''}`} />
      </div>
      <div className="ss-chrome">
        {onBack && (
          <button type="button" className="ss-back" data-testid="counter-details-back" onClick={onBack}>
            ‹ <span>{t('counterTablet.slot.stage.back')}</span>
          </button>
        )}
        <div className="ss-lang" role="group" aria-label="language">
          {LANGS.map((o) => (
            <button key={o.value} type="button" aria-pressed={locale === o.value} onClick={() => setLocale(o.value)}>{o.label}</button>
          ))}
        </div>
        <div className="ss-strip" data-part="strip">
          {after ? (
            <>
              <div className="ss-st-l" data-part="strip-left">
                <b>{t('counterTablet.details.confirmed')}</b>{after.total && <> · {t('counterTablet.slot.stage.pay')} <b className="ss-num">{after.total}</b></>}
                {after.drinkKey && <> · {t(after.drinkKey)}</>}
              </div>
              <div className="ss-st-r">
                <button type="button" className="ss-link" data-testid="counter-slot-see-details" onClick={onViewDetails}>{t('counterTablet.slot.stage.seeDetails')}</button>
              </div>
            </>
          ) : (
            <>
              <div className="ss-st-l" data-part="strip-left">
                {record ? t('counterTablet.slot.stage.record', { v: record.visits, t: truckText(record.trucks), kg: Math.round(record.kg).toLocaleString('en-US') }) : ''}
              </div>
              <div className="ss-st-r"><span className="ss-dots" aria-hidden="true"><i /><i /><i /></span>{t('counterTablet.slot.stage.typing')}</div>
            </>
          )}
        </div>
      </div>
      {overlay}
    </div>
  );
  return createPortal(body, document.body);
}

function newCoin(): Coin {
  return { x: 120 + Math.random() * 780, y: -30 - Math.random() * 220, vx: (Math.random() - 0.5) * 90, vy: 120 + Math.random() * 180, a: Math.random() * 6, va: 6 + Math.random() * 9, r: 12 + Math.random() * 9 };
}

function tickReel(r: Reel, ci: number, now: number, dt: number, sound: boolean) {
  if (r.bounceT) {
    const u = now - r.bounceT;
    r.bounce = u < 240 ? 0.07 * Math.exp(-u / 70) * Math.cos(u / 24) : 0;
    if (u >= 240) r.bounceT = 0;
  }
  if (r.linear) { r.v = r.linear; r.pos += r.linear * dt / 1000; return; }
  if (!r.t0) { r.v = 0; return; }
  const k = Math.min(1, (now - r.t0) / r.dur);
  const e = r.quad ? 1 - (1 - k) * (1 - k) : 1 - Math.pow(1 - k, 3);
  const np = r.from + (r.to - r.from) * e;
  r.v = Math.abs(np - r.pos) / Math.max(dt, 1) * 1000;
  if (sound && Math.floor(np) !== Math.floor(r.pos) && (ci === 0 || k > 0.6)) slotSfx.tick();
  r.pos = np;
  if (k >= 1) { r.t0 = 0; r.v = 0; r.pos = r.to; r.bounceT = now; r.bounce = 0; }
}

function drawCoins(fx: CanvasRenderingContext2D, C: { list: Coin[] }, dt: number) {
  fx.clearRect(0, 0, 1024, 768);
  if (!C.list.length) return;
  const d = dt / 1000;
  C.list = C.list.filter((q) => q.y < 800);
  C.list.forEach((q) => {
    q.vy += 520 * d; q.x += q.vx * d; q.y += q.vy * d; q.a += q.va * d;
    const rx = Math.max(1.5, Math.abs(Math.cos(q.a)) * q.r);
    const g = fx.createLinearGradient(q.x - rx, q.y - q.r, q.x + rx, q.y + q.r);
    g.addColorStop(0, '#fff3bd'); g.addColorStop(0.45, '#f4bd3a'); g.addColorStop(1, '#8e5a0c');
    fx.fillStyle = g;
    fx.beginPath(); fx.ellipse(q.x, q.y, rx, q.r, 0, 0, 7); fx.fill();
    fx.strokeStyle = 'rgba(120,70,0,.6)'; fx.lineWidth = 1; fx.stroke();
  });
}
