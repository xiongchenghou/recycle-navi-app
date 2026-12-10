import { PERK_NEW_VIDEO_SRC } from './counterPerkNew';

/**
 * 特典の新版の案内の動画（声つき）の要素を<b>1 個だけ</b>持つ。
 *
 * <p>🔴 iOS は「人が押したその場で {@code play()} を呼んだ要素」にしか声を許さず、許しは要素ごと
 * （`counterVoiceBus.ts` の錠外しと同じ事情）。案内は「確定する」の後、通信と「お忘れ物」の声を待ってから始まるので、
 * その時に作った要素では必ず手勢の外になる。だから押される前に要素を用意し、押したその場で<b>無音のまま</b>一瞬動かして許しを取り、
 * 同じ要素を後から画面へ載せて鳴らす。許しが取れなくても案内は無音＋字幕で流れる。</p>
 */
let shared: HTMLVideoElement | null = null;
/** 許しを取るための空の再生の最中か。本物を始めたら外す（後始末が本物を止めない） */
let unlocking = false;
let unlocked = false;
/** 画面で案内を流している（この間は空の再生をしない） */
let started = false;
/** 何回目の再生か。外した・流し直した後に届いた古い拒否が、今の再生を黙らせない */
let run = 0;

/** 要素を用意する。前に読めなかった要素は作り直す（許しも取り直す） */
export function perkNewVideo(): HTMLVideoElement {
  if (shared && !shared.error) return shared;
  const el = document.createElement('video');
  el.playsInline = true;
  el.setAttribute('playsinline', '');
  el.preload = 'auto';
  el.muted = true;
  el.src = PERK_NEW_VIDEO_SRC;
  shared = el;
  unlocking = false;
  unlocked = false;
  started = false;
  return el;
}

/** 客が押したその場で呼ぶ。無音で一瞬動かして声の許しを取る（取れるまで、次に押した時にまた試す） */
export function unlockPerkNewVideo(): void {
  const el = perkNewVideo();
  if (unlocked || unlocking || started) return;
  const end = (ok: boolean) => {
    if (el !== shared) return;
    if (ok) unlocked = true;
    if (!unlocking) return;
    unlocking = false;
    try { el.pause(); el.currentTime = 0; } catch { /* 許しは取れている */ }
  };
  unlocking = true;
  try {
    el.muted = true;   // iOS は volume を書かせない。黙らせるのは muted だけ
    const p = el.play();
    if (p && typeof p.then === 'function') void p.then(() => end(true), () => end(false));
    else end(true);
  } catch { end(false); }
}

/** 案内を流す。声つきが拒まれたら無音で流す。どちらも拒まれたら false */
export async function startPerkNewVideo(el: HTMLVideoElement, muted: boolean): Promise<boolean> {
  run += 1;
  const mine = run;
  if (!started) {
    started = true;
    if (unlocking) {
      unlocking = false;
      try { el.currentTime = 0; } catch { /* 頭でなくても流す */ }
    }
  }
  el.muted = muted;
  try { await el.play(); return true; } catch { /* 下で無音 */ }
  /* 待っている間に画面から外れた（明細を見る）なら、隠れて流し直さない */
  if (mine !== run) return false;
  el.muted = true;
  try { await el.play(); return true; } catch { return false; }
}

/** 画面から外す。次に出すとき前の終わりの画が見えないよう、頭へ戻して黙らせておく */
export function releasePerkNewVideo(el: HTMLVideoElement): void {
  el.remove();
  if (!started) return;
  started = false;
  run += 1;
  try { el.pause(); el.muted = true; el.currentTime = 0; } catch { /* 次に流すときに戻す */ }
}

/** 試験だけが使う */
export function resetPerkNewVideoForTest(): void {
  shared = null;
  unlocking = false;
  unlocked = false;
  started = false;
}
