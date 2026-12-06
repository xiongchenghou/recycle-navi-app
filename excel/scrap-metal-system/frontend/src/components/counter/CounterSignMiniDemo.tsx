import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';
import { buildSignNameGeometry, signNameFrameAt, signNameSchedule, signNameWidthAt, type SignNameDemoKind, type SignNameStroke } from '../../utils/counterSignNameDemo';
import {
  SIGN_MINI_FADE_IN_MS, SIGN_MINI_H, SIGN_MINI_INK, SIGN_MINI_LINE, SIGN_MINI_W, SIGN_MINI_WRITE, signMiniFit, signMiniPlace,
} from '../../utils/counterSignMiniDemo';
import '../../styles/counter-sign-mini.css';

/** 小さいペン（ペン先が絵の (2,24)）。指は CSS の灰色の点 */
function MiniPen() {
  return <svg viewBox="0 0 26 26" width="26" height="26" focusable="false" aria-hidden="true">
    <g transform="rotate(35 2 24)">
      <path d="M2 24 L0 19 H4 Z" fill="#8e8e93" />
      <rect x="-0.5" y="2" width="5" height="17" rx="1.5" fill="#ffffff" stroke="#8e8e93" strokeWidth="1" />
    </g>
  </svg>;
}

/**
 * 署名枠の上の小窓で「佐藤 金属」を一回だけ書いて見せる（D 草稿 AFxPsojMqiX3E3KrDQnMCB・大王 2026-10-27）。
 *
 * <p>🔴 <b>枠の上に浮いた層</b>（pointer-events: none）の自前の canvas に描く。署名の canvas には 1 画素も触れない（裁定 3）。
 * 頁の物は 1px も動かさない（裁定 111）。副見出しの末尾に 4 秒だけ重なるのは大王が認めた。
 * 現れる・消えるは CSS（4.0 秒）。親が {@link SIGN_MINI_TOTAL_MS} で外す。</p>
 *
 * <p>🔴 枠の中には大きさ 0 の目印だけを置き、小窓は body へ portal して画面の座標（fixed）で置く。
 * 枠の親の内容域が overflow: auto で、枠の中から上へ出すと上端が切れた（{@link signMiniPlace}）。</p>
 *
 * @param motion false＝動きを減らす設定: 書き終えた名前をそのまま出すだけ
 */
export function CounterSignMiniDemo({ kind, motion }: { kind: SignNameDemoKind; motion: boolean }) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cursorRef = useRef<HTMLSpanElement | null>(null);
  const strokes = useMemo(() => buildSignNameGeometry(), []);
  const schedule = useMemo(() => signNameSchedule(strokes, SIGN_MINI_WRITE), [strokes]);
  const fit = useMemo(() => signMiniFit(strokes), [strokes]);
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const miniRef = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  // 描く前に枠を測る（出る瞬間に跳ばない）
  useLayoutEffect(() => {
    const pad = anchorRef.current?.parentElement;
    if (pad) setPlace(signMiniPlace(pad.getBoundingClientRect(), window.innerWidth));
  }, []);
  // 🔴 頁に入った直後は枠がまだ滑り上がっている（counter-face-in・16px）。出ている 4 秒の間は枠に付いて動く
  //    （初めに一度だけ測ると、止まった枠から 16px 下にずれたままだった・2026-10-27 実測）
  useEffect(() => {
    if (!place) return;
    let raf = 0;
    const follow = () => {
      const pad = anchorRef.current?.parentElement, el = miniRef.current;
      if (pad && el) {
        const p = signMiniPlace(pad.getBoundingClientRect(), window.innerWidth);
        el.style.left = `${p.left}px`;
        el.style.top = `${p.top}px`;
      }
      raf = requestAnimationFrame(follow);
    };
    raf = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(raf);
  }, [place]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const cx = canvas?.getContext('2d') ?? null;
    if (!canvas || !cx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(SIGN_MINI_W * dpr);
    canvas.height = Math.round(SIGN_MINI_H * dpr);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx.clearRect(0, 0, SIGN_MINI_W, SIGN_MINI_H);
    cx.strokeStyle = SIGN_MINI_INK;
    cx.lineCap = 'round';
    cx.lineJoin = 'round';
    const at = (p: readonly [number, number]) => [fit.ox + p[0] * fit.k, fit.oy + p[1] * fit.k] as const;
    const draw = (s: SignNameStroke, from: number, to: number) => {
      const n = s.pts.length - 1;
      for (let j = Math.max(1, from + 1); j <= to; j++) {
        const a = at(s.pts[j - 1]), b = at(s.pts[j]);
        cx.lineWidth = SIGN_MINI_LINE[kind] * signNameWidthAt(kind, j / n);
        cx.beginPath();
        cx.moveTo(a[0], a[1]);
        cx.lineTo(b[0], b[1]);
        cx.stroke();
      }
    };
    if (!motion) {
      strokes.forEach(s => draw(s, 0, s.pts.length - 1));
      return;
    }
    const drawn = strokes.map(() => 0);
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = now - t0 - SIGN_MINI_FADE_IN_MS;
      const frame = signNameFrameAt(strokes, schedule, Math.max(0, t));
      if (t >= 0) frame.reached.forEach((r, i) => {
        if (r > drawn[i]) { draw(strokes[i], drawn[i], r); drawn[i] = r; }
      });
      const el = cursorRef.current;
      if (el) {
        if (t >= 0 && frame.cursor) {
          const [x, y] = at([frame.cursor.x, frame.cursor.y]);
          el.style.transform = `translate(${x}px, ${y}px)`;
          el.style.opacity = '1';
        } else {
          el.style.opacity = '0';
        }
      }
      if (t < SIGN_MINI_WRITE.writeMs) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [kind, motion, strokes, schedule, fit, place]);

  const mini = place && <div className="counter-sign-mini" data-kind={kind} data-motion={motion ? 'yes' : 'no'} aria-hidden="true"
    data-no-jump="float" data-testid="counter-sign-mini" ref={miniRef} style={{ left: `${place.left}px`, top: `${place.top}px` }}>
    <span className="counter-sign-mini__label">{t('counterTablet.sign.miniLabel')}</span>
    <span className="counter-sign-mini__baseline" />
    <canvas ref={canvasRef} className="counter-sign-mini__ink" style={{ width: `${SIGN_MINI_W}px`, height: `${SIGN_MINI_H}px` }} />
    {motion && <span ref={cursorRef} className="counter-sign-mini__cursor" data-kind={kind}>{kind === 'pen' && <MiniPen />}</span>}
  </div>;
  return <>
    <span ref={anchorRef} className="counter-sign-mini-anchor" aria-hidden="true" />
    {mini && createPortal(mini, document.body)}
  </>;
}
