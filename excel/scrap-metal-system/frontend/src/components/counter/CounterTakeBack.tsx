/**
 * 証件の取り忘れの合図の<b>見た目だけ</b>（大王 2026-10-16 問答卡・草稿 v4・動画 A）。
 *
 * <p>出すか出さないか・声を鳴らすかは受付頁（`CounterTabletPage`）が
 * `counterScannedIdThisVisit`（`utils/counterTakeBack.ts`）で決める。ここは判断を持たない。</p>
 *
 * <p>🔴 <b>canvas には描かない</b>（裁定 #3）。覆いは署名欄とは別の DOM で、画面の一番上に重ねる ——
 * 署名の画像（canvas の中身）には何も写らない。客の最初の一触は覆いが受け取って閉じるだけなので、
 * 署名欄に線は引かれない（閉じた後、その場で書き始められる）。</p>
 */

import { useEffect, useRef, useState } from 'react';
import { COUNTER_TAKE_BACK_MS, COUNTER_TAKE_BACK_SCREEN } from '../../utils/counterTakeBack';
import { useI18n } from '../../i18n/useI18n';
import '../../styles/counter-take-back.css';

/* ──────────────────────────────────────────────────────────────────────────
   🔴 ここから下の 4 つの文字列は<b>草稿 v4 の動画 A をそのまま写した物</b>
   （`id-takeback/index.html` の `HAND` / `SCANNER` / `TRAY` / `ART.A`）。
   手は大王の右手の写真から描いた輪郭。座標を 1 つも直さないこと（総司令「不要自己重画」）。
   静的な定数で、客の入力は一切混ざらない（だから innerHTML で差し込んでよい）。
   ────────────────────────────────────────────────────────────────────────── */
const HAND = '<path class="handf" d="M-21.8 -16.8 C-20.1 -16.8 -14.3 -16.8 -11.8 -16.2 C-9.2 -15.7 -8.1 -14.5 -6.7 -13.4 C-5.3 -12.4 -4 -11.6 -3.4 -10.1 C-2.7 -8.6 -3.1 -5.6 -2.8 -4.5 C-2.5 -3.4 -3.8 -3.7 -1.7 -3.4 C0.5 -3 7.5 -3 10.1 -2.2 C12.7 -1.5 13.3 0.1 14 1.1 C14.7 2.1 14.3 2.9 14 3.9 C13.7 4.9 14.2 5.4 12.3 7.3 C10.5 9.1 5.4 11.8 2.8 15.1 C0.2 18.5 -1.3 24 -3.4 27.4 C-5.4 30.9 -7.6 31.3 -9.5 35.8 C-11.5 40.4 -14.2 50.8 -15.1 54.9 C-16.1 59 -14.7 58.5 -15.1 60.5 C-15.5 62.4 -17.1 65.3 -17.4 66.6 C-17.6 67.9 -17.2 67.9 -16.8 68.3 C-16.4 68.7 -15.9 69.3 -15.1 68.9 C-14.4 68.5 -14.7 69.1 -12.3 66.1 C-9.9 63.1 -3.8 54.2 -0.6 51 C2.7 47.7 4.6 47.5 7.3 46.5 C10 45.5 13.3 44.7 15.7 44.8 C18 44.9 20 46 21.3 47 C22.6 48.1 23.2 49.7 23.5 51 C23.8 52.3 24.3 52.8 23 54.9 C21.7 56.9 18.8 58.9 15.7 63.3 C12.6 67.7 7.4 75.5 4.5 81.2 C1.6 86.9 -0.1 93.6 -1.7 97.4 C-3.3 101.3 -3.8 102.3 -5 104.2 C-6.3 106 -5.5 105.2 -9 108.6 C-12.4 112.1 -20.9 120.5 -25.8 124.9 C-30.6 129.3 -34.3 132.5 -38.1 135 C-41.9 137.4 -45 138.3 -48.7 139.4 C-52.5 140.6 -56.9 140.4 -60.5 141.7 C-64 143 -66.5 144.9 -70 147.3 C-73.5 149.7 -77.3 152.7 -81.2 156.2 C-85.1 159.8 -88.9 163.7 -93.5 168.6 C-98.1 173.4 -105.3 181.3 -108.6 185.4 C-112 189.4 -112 191.1 -113.7 192.6 C-115.4 194.1 -117.8 189.3 -118.7 194.3 C-119.7 199.4 -118.9 217.9 -119.3 222.9 C-119.7 227.8 -119 224.8 -121 224 C-122.9 223.2 -128.8 218.8 -131 217.8 C-133.3 216.9 -131.6 215 -134.4 218.4 C-137.2 221.8 -145 234.3 -147.8 238 C-150.6 241.7 -144.6 240.3 -151.2 240.8 C-157.8 241.3 -181.5 257 -187.6 240.8 C-193.7 224.6 -189.1 160.5 -187.6 143.4 C-186.1 126.2 -182.3 140.5 -178.6 137.8 C-175 135.1 -171 132.1 -165.8 127.1 C-160.5 122.2 -152 112.2 -147.3 108.1 C-142.5 104 -140.7 103.6 -137.2 102.5 C-133.7 101.4 -129.4 102.4 -126.6 101.4 C-123.8 100.3 -123 101.1 -120.4 96.3 C-117.8 91.6 -114.3 80.2 -110.9 72.8 C-107.4 65.4 -102.1 57.1 -99.7 52.1 C-97.3 47 -100.3 48.6 -96.3 42.6 C-92.3 36.5 -79.7 20.7 -75.6 15.7 C-71.5 10.6 -73.2 13.2 -71.7 12.3 C-70.2 11.5 -69.4 13.5 -66.6 10.6 C-63.8 7.7 -57.6 -2.1 -54.9 -5 C-52.2 -8 -52.5 -6.7 -50.4 -7.3 C-48.3 -7.8 -45.2 -7.4 -42.6 -8.4 C-39.9 -9.4 -38.1 -12.1 -34.7 -13.4 C-31.4 -14.7 -24.5 -15.7 -22.4 -16.2 C-20.3 -16.8 -23.6 -16.8 -21.8 -16.8Z"/>'
    + '<path class="handd" d="M-1.1 -1.7 C-11.8 0.6 -21.3 6.7 -26.9 16.8 M-38.6 -11.2 C-43.1 -3.4 -47 4.5 -49.8 12.3 M6.7 0.6 C9.5 0 12.3 2.8 11.8 6.2 M16.2 46.5 C19.6 45.4 23 48.7 22.4 53.2 M-61 32.5 C-57.7 28.6 -52.6 28.6 -49.8 31.9 M-44.2 40.3 C-40.9 37 -35.8 37.5 -33.6 40.9 M-29.7 23.5 C-26.9 20.2 -22.4 20.7 -20.7 24.1 M-101.9 61.6 C-94.1 52.1 -85.7 43.1 -77.3 34.2 M-93.5 73.9 C-85.1 64.4 -75.6 53.8 -66.6 43.7 M-16.2 68.3 C-9.5 75 -1.1 76.2 5.6 71.1 M-124.9 104.2 C-109.2 99.7 -92.4 101.4 -75.6 107.5"/>';
const SCANNER =
      '<path class="ln dim" d="M150 126 L262 126 L248 100 L170 100 Z"/>'
    + '<path class="ln dim" d="M224 112 V16 M236 112 V16 M224 16 Q230 10 236 16"/>'
    + '<path class="ln dim" d="M228 46 L150 70 M232 54 L152 78"/>'
    + '<path class="ln dim" d="M104 74 v14 a20 7 0 0 0 40 0 v-14"/>'
    + '<ellipse cx="124" cy="74" rx="20" ry="7" fill="var(--stage)" stroke="var(--tray)" stroke-width="2.2"/>'
    + '<ellipse cx="124" cy="74" rx="8" ry="2.8" class="ln dim"/>'
    + '<path d="M108 95 L74 140 M140 95 L200 140" stroke="rgba(127,227,160,.18)" stroke-width="1" stroke-dasharray="2 4"/>';
const TRAY =
      '<path class="acr" d="M66 132 L214 132 L242 198 L38 198 Z"/>'
    + '<path class="acr" d="M38 198 L242 198 L242 206 L38 206 Z"/>'
    + '<path class="ins" d="M76 138 L204 138 L228 192 L52 192 Z"/>'
    + '<path class="arw" d="M112 141 L104 159 M100 152 L104 159 L110 154 M140 141 L138 159 M133 153 L138 159 L143 153 M168 141 L172 159 M166 154 L172 159 L177 152"/>';
/** 絵の中の札の字（証明書・見本）は客の言語で（/evolve OCR 受付 v1・F2：英語・中文の客にも日本語が出ていた） */
const artA = (doc: string, sample: string) => '<svg viewBox="0 0 280 240" aria-hidden="true">' + SCANNER + TRAY
    + '<path class="a-glow" d="M76 138 L204 138 L228 192 L52 192 Z" fill="var(--tray)"/>'
    + '<path class="a-empty" d="M70 164 L210 164 L222 190 L58 190 Z" fill="var(--tray)"/>'
    + '<path class="a-check" d="M126 176 l8 7 l16 -13" fill="none" stroke="var(--tray)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>'
    + '<ellipse class="a-shadow" cx="140" cy="180" rx="64" ry="9" fill="#000"/>'
    + '<g class="a-card">'
    +   '<path class="cardf" d="M80 164 L200 164 L212 190 L68 190 Z"/>'
    +   '<path d="M80 172 L92 172 L95 186 L80 186 Z" fill="#b8cbe0"/>'
    +   '<path class="ink" d="M100 173 H150 M101 179 H138 M102 185 H146"/>'
    +   '<text x="82" y="170" font-size="5.5" fill="#5b6f86" font-weight="700">' + svgText(doc) + '</text>'
    +   '<rect x="182" y="180" width="17" height="8" fill="none" stroke="#c62828" stroke-width=".8" opacity=".75"/><text x="184.5" y="186.6" font-size="6" fill="#c62828" opacity=".75">' + svgText(sample) + '</text>'
    +   '<path class="a-sheen" d="M74 190 L86 164 L92 164 L80 190 Z" fill="#fff"/>'
    + '</g>'
    + '<circle class="a-ripple fb" cx="166" cy="174" r="5" fill="none" stroke="var(--tray)" stroke-width="1.2"/>'
    + '<g transform="translate(166 174)"><g class="a-hand">' + HAND + '</g></g>'
    + '</svg>';

/** 動画 A の絵（覆いと明細の帯で共用） */
function svgText(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function TakeBackArt() {
  const { t } = useI18n();
  return <div className="art-box" dangerouslySetInnerHTML={{ __html: artA(t('counterTablet.idArt.document'), t('counterTablet.idArt.sample')) }} />;
}

/**
 * 署名頁に重ねる覆い。6 秒で自分で閉じ、どこに触れてもすぐ閉じる。
 *
 * <p>閉じるときは草稿どおり 0.3 秒で薄れる。薄れ始めた瞬間に `pointer-events:none` になるので、
 * 客はその間も待たずに署名を書き始められる（一手も増やさない）。</p>
 */
export function CounterTakeBackOverlay({ onClosed }: { onClosed: () => void }) {
  const [off, setOff] = useState(false);
  const closedRef = useRef(false);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  useEffect(() => {
    if (!off) return;
    const timer = window.setTimeout(() => {
      if (closedRef.current) return;
      closedRef.current = true;
      onClosedRef.current();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [off]);

  useEffect(() => {
    const timer = window.setTimeout(() => setOff(true), COUNTER_TAKE_BACK_MS);
    return () => window.clearTimeout(timer);
  }, []);

  /* 輪の中の数字（6 → 1）。閉じる時刻は上の 1 本の timer が決める —— 数字は見せるだけで、閉じる判断を持たない */
  const [left, setLeft] = useState(Math.ceil(COUNTER_TAKE_BACK_MS / 1000));
  useEffect(() => {
    const tick = window.setInterval(() => setLeft(v => Math.max(1, v - 1)), 1000);
    return () => window.clearInterval(tick);
  }, []);

  const s = COUNTER_TAKE_BACK_SCREEN;
  const { t } = useI18n();
  return (
    /* 画面のどこに触れても閉じる（草稿どおり覆い全体が押せる所）。鍵盤は客の前に無いが、繋いだ便でも閉じられるようにする */
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      className={`ctb ctb-ov${off ? ' off' : ''}`}
      aria-modal="true"
      onKeyDown={() => setOff(true)}
      role="dialog"
      aria-label={t('counterTablet.idArt.overlayLabel')}
      data-testid="counter-take-back-overlay"
      onClick={() => setOff(true)}
    >
      <div className="ov-card">
        <div className="take">
          <div className="edge" />
          <div className="art"><TakeBackArt /></div>
          <div className="words">
            <p className="why">{s.why}</p>
            <p className="ja">{s.title[0]}<br />{s.title[1]}</p>
            <p className="ml">{s.multilingual[0]}<br />{s.multilingual[1]}</p>
            {/* 精修 v2 ④: 細い帯 → 青い輪の中で数字が減る。「自分で閉じる」が一目で判る */}
            <div className="count">
              <span className="ring" aria-hidden="true">
                <svg viewBox="0 0 56 56"><circle className="bg" cx="28" cy="28" r="24" /><circle className="fg" cx="28" cy="28" r="24" pathLength={1} /></svg>
                {left}
              </span>
              <p className="skip">{s.touchToClose}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 明細頁の「お忘れ物はありませんか」。見出しの横に置く（明細の表の高さを削らないため・CSS 冒頭の注記）。
 * 押しても何も起きない（合図だけ・どの操作も止めない）。
 */
export function CounterForgetStrip({ showSub = true, showArt = true }: { showSub?: boolean; showArt?: boolean }) {
  const s = COUNTER_TAKE_BACK_SCREEN;
  return (
    <div className="ctb ctb-leave" role="status" data-testid="counter-forget-strip">
      {showArt && <div className="mini"><TakeBackArt /></div>}
      <div className="min-w-0">
        <p className="t">{s.forgetTitle}</p>
        {showSub && <p className="s">{s.forgetSub}</p>}
      </div>
    </div>
  );
}
