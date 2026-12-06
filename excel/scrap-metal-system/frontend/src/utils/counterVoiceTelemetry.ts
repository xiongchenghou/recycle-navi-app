/**
 * OCR の声の行く末を統計へ流す（大王 2026-10-22「OCR 语音这一块能否跟踪分析…根据沉淀数据分析出改善点」）。
 *
 * <p>頁の統計（V159）は「どの頁に何秒いたか」は分かるが、<b>声が実際に鳴ったか</b>は分からなかった。
 * ここは声 1 回ごとに「鳴り始めた・最後まで鳴った・途中で切られた・端末に拒まれた・合成音声へ落ちた・
 * 何も鳴らなかった・会社設定で切ってあった」を 1 件ずつ記す。読めば次が分かる:</p>
 * <ul>
 *   <li>切られる率が高い句 → 客の操作のほうが速い＝句が長すぎる（短くする候補）</li>
 *   <li>拒まれた・合成音声へ落ちた → iOS の錠・録音の読み込みの不具合（端末・版ごとに）</li>
 *   <li>鳴り始めるまでの ms → 録音の読み込みが遅い句</li>
 * </ul>
 *
 * <p>🔴 <b>営業を止めない</b>: どの関数も投げない。送り先（{@link setCounterVoiceSink}）が無ければ何もしない。
 * 🔴 <b>客の資料は無い</b>: 送るのは句の名前・言語・結果・ミリ秒だけ（語彙は `counterUxVocabulary.ts` の列挙）。</p>
 *
 * <p>録音は 1 個の要素で鳴る（`counterVoiceBus.counterVoiceAudio`）ので、「いま鳴っている 1 回」を 1 つだけ持てば足りる。
 * 次の声が鳴る直前に {@link noteCounterVoiceTaken} が呼ばれ、まだ鳴っていた分を「切られた」と記す。</p>
 */
import { uxVoiceControl, type UxVoiceLang, type UxVoiceOutcome } from './counterUxVocabulary';

type Sink = (control: string, ms?: number) => void;

let sink: Sink | null = null;
let clock: () => number = () => Date.now();

interface InFlight {
  cue: string;
  lang: UxVoiceLang;
  calledAt: number;
  startedAt: number | null;
}

let inflight: InFlight | null = null;
const watched = new WeakSet<HTMLAudioElement>();

/** 統計の送り先を付け外しする（平板の頁だけが付ける）。null で外す */
export function setCounterVoiceSink(s: Sink | null): void {
  sink = s;
}

/** 声 1 回の行く末を 1 件記す。投げない */
export function reportCounterVoice(cue: string, lang: UxVoiceLang, outcome: UxVoiceOutcome, ms?: number): void {
  try {
    if (!sink) return;
    const control = uxVoiceControl(cue, lang, outcome);
    if (control) sink(control, ms);
  } catch { /* 統計は営業を止めない */ }
}

/**
 * 頁へ入った瞬間に同期で決まる結果（会社設定で切ってあった）を記す。
 * 🔴 声の hook は統計の頁 hook（`useCounterUxPage`）より先に effect が走るので、その場で送ると
 * 追跡器はまだ前の頁・前の受付を指している（p13 の off が p09 に付く）。同じ commit の effect は
 * 同期で全部走り切るので、microtask へ回せば頁を切り替えた後に届く。
 */
export function reportCounterVoiceAfterEffects(cue: string, lang: UxVoiceLang, outcome: UxVoiceOutcome): void {
  try { queueMicrotask(() => reportCounterVoice(cue, lang, outcome)); } catch { /* 統計は営業を止めない */ }
}

/** 端末の合成音声の結果（`'voice'` = 言った / `'silent'` = 言えなかった）を記す */
export function reportCounterVoiceSynth(cue: string, lang: UxVoiceLang, sound: 'voice' | 'silent' | string): void {
  reportCounterVoice(cue, lang, sound === 'voice' ? 'synth' : 'silent');
}

function finish(outcome: UxVoiceOutcome): void {
  const f = inflight;
  inflight = null;
  if (!f) return;
  const t = clock();
  reportCounterVoice(f.cue, f.lang, outcome, f.startedAt == null ? 0 : t - f.startedAt);
}

/**
 * 録音を {@code play()} する直前に呼ぶ。要素には 1 回だけ耳を付け、
 * 鳴り始め（playing）・鳴り終わり（ended）・読めない（error）をこの 1 回へ結び付ける。
 */
export function watchCounterVoicePlay(el: HTMLAudioElement, cue: string, lang: UxVoiceLang): void {
  try {
    inflight = { cue, lang, calledAt: clock(), startedAt: null };
    if (watched.has(el) || typeof el.addEventListener !== 'function') return;
    watched.add(el);
    el.addEventListener('playing', () => {
      try {
        // 錠外しの空鳴らし（muted）は数えない
        if (!inflight || inflight.startedAt != null || el.muted) return;
        inflight.startedAt = clock();
        reportCounterVoice(inflight.cue, inflight.lang, 'start', inflight.startedAt - inflight.calledAt);
      } catch { /* 統計は営業を止めない */ }
    });
    el.addEventListener('ended', () => { try { if (inflight?.startedAt != null) finish('ended'); } catch { /* 同上 */ } });
    el.addEventListener('error', () => { try { finish('error'); } catch { /* 同上 */ } });
  } catch { /* 統計は営業を止めない */ }
}

/** 端末が録音の再生を拒んだ（{@code play()} の約束が拒否された）。この後は合成音声へ落ちる */
export function noteCounterVoiceBlocked(): void {
  try { finish('blocked'); } catch { /* 統計は営業を止めない */ }
}

/**
 * 次の声が鳴る直前（`takeCounterVoice`）。まだ鳴っていた 1 回は「切られた」。
 * 🔴 送るのは microtask（{@link reportCounterVoiceAfterEffects} と同じ理由）。内側の頁（確認頁）から外側の頁（署名頁）へ移る commit では、
 * 内側の後始末が追跡器の頁を外した後に外側の声の effect が走るので、その場で送ると頁が無くて捨てられる（p10_check の cut が本番で 14 日 4 件しか残らなかった）。
 * 切られた長さはここで量る。頁は切った側の頁に付く —— どの句かは控件名が持つ。
 */
export function noteCounterVoiceTaken(): void {
  try {
    const f = inflight;
    if (!f) return;
    inflight = null;
    const ms = f.startedAt == null ? 0 : clock() - f.startedAt;
    queueMicrotask(() => reportCounterVoice(f.cue, f.lang, 'cut', ms));
  } catch { /* 統計は営業を止めない */ }
}

/** 試験だけが使う */
export function resetCounterVoiceTelemetryForTest(now?: () => number): void {
  sink = null;
  inflight = null;
  clock = now ?? (() => Date.now());
}
