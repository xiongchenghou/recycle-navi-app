/**
 * 受付 iPad（OCR）の声は<b>同時に 1 つだけ</b>（大王 2026-10-17「声音好乱，同时有好几个声音重叠」）。
 *
 * <p>声の出どころは 2 つの部品に分かれている —— 頁ごとの案内（`counterPageVoice.ts`）・
 * 取り忘れの合図（`counterTakeBackVoice.ts`）。到着だけの挨拶は 2026-10-18 に廃止した（大王:
 * 客がいつ来るか判らない。最初の声は「実際に最初に出た頁」の声）。
 * どれも自分の {@code Audio} 要素と端末の合成音声を持ち、<b>お互いを止めなかった</b>ので、
 * 到着の声が終わる前に読み取りの声が始まる、頁の声と合図の声が重なる、が起きていた。</p>
 *
 * <p>ここは「鳴らす直前に、他の声を全部止める」1 か所。<b>後から鳴らした声が勝つ</b>
 * （客がいま見ている頁の声が残る）。各部品は鳴らす前に {@link takeCounterVoice} を呼び、
 * 録音が拒否されて合成音声へ落ちるときは {@link isCounterVoiceCurrent} で
 * 「まだ自分の番か」を確かめる —— 古い頁の拒否が、新しい頁の声の上で喋り出さないように。</p>
 */

import { noteCounterVoiceTaken } from './counterVoiceTelemetry';

const elements = new Set<HTMLAudioElement>();
/** 錠外しの空鳴らし（muted）の最中の要素。本物の声が鳴り始めたら外す */
const unlocking = new Set<HTMLAudioElement>();
const unlocked = new WeakSet<HTMLAudioElement>();
let shared: HTMLAudioElement | null = null;
let current = 0;

/**
 * 🔴 <b>開口前の間</b>（大王 2026-11-11 問答卡で第 2 歩「播放手感」を承認・11-12「两个一起做，加保护」）。
 * 録音は頭の無音を削ってあるので、頁が出た瞬間に声が飛び出す。0.3 秒置いて言い始める。
 * 間のあいだに次の声・静音・頁を出た が来れば、番（{@link isCounterVoiceCurrent}）が進んで鳴らずに終わる。
 */
export const COUNTER_VOICE_LEAD_MS = 300;

/**
 * 🔴 <b>切るときの淡出</b>（同上）。次の声・静音・頁を出たで切るとき、0.2 秒で消してから止める
 * （一刀で切ると語の途中で「ブツッ」と鳴る）。開口前の間（0.3 秒）より短いので、新しい声とは重ならない。
 */
export const COUNTER_VOICE_FADE_MS = 200;

/** この端末で録音の声が一度でも聞こえたか（錠外しの空鳴らしは数えない） */
let heardAny = false;
/** 開口前の間に居る声 */
let lead: { token: number; until: number } | null = null;

/** 声の要素を登録する（作った時点で 1 回）。登録した要素は他の声が鳴るときに止められる */
export function registerCounterVoiceElement(el: HTMLAudioElement): HTMLAudioElement {
  elements.add(el);
  try {
    if (typeof el.addEventListener === 'function') {
      el.addEventListener('playing', () => { if (!el.muted) heardAny = true; });
    }
  } catch { /* 聞こえたかを数えられない要素は、間を置かずに鳴らす（今までどおり） */ }
  return el;
}

/**
 * これから言う声の前に置く間（ミリ秒）。
 * <b>まだ一度も声が聞こえていない間は 0</b> —— 最初の声は客が触ったその手勢の中で鳴ることがあり、
 * iOS ではそこで鳴らすのが錠を確かに外す最後の機会なので、遅らせて手勢の外へ出さない。
 */
export function counterVoiceLeadMs(): number {
  return heardAny ? COUNTER_VOICE_LEAD_MS : 0;
}

/**
 * 🔴 <b>iPad で淡出するための 2 個目の要素</b>（網頁の音声接口へ通した物）。
 *
 * <p>iOS Safari は {@code volume} を書かせない（下の錠外しの注記）ので、音量を下げて消すことができない。
 * 淡出するには要素を {@code AudioContext} の増幅器へ通すしかない。ただしそれには 2 つの落とし穴がある:</p>
 * <ul>
 *   <li>端末の静音モードのとき、網頁の音声は<b>黙って</b>消える（要素だけなら鳴る）——
 *       {@code navigator.audioSession.type = 'playback'} で「媒体の再生」として扱わせる。この口が無い端末では通さない</li>
 *   <li>{@code AudioContext} が止まっている（画面を消した・他の音に割り込まれた）と、通した要素も<b>無音</b>になり、
 *       一度通した要素は元へ戻せない —— だから<b>通さない元の要素（{@code shared}）を残し</b>、
 *       鳴らす瞬間に音声接口が動いていなければ元の要素で鳴らす（今までどおり・淡出なし）</li>
 * </ul>
 * <p>音量が書ける端末（PC・Android）は音声接口を使わず、元の要素の {@code volume} で淡出する。</p>
 */
interface RoutedVoice {
  el: HTMLAudioElement;
  ctx: AudioContext;
  gain: GainNode;
}
let routed: RoutedVoice | null = null;
let routeTried = false;
const volumeWritable = new WeakMap<HTMLAudioElement, boolean>();
const fading = new Map<HTMLAudioElement, ReturnType<typeof setTimeout>>();

/** {@code volume} を書けるか（iOS は代入を無視し、読むと 1）。要素ごとに 1 回だけ量る */
function canWriteVolume(el: HTMLAudioElement): boolean {
  const known = volumeWritable.get(el);
  if (known != null) return known;
  let ok = false;
  try {
    const before = el.volume;
    el.volume = 0.5;
    ok = el.volume === 0.5;
    el.volume = before;
  } catch { ok = false; }
  volumeWritable.set(el, ok);
  return ok;
}

type AudioSessionLike = { type?: string };
type AudioCtor = new () => AudioContext;

/** 音量が書けない端末（iOS）だけ、網頁の音声接口へ通した 2 個目の要素を作る。客が触った手勢の中で呼ぶ */
function setUpRoutedVoice(base: HTMLAudioElement): void {
  if (routeTried) return;
  routeTried = true;
  try {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    if (canWriteVolume(base)) return;   // 音量で淡出できる端末は通さない
    const session = (navigator as unknown as { audioSession?: AudioSessionLike }).audioSession;
    if (!session) return;               // 静音モードで黙って消える端末には通さない
    const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
    const AC = w.AudioContext ?? w.webkitAudioContext;
    if (!AC) return;
    session.type = 'playback';
    if (session.type !== 'playback') return;
    const ctx = new AC();
    const el = new Audio(base.getAttribute?.('src') ?? base.src);
    const source = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    source.connect(gain);
    gain.connect(ctx.destination);
    void ctx.resume?.()?.catch?.(() => { /* 次の一触で */ });
    registerCounterVoiceElement(el);
    routed = { el, ctx, gain };
    // 止まった音声接口は人の操作の中でしか動き直さない。動いていない間は元の要素で鳴らす
    window.addEventListener('pointerdown', () => {
      try { if (ctx.state !== 'running') void ctx.resume().catch(() => { /* 次の一触で */ }); } catch { /* 元の要素で鳴る */ }
    }, { capture: true, passive: true });
  } catch {
    routed = null;   // 通せなければ元の要素だけで鳴らす（今までどおり）
  }
}

/** 通した要素がいま使えるか（音声接口が動いていて、錠も外れている） */
function routedReady(): RoutedVoice | null {
  const r = routed;
  if (!r) return null;
  try {
    return r.ctx.state === 'running' && unlocked.has(r.el) ? r : null;
  } catch {
    return null;
  }
}

/**
 * 🔴 退路: 音声接口へ通した要素で鳴らせなかった（再生の拒否・解码の失敗・投げた）とき、通すのを止める。
 * 以後この受付端末は元の要素だけで鳴らす（今までどおりの直放・淡出なし）。
 * {@code el} が通した要素なら true（呼び手は元の要素で同じ声を鳴らし直す）、元の要素なら false。
 */
export function abandonCounterVoiceRoute(el: HTMLAudioElement | null | undefined): boolean {
  const r = routed;
  if (!r || !el || el !== r.el) return false;
  routed = null;
  routeTried = true;   // 作り直さない
  fading.delete(el);
  try { el.pause(); } catch { /* 止められない要素は放っておく */ }
  return true;
}

function cancelFade(el: HTMLAudioElement): void {
  const t = fading.get(el);
  if (t != null) clearTimeout(t);
  fading.delete(el);
  if (routed && el === routed.el) {
    try {
      const g = routed.gain.gain;
      g.cancelScheduledValues(0);
      g.value = 1;
    } catch { /* 増幅器に触れなければ次に鳴らすときに戻す */ }
  }
}

/** 声を止める。聞こえている最中なら 0.2 秒で消してから止める。淡出できない端末・聞こえていない要素はその場で止める */
function stopVoiceElement(el: HTMLAudioElement): void {
  cancelFade(el);
  const pauseNow = () => { try { el.pause(); } catch { /* 止められない要素は放っておく */ } };
  // 鳴っているか分からない要素（paused を持たない）・黙った要素は、今までどおりその場で止める
  if (el.paused !== false || el.muted) { pauseNow(); return; }
  const r = routed && el === routed.el ? routed : null;
  if (r) {
    try {
      if (r.ctx.state !== 'running') { pauseNow(); return; }
      const g = r.gain.gain;
      const t = r.ctx.currentTime;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + COUNTER_VOICE_FADE_MS / 1000);
    } catch { pauseNow(); return; }
    fading.set(el, setTimeout(() => {
      fading.delete(el);
      pauseNow();
      try { r.gain.gain.cancelScheduledValues(0); r.gain.gain.value = 1; } catch { /* 次に鳴らすときに戻す */ }
    }, COUNTER_VOICE_FADE_MS));
    return;
  }
  if (!canWriteVolume(el)) { pauseNow(); return; }
  const steps = 8;
  const from = el.volume;
  let i = 0;
  const tick = () => {
    i += 1;
    if (i >= steps) {
      fading.delete(el);
      pauseNow();
      try { el.volume = 1; } catch { /* 次に鳴らすときに戻す */ }
      return;
    }
    try { el.volume = Math.max(0, from * (1 - i / steps)); } catch { /* 下げられなければそのまま止める */ }
    fading.set(el, setTimeout(tick, COUNTER_VOICE_FADE_MS / steps));
  };
  fading.set(el, setTimeout(tick, COUNTER_VOICE_FADE_MS / steps));
}

/**
 * 🔴 <b>OCR の録音はすべてこの 1 個の要素で鳴らす</b>（頁の声も取り忘れの合図も {@code src} を差し替える）。
 *
 * <p>以前は頁 1 個・取り忘れ 4 個の計 5 個を持ち、錠外しで 5 個とも鳴らしていた。
 * iOS の錠は要素ごとなので、要素が 1 個なら錠外しも 1 回で済み、
 * 2 本の録音が同時に鳴ることは<b>形の上で起こり得ない</b>（2026-10-18 本番で 2〜3 本重なった）。</p>
 *
 * <p>⚠️ 例外は iPad の淡出用に網頁の音声接口へ通した 2 個目（{@link setUpRoutedVoice}・2026-11-12）。
 * 鳴らすのは<b>どちらか 1 個だけ</b>で、鳴らす前に {@link takeCounterVoice} がもう 1 個を止める（淡出）。
 * 錠外しも同じ一触で 2 個とも muted で行う。音声接口が動いていなければ元の 1 個だけで鳴らす。</p>
 *
 * <p>{@code makeAudio} は試験の差し込み口（最初に作った 1 個を以後も使い回す）。</p>
 */
export function counterVoiceAudio(url: string, makeAudio?: ((url: string) => HTMLAudioElement) | null): HTMLAudioElement | null {
  if (!shared) {
    if (!makeAudio && typeof Audio === 'undefined') return null;
    shared = registerCounterVoiceElement(makeAudio ? makeAudio(url) : new Audio(url));
  }
  // iPad で淡出できる要素が動いていればそちら、動いていなければ元の要素（今までどおり）
  return routedReady()?.el ?? shared;
}

/**
 * 客が触ったその手勢の中で、要素の錠を外す（1 要素につき 1 回だけ）。
 *
 * <p>🔴 <b>{@code muted} で黙らせる。{@code volume = 0} に頼らない</b> —— iOS Safari は
 * {@code volume} の代入を<b>無視し</b>、読むと常に 1 を返す。旧版はこれで、最初の一触のたびに
 * 録音 5 本が満音量で同時に鳴り、「音量 0 なら止める」後始末も 1 と読めて<b>止めなかった</b>
 * （2026-10-18 大王「同时有 2-3组不同的配音」）。{@code volume = 0} は iOS 以外の保険として併せて書く。</p>
 */
export function unlockCounterVoiceElement(el: HTMLAudioElement): void {
  if (el === shared) {
    setUpRoutedVoice(el);
    if (routed) unlockOne(routed.el);
  }
  unlockOne(el);
}

function unlockOne(el: HTMLAudioElement): void {
  if (unlocked.has(el)) return;
  unlocked.add(el);
  try {
    el.muted = true;
    el.volume = 0;
    unlocking.add(el);
    const started = el.play();
    if (started && typeof started.then === 'function') {
      void started.then(() => endUnlockBlip(el), () => endUnlockBlip(el));
    } else {
      endUnlockBlip(el);
    }
  } catch {
    endUnlockBlip(el);
    // 錠が外せない端末でも受付は進む（声が合成音声へ落ちるだけ）
  }
}

/**
 * 錠外しの後始末。<b>本物の声がまだ鳴り始めていないときだけ</b>止めて頭出しする ——
 * 同じ一触で本物の声が鳴り始めていたら（{@link prepareAudibleCounterVoice} が印を外している）止めない。
 * 判断は印で行い、{@code volume} は読まない（iOS では常に 1）。
 */
function endUnlockBlip(el: HTMLAudioElement): void {
  if (!unlocking.has(el)) return;
  unlocking.delete(el);
  try {
    el.pause();
    el.currentTime = 0;
  } catch { /* 錠は外れている */ }
  try { el.muted = false; el.volume = 1; } catch { /* 次に鳴らすときにも戻す */ }
}

/** 本物の声を鳴らす直前に呼ぶ: 錠外しの印を外し、黙らせを解く */
export function prepareAudibleCounterVoice(el: HTMLAudioElement): void {
  cancelFade(el);
  unlocking.delete(el);
  el.muted = false;
  el.volume = 1;
}

/**
 * これから鳴らす。自分以外の録音を止め、合成音声の読み上げも取り消す。
 * 返す番号は「自分の番」の印 —— 後で {@link isCounterVoiceCurrent} に渡す。
 */
export function takeCounterVoice(owner: HTMLAudioElement | null, synth?: SpeechSynthesis | null): number {
  // 統計: まだ鳴っていた声は、ここで切られる（止める前に記す）
  noteCounterVoiceTaken();
  for (const el of elements) {
    // 錠外しの空鳴らし（muted・聞こえていない）は止めない。ここで止めると iOS の錠外しが
    // AbortError で終わる —— 後始末は endUnlockBlip に任せる
    if (el === owner || unlocking.has(el)) continue;
    stopVoiceElement(el);
  }
  const s = synth ?? (typeof window === 'undefined' ? null : window.speechSynthesis);
  try { s?.cancel(); } catch { /* 合成音声の無い端末 */ }
  current += 1;
  return current;
}

/** まだ自分の番か（後から別の声が鳴り始めていれば false） */
export function isCounterVoiceCurrent(token: number): boolean {
  return token === current;
}

/** いまの番（最後に鳴らし始めた声の印）。鳴らした後で読むと、その声の番になる */
export function currentCounterVoiceToken(): number {
  return current;
}

/**
 * いま客に声が聞こえている（または言い始める直前）か。録音・開口前の間・合成音声の 3 つを見る。
 * 終わりの知らせ（ended）に頼らない —— 止められた・切られた声でも、その時に false になる。
 * ⚠️ 読み込みで固まった録音は true のままなので、待つ側は必ず上限を持つ。
 */
export function counterVoiceSpeaking(synth?: SpeechSynthesis | null): boolean {
  if (lead && isCounterVoiceCurrent(lead.token) && Date.now() < lead.until) return true;
  for (const el of elements) {
    if (el.paused === false && !el.ended && !el.muted) return true;
  }
  const s = synth ?? (typeof window === 'undefined' ? null : window.speechSynthesis);
  try { return s?.speaking === true || s?.pending === true; } catch { return false; }
}

/** 開口前の間に入った（この間も「言っている」に数える）。番が進めば自然に無効になる */
export function noteCounterVoiceLead(token: number, ms: number): void {
  lead = { token, until: Date.now() + ms };
}

/** 試験だけが使う */
export function resetCounterVoiceBusForTest(): void {
  for (const t of fading.values()) clearTimeout(t);
  fading.clear();
  elements.clear();
  unlocking.clear();
  shared = null;
  routed = null;
  routeTried = false;
  heardAny = false;
  lead = null;
  current = 0;
}
