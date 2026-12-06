/**
 * 明細待ちスロットの効果音（試玩頁 v5 の SFX・大王 10-31 試聴して「好了，照这个效果开发」）。
 * 録音も購入もせず Web Audio でその場で合成する。声（配音）は OCR配音の持ち場で、ここは効果音だけ。
 *
 * <p>🔴 iOS は AudioContext を<b>人の操作の中で</b> resume しないと鳴らさない（裁定 136）。
 * {@link unlockCounterSlotSfx} を接客端末の「最初の一触」と拉杆の一触の両方で呼ぶ。
 * 鳴らせない端末（AudioContext が無い・resume が拒まれた）でも何も投げない —— 滾輪は回り、明細は止めない。</p>
 *
 * <p>門は 1 つ（{@link setCounterSlotSfxOn}）。配音と同じ値を入れる（静音は声も効果音も一緒に止める）。</p>
 */

type Ctx = AudioContext;

let ctx: Ctx | null = null;
let master: GainNode | null = null;
let on = true;
let reach: { o: OscillatorNode; l: OscillatorNode; g: GainNode } | null = null;
/** 先の時刻へ排程済みでまだ鳴り終わっていない音（当たりの小曲は 1.3 秒先まで積む）。外したときに全部止めるため */
const scheduled = new Set<AudioScheduledSourceNode>();

function track(src: AudioScheduledSourceNode): void {
  scheduled.add(src);
  src.onended = () => { scheduled.delete(src); };
}

function context(): Ctx | null {
  if (!ctx) {
    try {
      const AC = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.6;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      master = null;
      return null;
    }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => { /* 次の一触で */ });
  return ctx;
}

/** 人の操作の中で呼ぶ（iOS の錠を外す）。鳴らさない */
export function unlockCounterSlotSfx(): void {
  context();
}

/** 静音の門（配音と同じ値）。切った瞬間に、リーチの持続音も、もう排程された音（当たりの小曲など）も止める */
export function setCounterSlotSfxOn(value: boolean): void {
  on = value;
  if (!value) slotSfx.stopAll();
}

export function counterSlotSfxOn(): boolean {
  return on;
}

function live(): Ctx | null {
  return on ? context() : null;
}

function tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.3, when = 0, slide = 0): void {
  const a = live();
  if (!a || !master) return;
  try {
    const t = a.currentTime + when;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
    track(o);
  } catch { /* 鳴らなくても回す */ }
}

function noise(dur: number, vol = 0.3, when = 0, hp = 800): void {
  const a = live();
  if (!a || !master) return;
  try {
    const t = a.currentTime + when;
    const n = Math.floor(a.sampleRate * dur);
    const b = a.createBuffer(1, n, a.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = a.createBufferSource();
    const f = a.createBiquadFilter();
    const g = a.createGain();
    src.buffer = b;
    f.type = 'highpass';
    f.frequency.value = hp;
    g.gain.value = vol;
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(t);
    track(src);
  } catch { /* 鳴らなくても回す */ }
}

/** 試玩頁 v5 の SFX と同じ合成値 */
export const slotSfx = {
  /** 拉杆: ガチャガチャ（棘輪）→ 拉ききって「ガコン」 */
  lever(): void {
    for (let i = 0; i < 7; i++) noise(0.025, 0.22, i * 0.045, 2500);
    tone(90, 0.25, 'sine', 0.6, 0.33, 0.5);
    noise(0.06, 0.35, 0.33, 300);
  },
  /** 滾輪の咔嗒 */
  tick(): void {
    tone(1500, 0.018, 'square', 0.05);
  },
  /** 列が止まる「ダン」 */
  stop(): void {
    tone(160, 0.16, 'triangle', 0.5, 0, 0.6);
    noise(0.04, 0.25, 0, 1200);
  },
  /** リーチ: 第 3 列が止まるまで上がり続ける緊張音 */
  reachOn(): void {
    const a = live();
    if (!a || !master || reach) return;
    try {
      const o = a.createOscillator();
      const l = a.createOscillator();
      const lg = a.createGain();
      const g = a.createGain();
      o.type = 'sawtooth';
      o.frequency.value = 440;
      l.frequency.value = 9;
      lg.gain.value = 25;
      l.connect(lg);
      lg.connect(o.frequency);
      g.gain.setValueAtTime(0.0001, a.currentTime);
      g.gain.exponentialRampToValueAtTime(0.06, a.currentTime + 0.3);
      o.frequency.linearRampToValueAtTime(880, a.currentTime + 2.6);
      o.connect(g);
      g.connect(master);
      o.start();
      l.start();
      reach = { o, l, g };
    } catch { /* 鳴らなくても回す */ }
  },
  reachOff(): void {
    if (!reach || !ctx) { reach = null; return; }
    try {
      reach.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
      reach.o.stop(ctx.currentTime + 0.3);
      reach.l.stop(ctx.currentTime + 0.3);
    } catch { /* 止まっている */ }
    reach = null;
  },
  /** 明細が届いてスロットを外したとき: 排程済みの音もリーチも今すぐ止める（clearTimeout では止まらない） */
  stopAll(): void {
    slotSfx.reachOff();
    const now = ctx?.currentTime ?? 0;
    scheduled.forEach((src) => { try { src.stop(now); } catch { /* 止まっている */ } });
    scheduled.clear();
  },
  /** 当たりの小曲 */
  win(): void {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.22, 'square', 0.12, i * 0.11));
    tone(1568, 0.6, 'triangle', 0.15, 0.66);
  },
  /** 外れ: 下がる 2 音 */
  miss(): void {
    tone(392, 0.25, 'triangle', 0.2, 0);
    tone(294, 0.45, 'triangle', 0.2, 0.22);
  },
};

export function resetCounterSlotSfxForTest(): void {
  reach = null;
  scheduled.clear();
  on = true;
  try { void ctx?.close(); } catch { /* なし */ }
  ctx = null;
  master = null;
}
