import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { PerkTray, PerkTrayItem } from '../../api/counterPerks';
import {
  PERK_NEW_POSTER_SRC, PERK_NEW_SUB_IDLE_MS, PERK_NEW_VOICE_POLL_MS, PERK_NEW_VOICE_WAIT_MS, perkNewCardLook, perkNewCards, type PerkNewChoice, type PerkNewState,
} from '../../utils/counterPerkNew';
import { perkItemName } from '../../utils/counterPerkFlow';
import { counterVoiceSpeaking } from '../../utils/counterVoiceBus';
import { perkNewVideo, releasePerkNewVideo, startPerkNewVideo } from '../../utils/counterPerkNewVideo';
import { ReviewQr } from './CounterReviewAsk';
import { REVIEW_SHOWN_AFTER_MS } from '../../utils/counterReviewAsk';

/**
 * 特典ドリンク 新版の見た目だけ（大王 2026-12-09・草稿 v2 L65Kr8nUgmfBqTKuzMHghP）。判断は `utils/counterPerkNew.ts`。
 *
 * <p>署名を送った後の明細の頁に<b>全面で重ねる</b>。左 392px＝案内の動画（約 5 秒）、右＝札 3 枚（2 本＋今日は結構です）→ 選ぶと同じ所が口コミの QR へ替わる。
 * 札の位置・大きさは最初から決まっていて、選ぶ・品切れ・動画の有無で他は動かない（裁定 111）。画面に「AI」は書かない（⑬）。</p>
 */
export interface CounterPerkNewView {
  state: PerkNewState;
  tray: PerkTray;
  /** 口コミの QR（後端が FULL と答えた客だけ・最多 3 回）。無ければお礼の文だけ */
  reviewUrl: string | null;
  /** 客が全静（裁定 329）→ 動画は無音 */
  muted: boolean;
  /** 印刷後に閉じるまでの秒（選ぶ前は止まっている＝null・印刷前も null） */
  closeSeconds: number | null;
  onChoose: (choice: PerkNewChoice) => void;
  onBackToPick: () => void;
  onSheet: (open: boolean) => void;
  onReviewShown?: () => void;
  /** 画面のどこかに触れた（2 分の無操作を数え直す） */
  onTouch?: () => void;
}

/**
 * 案内を始めてよいか。先に鳴っている声（「お忘れ物」）を切らず、終わってから始める —— それまでは静止画だけ。
 * 待っている間に客が選んだら、もう始めない。終わりの分からない声は上限で打ち切る。一度始めたら選んでも止めない。
 */
function usePresenterStart(chosen: boolean): boolean {
  const [started, setStarted] = useState(() => !chosen && !counterVoiceSpeaking());
  useEffect(() => {
    if (started || chosen) return;
    const since = Date.now();
    const id = window.setInterval(() => {
      if (!counterVoiceSpeaking() || Date.now() - since >= PERK_NEW_VOICE_WAIT_MS) setStarted(true);
    }, PERK_NEW_VOICE_POLL_MS);
    return () => window.clearInterval(id);
  }, [started, chosen]);
  return started;
}

/** 動画: 届いていない・読めない → 静止画、それも無ければ置き札。札と釦はその間も押せる（⑧） */
function Presenter({ muted, chosen }: { muted: boolean; chosen: boolean }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLVideoElement | null>(null);
  const started = usePresenterStart(chosen);
  const [video, setVideo] = useState<'try' | 'playing' | 'failed'>('try');
  const [poster, setPoster] = useState(true);
  /* 字幕は動画に付いて行く: 進むたびに保険の時計を巻き直し、播き終わりで消す。
     始まらない・止まったきりなら保険で消え、遅れて始まればまた出る（場所は取ったまま＝裁定 111） */
  const [subOn, setSubOn] = useState(true);
  const [progress, setProgress] = useState(0);
  /* 動画の要素は「確定する」を押した時に声の許しを取った 1 個（utils/counterPerkNewVideo.ts）。ここで作らず、載せるだけ */
  useEffect(() => {
    const el = perkNewVideo();
    ref.current = el;
    el.dataset.testid = 'counter-perk-new-video';
    el.className = 'h-full w-full object-cover';
    const onProgress = () => {
      if (el.ended) return;
      setSubOn(true);
      setProgress((n) => n + 1);
    };
    const onEnded = () => setSubOn(false);
    const onError = () => setVideo('failed');
    el.addEventListener('playing', onProgress);
    el.addEventListener('timeupdate', onProgress);
    el.addEventListener('ended', onEnded);
    el.addEventListener('error', onError);
    host.current?.appendChild(el);
    return () => {
      el.removeEventListener('playing', onProgress);
      el.removeEventListener('timeupdate', onProgress);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('error', onError);
      releasePerkNewVideo(el);
    };
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || !started) return;
    let live = true;
    /* 音つきが拒まれたら（iOS の自動再生）無音で流す。それも拒まれたら静止画のまま */
    void startPerkNewVideo(el, muted).then((ok) => { if (live) setVideo(ok ? 'playing' : 'failed'); });
    return () => { live = false; };
  }, [muted, started]);
  useEffect(() => {
    if (!started) return;
    const id = window.setTimeout(() => setSubOn(false), PERK_NEW_SUB_IDLE_MS);
    return () => window.clearTimeout(id);
  }, [progress, started]);
  return (
    <div className="relative overflow-hidden bg-[linear-gradient(180deg,#e8ecef_0%,#d3dadf_60%,#c3a77d_60%,#d9bf95_100%)]" data-testid="counter-perk-new-presenter">
      {poster ? (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- onError は読めない静止画を外すだけ（客が触る物ではない）
        <img src={PERK_NEW_POSTER_SRC} alt="" draggable={false} onError={() => setPoster(false)}
             className="absolute inset-0 h-full w-full object-cover" />
      ) : null}
      {/* 一言の字幕は下の <p>（画面の言葉）で出す・声は日本語のまま（⑨） */}
      <div ref={host} className={`absolute inset-0 ${video === 'playing' ? 'opacity-100' : 'opacity-0'}`} />
      <p className={`absolute inset-x-4 bottom-4 whitespace-pre-line rounded-[10px] bg-black/55 px-3 py-2 text-center text-[15px] text-white transition-opacity duration-500 ${started && subOn ? 'opacity-100' : 'opacity-0'}`}
         data-testid="counter-perk-new-sub">
        {t('counterTablet.perkNew.sub')}
      </p>
    </div>
  );
}

function Can({ item }: { item: PerkTrayItem }) {
  return item.photo
    ? <img src={item.photo} alt="" draggable={false} className="h-[170px] w-[150px] object-contain" />
    : <span aria-hidden className="flex h-[170px] items-end text-[96px] leading-none">🥤</span>;
}

const CARD = 'relative flex h-[300px] w-[178px] flex-none cursor-pointer flex-col items-center justify-center gap-[10px] rounded-[22px] border-2 bg-white shadow-[0_6px_20px_rgba(0,0,0,.08)] transition-[transform,opacity,border-color,box-shadow] duration-300';
const LOOK = {
  idle: 'border-transparent',
  selected: 'z-[2] scale-110 border-[#0071e3] shadow-[0_10px_30px_rgba(0,113,227,.25)]',
  dim: 'border-transparent opacity-35',
} as const;

export function CounterPerkNewOverlay(v: CounterPerkNewView) {
  const { t, locale } = useI18n();
  const { items } = perkNewCards(v.tray);
  const { state } = v;
  if (state.sheet) {
    /* 明細を重ねて見ている: 下の明細頁がそのまま見える。戻る釦だけ浮かせる（同じ位置） */
    return (
      <button type="button" data-testid="counter-perk-new-back-to-gift" onClick={() => { v.onTouch?.(); v.onSheet(false); }}
              className="fixed right-[18px] top-[18px] z-[60] h-12 rounded-3xl bg-[#0071e3] px-5 text-[17px] font-semibold text-white">
        {t('counterTablet.perkNew.backToGift')}
      </button>
    );
  }
  const chosen = typeof state.choice === 'number' ? items.find((i) => i.id === state.choice) ?? null : null;
  return (
    <div className="fixed inset-0 z-[60] grid grid-cols-[392px_1fr] bg-[#f5f5f7] text-[#1d1d1f]" role="dialog" aria-modal="true"
         onPointerDownCapture={v.onTouch}
         data-testid="counter-perk-new" data-perk-new-review={state.review} data-perk-new-choice={state.choice ?? ''}>
      <Presenter muted={v.muted} chosen={state.choice != null} />
      <div className="relative flex flex-col items-center justify-center gap-5 p-6">
        <button type="button" data-testid="counter-perk-new-see-details" onClick={() => v.onSheet(true)}
                className="absolute right-[18px] top-[18px] h-12 rounded-3xl border border-[#d2d2d7] bg-white px-5 text-[17px] font-semibold">
          {t('counterTablet.perkNew.seeDetails')}
        </button>
        {!state.review ? (
          <div className="flex flex-col items-center gap-5">
            <p className="m-0 text-[30px] font-bold">{t('counterTablet.perkNew.title')}</p>
            <div className="flex justify-center gap-[22px]" data-testid="counter-perk-new-cards" data-count={items.length}>
              {items.map((item, i) => (
                <button key={item.id} type="button" data-testid="counter-perk-new-item" data-perk-id={item.id}
                        data-look={perkNewCardLook(state, item.id)} onClick={() => v.onChoose(item.id)}
                        className={`${CARD} ${LOOK[perkNewCardLook(state, item.id)]}`}>
                  <Check on={perkNewCardLook(state, item.id) === 'selected'} />
                  <span className={state.choice == null ? 'cpk-new-hop' : ''} style={{ animationDelay: `${i * 1.2}s` }}><Can item={item} /></span>
                  <span className="text-[19px] font-bold">{perkItemName(item, locale)}</span>
                  <span className="text-[15px] font-semibold text-[#0071e3]">{t('counterTablet.perkNew.tap')}</span>
                </button>
              ))}
              <button type="button" data-testid="counter-perk-new-decline" data-look={perkNewCardLook(state, 'DECLINED')}
                      onClick={() => v.onChoose('DECLINED')}
                      className={`${CARD} ${LOOK[perkNewCardLook(state, 'DECLINED')]}`}>
                <Check on={perkNewCardLook(state, 'DECLINED') === 'selected'} />
                <span className="px-[10px] text-center text-[22px] font-bold leading-snug text-[#3a3a3c]">{t('counterTablet.perkNew.decline')}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4" data-testid="counter-perk-new-review">
            <p className="m-0 text-[24px] font-bold" data-testid="counter-perk-new-got">
              {chosen ? t('counterTablet.perkNew.got', { name: perkItemName(chosen, locale) }) : t('counterTablet.perkNew.gotDeclined')}
            </p>
            <button type="button" data-testid="counter-perk-new-change" onClick={v.onBackToPick}
                    className="h-11 rounded-[22px] border border-[#d2d2d7] bg-white px-4 text-base">
              {t('counterTablet.perkNew.change')}
            </button>
            {v.reviewUrl ? (
              <>
                <ReviewQrShown url={v.reviewUrl} onShown={v.onReviewShown} />
                <p className="m-0 max-w-[420px] text-center text-[20px] font-semibold leading-normal" style={{ textWrap: 'balance' }}>
                  {t('counterTablet.perkNew.review')}
                </p>
              </>
            ) : null}
          </div>
        )}
        <p className="absolute bottom-[18px] left-6 m-0 text-[13px] text-[#86868b]" data-testid="counter-perk-new-close">
          {v.closeSeconds != null ? t('counterTablet.perkNew.left', { n: v.closeSeconds }) : ''}
        </p>
      </div>
    </div>
  );
}

function Check({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`absolute -right-[14px] -top-[14px] h-10 w-10 items-center justify-center rounded-full bg-[#0071e3] text-2xl font-bold text-white ${on ? 'flex' : 'hidden'}`}>
      ✓
    </span>
  );
}

/** 口コミの QR。3 秒載っていたら「見た」に数える（明細の席の大きい画面と同じ数え方・裁定 280） */
function ReviewQrShown({ url, onShown }: { url: string; onShown?: () => void }) {
  const ref = useRef(onShown);
  ref.current = onShown;
  useEffect(() => {
    const id = window.setTimeout(() => ref.current?.(), REVIEW_SHOWN_AFTER_MS);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div className="rounded-[18px] bg-white p-[14px] shadow-[0_6px_20px_rgba(0,0,0,.08)]">
      <ReviewQr url={url} px={210} testId="counter-perk-new-qr" />
    </div>
  );
}
