import { useEffect, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import type { CounterFaceLookupFrame, CounterFaceLookupGreeting } from '../../api/counterAgent';
import { useI18n } from '../../i18n/useI18n';
import type { Locale, TranslationKey } from '../../i18n/types';
import {
  FACE_SCAN_CHECKS, faceGreetingView, faceScanChecks, faceScanCopy, faceScanMood, faceScanPercent, faceScanPhase,
  type FaceScanCheck, type FaceScanCheckState, type FaceScanLayout, type FaceScanScreen,
} from '../../utils/counterFaceScan';
import '../../styles/counter-face-scan.css';

/**
 * 「顔で探す」iPad の顔読み取りの頁の<b>見た目だけ</b>（大王 2026-11-23・D 稿 PMLXkWKEqJ6rs4S9fTYt72 の移植）。
 * どの頁を出すか・カメラ・後端とのやり取りは {@link CounterFaceScan} が持つ。判断は utils/counterFaceScan.ts。
 * 🔴 来店回数は出さない（大王 2026-12-04「そこまで記録している」と怖がらせる）。名前は「1 人に絞れた」ときの名字だけ（大王 2026-12-04 問答卡・D 稿 W82Jmhxp・11-23「名前を出さない」を改める）。
 * 候補の並び・似ている度合い・登録の写真は出さない（PC にだけ並ぶ）。声も足さない（裁定 268）。
 */
export interface CounterFaceScanViewProps {
  screen: FaceScanScreen;
  /** 取景の輪の位置（カメラの側・大王 2026-11-24）。省略＝真ん中（今までの頁） */
  layout?: FaceScanLayout;
  companyName: string;
  /** 後端が最後に見た 1 枚の答え（読み取りの頁の色・文・左の 5 行） */
  frame: CounterFaceLookupFrame | null;
  /** 続けて合格した枚数（右の大きい数字） */
  streak: number;
  /** いま撮った 1 枚（iPad の中だけ・頁を閉じたら捨てる） */
  shotUrl: string | null;
  videoRef?: Ref<HTMLVideoElement>;
  /** 釦を押した応答を待っている間（二度押し止め） */
  busy: boolean;
  onStart: () => void;
  onDecline: () => void;
  onQuit: () => void;
  onRetry: () => void;
  onWait: () => void;
  /** 1 人に絞れたときの挨拶（名字・前回・回数・車番の下 2 桁）。PC が閉じると null */
  greeting?: CounterFaceLookupGreeting | null;
  onConfirm?: () => void;
  onDeny?: () => void;
}

const W = 1180;
const H = 820;
const CYAN = '#4CC9FF', CYAN2 = '#9BE4FF', AMBER = '#FFB340', AMBER2 = '#FFD79A', GREEN = '#34E0A1', GREEN2 = '#A6F5D8';
const TINT = { cyan: '20,70,150', amber: '110,70,10', green: '10,95,80' } as const;
const LANGS: ReadonlyArray<{ value: Locale; label: string }> = [
  { value: 'ja-JP', label: '日本語' }, { value: 'en-US', label: 'EN' }, { value: 'zh-CN', label: '中文' },
];
const STEP_KEYS: readonly TranslationKey[] = ['counterTablet.faceScan.step.guide', 'counterTablet.faceScan.step.face', 'counterTablet.faceScan.step.done'];
const CHECK_KEY: Record<FaceScanCheck, TranslationKey> = {
  one: 'counterTablet.faceScan.check.one', distance: 'counterTablet.faceScan.check.distance', front: 'counterTablet.faceScan.check.front',
  light: 'counterTablet.faceScan.check.light', whole: 'counterTablet.faceScan.check.whole',
};

const abs = (s: CSSProperties): CSSProperties => ({ position: 'absolute', ...s });

/**
 * 読み取り・撮れましたの頁の配置（1180×820 の舞台の上）。横のカメラ（left/right）は輪の中心を
 * カメラと同じ高さ（410）・カメラ寄りに置き、5 行と右の大きい字は反対側の半分へ（D 稿 Bxwm1jAH）。
 * center は今までの頁と 1px も違わない
 */
interface ScanGeometry {
  ring: { left: number; top: number };
  check: { left: number; top: number };
  hud: { left: number; top: number; width: number };
  head: { left: number; right: number; fontSize: number };
  glowAt: string;
}
const GEOMETRY: Record<FaceScanLayout, ScanGeometry> = {
  center: {
    ring: { left: 280, top: 142 }, check: { left: 52, top: 276 }, hud: { left: 914, top: 276, width: 252 },
    head: { left: 0, right: 0, fontSize: 40 }, glowAt: '46% 62% at 50% 55%',
  },
  // 輪の端は「カメラはここ」の札（端から 2〜46）と 6px 空ける。実測で 26px 重なっていた（2026-11-24）
  left: {
    ring: { left: 52, top: 100 }, check: { left: 688, top: 236 }, hud: { left: 916, top: 236, width: 240 },
    head: { left: 672, right: 24, fontSize: 36 }, glowAt: '40% 62% at 31% 50%',
  },
  right: {
    ring: { left: 508, top: 100 }, check: { left: 24, top: 236 }, hud: { left: 252, top: 236, width: 240 },
    head: { left: 24, right: 672, fontSize: 36 }, glowAt: '40% 62% at 69% 50%',
  },
};
const MONO_LABEL: CSSProperties = { fontWeight: 700, fontSize: 13, letterSpacing: '.22em' };

function useStageScale(): number {
  const read = () => {
    if (typeof window === 'undefined') return 1;
    const vv = window.visualViewport;
    const w = vv?.width ?? window.innerWidth;
    const h = vv?.height ?? window.innerHeight;
    return w > 0 && h > 0 ? Math.min(w / W, h / H) : 1;
  };
  const [scale, setScale] = useState(read);
  useEffect(() => {
    const update = () => setScale(read());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, []);
  return scale;
}

const LockIcon = ({ size, color }: { size: number; color: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
  </svg>
);

const MESH_LINES = (
  <>
    <polyline points="112,170 116,205 126,238 144,266 170,286 200,293 230,286 256,266 274,238 284,205 288,170" />
    <polyline points="112,170 120,130 145,100 200,88 255,100 280,130 288,170" />
    <polyline points="138,146 156,138 176,142" /><polyline points="224,142 244,138 262,146" />
    <polygon points="146,164 160,158 176,164 160,170" /><polygon points="224,164 240,158 254,164 240,170" />
    <polyline points="200,150 200,180 200,206" /><polyline points="184,214 200,206 216,214" />
    <polygon points="170,244 186,238 200,241 214,238 230,244 200,254" />
    <polyline points="120,130 138,146 146,164 138,212 126,238" /><polyline points="280,130 262,146 254,164 262,212 274,238" />
    <polyline points="176,142 200,150 224,142" /><polyline points="176,164 200,180 224,164" />
    <polyline points="138,212 184,214 170,244 144,266" /><polyline points="262,212 216,214 230,244 256,266" />
    <polyline points="145,100 156,138" /><polyline points="255,100 244,138" /><polyline points="200,88 200,150" /><polyline points="170,286 200,254 230,286" />
    <polyline points="144,266 150,330 200,350 250,330 256,266" /><polyline points="60,400 90,340 150,330" /><polyline points="340,400 310,340 250,330" />
  </>
);
const MESH_DOTS = 'M112 170h.01M116 205h.01M126 238h.01M144 266h.01M170 286h.01M200 293h.01M230 286h.01M256 266h.01M274 238h.01M284 205h.01M288 170h.01M120 130h.01M145 100h.01M200 88h.01M255 100h.01M280 130h.01M138 146h.01M156 138h.01M176 142h.01M224 142h.01M244 138h.01M262 146h.01M146 164h.01M160 158h.01M176 164h.01M160 170h.01M224 164h.01M240 158h.01M254 164h.01M240 170h.01M200 150h.01M200 180h.01M200 206h.01M184 214h.01M216 214h.01M170 244h.01M186 238h.01M200 241h.01M214 238h.01M230 244h.01M200 254h.01M138 212h.01M262 212h.01M150 330h.01M200 350h.01M250 330h.01M90 340h.01M310 340h.01';

/** 写真が無いとき（再読込の直後など）の人影 */
const Silhouette = ({ size }: { size: number }) => (
  <svg viewBox="0 0 400 400" width={size} height={size} aria-hidden="true">
    <rect width="400" height="400" fill="#13203A" />
    <path d="M40 400C52 322 120 304 160 296L240 296C280 304 348 322 360 400Z" fill="#2A3D5C" />
    <rect x="170" y="262" width="60" height="56" rx="22" fill="#3F5880" />
    <ellipse cx="200" cy="182" rx="90" ry="110" fill="#4A6388" />
  </svg>
);

function TopBar({ phase, companyName }: { phase: 0 | 1 | 2; companyName: string }) {
  const { t, locale, setLocale } = useI18n();
  return (
    <div style={abs({ left: 36, right: 36, top: 24, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'space-between' })}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
        <div style={{ flexShrink: 0, width: 38, height: 38, borderRadius: 10, border: '1.5px solid rgba(76,201,255,.65)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={CYAN} strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
            <circle cx="12" cy="10.5" r="3" /><path d="M7.6 17c1-1.7 2.5-2.5 4.4-2.5s3.4.8 4.4 2.5" />
          </svg>
        </div>
        {companyName && (
          <span style={{ fontSize: 20, fontWeight: 700, letterSpacing: '.06em', maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} data-face-scan-company>{companyName}</span>
        )}
        <span className="cfs-mono" style={{ fontWeight: 500, fontSize: 13, color: '#7F9BC0', letterSpacing: '.2em', whiteSpace: 'nowrap' }}>FACE LOOKUP</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexShrink: 0 }}>
        <div style={{ display: 'flex', gap: 6 }} role="group" data-face-scan-langs>
          {LANGS.map(l => {
            const on = l.value === locale;
            return (
              <button key={l.value} type="button" onClick={() => setLocale(l.value)} aria-pressed={on} data-face-scan-lang={l.value}
                style={{ height: 56, minWidth: 68, padding: '0 14px', borderRadius: 28, fontSize: 17, fontWeight: 700,
                  background: on ? 'rgba(76,201,255,.16)' : 'transparent', border: on ? `1.5px solid ${CYAN}` : '1.5px solid #33486A', color: on ? '#EAF2FF' : '#8CA3C0' }}>
                {l.label}
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: 8 }} data-face-scan-phase={phase}>
          {STEP_KEYS.map((k, i) => (
            <span key={k} style={{ height: 36, padding: '0 16px', borderRadius: 18, display: 'flex', alignItems: 'center', fontSize: 17, fontWeight: 700, whiteSpace: 'nowrap',
              ...(i === phase ? { background: '#0A84FF', color: '#FFFFFF' } : i < phase ? { background: 'rgba(10,132,255,.2)', color: '#8CC8FF' } : { background: 'rgba(255,255,255,.07)', color: '#7F9BC0' }) }}>
              {t(k)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function Headline({ text, color = '#EAF2FF', box = GEOMETRY.center.head }: { text: string; color?: string; box?: ScanGeometry['head'] }) {
  return (
    <div style={abs({ left: box.left, right: box.right, top: 82, textAlign: 'center', fontSize: box.fontSize, fontWeight: 900, letterSpacing: '.03em',
      lineHeight: 1.25, textWrap: 'balance', color })} data-face-scan-head>{text}</div>
  );
}

/** 横のカメラの頁だけ: 舞台の縁、カメラと同じ高さに「カメラはここ」の小さい札と矢印 */
function CameraMark({ side }: { side: 'left' | 'right' }) {
  const { t } = useI18n();
  const left = side === 'left';
  return (
    <div style={abs({ [left ? 'left' : 'right']: 2, top: 410 - 100, width: 44, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 })}
      data-face-scan-camera-mark={side} aria-hidden="true">
      <svg width="30" height="26" viewBox="0 0 30 26" fill="none" stroke={GREEN} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"
        style={{ marginTop: 87, flexShrink: 0, transform: left ? undefined : 'scaleX(-1)', filter: `drop-shadow(0 0 6px ${GREEN})` }}>
        <path d="M27 13H4M12 4L3 13l9 9" />
      </svg>
      <span style={{ writingMode: 'vertical-rl', padding: '8px 3px', borderRadius: 10, background: 'rgba(8,16,30,.85)', border: '1px solid rgba(52,224,161,.55)',
        fontSize: 15, fontWeight: 700, letterSpacing: '.08em', color: '#7FF0C4', whiteSpace: 'nowrap' }}>{t('counterTablet.faceScan.scan.cameraHere')}</span>
    </div>
  );
}

function CheckRow({ label, state, name }: { label: string; state: FaceScanCheckState | 'okg'; name: FaceScanCheck }) {
  const base: CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, height: 54, padding: '0 16px', borderRadius: 14 };
  const text: CSSProperties = { fontSize: 22, fontWeight: 700, whiteSpace: 'nowrap' };
  const tick = (color: string) => (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
  );
  const dot = (color: string, pulse: boolean) => <span className={pulse ? 'cfs-pulse' : undefined} style={{ width: 12, height: 12, margin: '0 5px', borderRadius: '50%', background: color }} />;
  const look: Record<FaceScanCheckState | 'okg', { box: CSSProperties; mark: ReactNode; color?: string }> = {
    ok: { box: { background: 'rgba(76,201,255,.1)', border: '1px solid rgba(76,201,255,.45)' }, mark: tick(CYAN) },
    okg: { box: { background: 'rgba(52,224,161,.1)', border: '1px solid rgba(52,224,161,.5)' }, mark: tick(GREEN) },
    bad: {
      box: { background: 'rgba(255,179,64,.14)', border: `1.5px solid ${AMBER}` }, color: AMBER2,
      mark: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={AMBER} strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M12 5v9M12 18.5v.5" /></svg>,
    },
    pend: { box: { background: 'rgba(255,255,255,.04)', border: '1px dashed #3F5C86' }, mark: dot(CYAN, true), color: '#C9D8EE' },
    idle: { box: { background: 'rgba(255,255,255,.03)', border: '1px dashed #33486A' }, mark: dot('#4A6388', false), color: '#8CA3C0' },
  };
  const l = look[state];
  return (
    <div style={{ ...base, ...l.box }} data-face-scan-check={name} data-state={state}>
      {l.mark}<span style={{ ...text, color: l.color }}>{label}</span>
    </div>
  );
}

function Checklist({ states, at = GEOMETRY.center.check }: { states: Record<FaceScanCheck, FaceScanCheckState | 'okg'>; at?: ScanGeometry['check'] }) {
  const { t } = useI18n();
  return (
    <div style={abs({ left: at.left, top: at.top, width: 214, display: 'flex', flexDirection: 'column', gap: 10 })} data-face-scan-checklist>
      <div className="cfs-mono" style={{ ...MONO_LABEL, color: '#7F9BC0', marginBottom: 4 }}>CHECK</div>
      {FACE_SCAN_CHECKS.map(k => <CheckRow key={k} name={k} label={t(CHECK_KEY[k])} state={states[k]} />)}
    </div>
  );
}

function Hud({ tag, tagColor, big, sub, at = GEOMETRY.center.hud, children }: {
  tag: string; tagColor: string; big: string; sub: string; at?: ScanGeometry['hud']; children?: ReactNode;
}) {
  return (
    <div style={abs({ left: at.left, top: at.top, width: at.width, display: 'flex', flexDirection: 'column' })} data-face-scan-hud>
      <div className="cfs-mono" style={{ ...MONO_LABEL, color: tagColor }}>{tag}</div>
      <div className="cfs-pre" style={{ marginTop: 10, fontSize: 48, fontWeight: 900, lineHeight: 1.2 }} data-face-scan-big>{big}</div>
      <div className="cfs-pre" style={{ marginTop: 12, fontSize: 18, lineHeight: 1.6, color: '#C9D8EE' }}>{sub}</div>
      {children}
    </div>
  );
}

function Percent({ value, color }: { value: number; color: string }) {
  return (
    <div className="cfs-mono" style={{ marginTop: 26, display: 'flex', alignItems: 'baseline', gap: 6, color }} data-face-scan-percent={value}>
      <span style={{ fontWeight: 700, fontSize: 84, lineHeight: 1 }}>{value}</span><span style={{ fontWeight: 700, fontSize: 30 }}>%</span>
    </div>
  );
}

/** 真ん中の大きい輪。中の丸に、いまのカメラ（左右を鏡に）か、撮れた 1 枚を出す */
function Ring({ color, color2, frac, spin, inside, at = GEOMETRY.center.ring }: {
  color: string; color2: string; frac: number; spin: boolean; inside: ReactNode; at?: ScanGeometry['ring'];
}) {
  return (
    <div style={abs({ left: at.left, top: at.top, width: 620, height: 620 })} data-face-scan-ring>
      <svg className={spin ? 'cfs-spin' : undefined} viewBox="0 0 620 620" width="620" height="620" style={abs({ inset: 0 })} aria-hidden="true">
        <circle cx="310" cy="310" r="304" fill="none" stroke={color} strokeWidth="1.5" strokeDasharray="110 46" strokeLinecap="round" opacity=".45" />
        <circle cx="310" cy="6" r="5" fill={color2} />
      </svg>
      <svg viewBox="0 0 620 620" width="620" height="620" style={abs({ inset: 0 })} aria-hidden="true">
        <circle cx="310" cy="310" r="276" fill="none" stroke="#2C4A78" strokeWidth="14" strokeDasharray="2 12.45" />
        <circle cx="310" cy="310" r="250" fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="8" />
        <circle className="cfs-arc" cx="310" cy="310" r="250" fill="none" stroke={color} strokeWidth="8" strokeLinecap="round"
          strokeDasharray={`${Math.round(Math.max(0, Math.min(1, frac)) * 1571)} 1571`} transform="rotate(-90 310 310)"
          style={{ filter: `drop-shadow(0 0 8px ${color})`, opacity: frac > 0 ? 1 : 0 }} />
      </svg>
      <div style={abs({ left: 90, top: 90, width: 440, height: 440, borderRadius: '50%', overflow: 'hidden', background: '#101B2E' })}>{inside}</div>
      <svg viewBox="0 0 620 620" width="620" height="620" style={abs({ inset: 0, pointerEvents: 'none' })} fill="none" stroke={color2} strokeWidth="3" strokeLinecap="round" aria-hidden="true">
        <path d="M148 196V148H196M424 148H472V196M472 424V472H424M196 472H148V424" opacity=".9" />
      </svg>
    </div>
  );
}

function Privacy({ text }: { text: string }) {
  return (
    <div style={abs({ left: 52, bottom: 44, display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, color: '#8CA3C0' })}>
      <LockIcon size={18} color="#8CA3C0" />{text}
    </div>
  );
}

const PRIMARY: CSSProperties = { border: 0, background: 'linear-gradient(180deg,#5AD2FF,#0A84FF)', color: '#021526', fontWeight: 900 };
const OUTLINE: CSSProperties = { background: 'transparent', border: '2px solid #3F5C86', color: '#C9D8EE', fontWeight: 700 };

function Intro({ busy, onStart, onDecline }: Pick<CounterFaceScanViewProps, 'busy' | 'onStart' | 'onDecline'>) {
  const { t } = useI18n();
  const point = (icon: ReactNode, key: TranslationKey) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <div style={{ flexShrink: 0, width: 46, height: 46, borderRadius: 12, background: 'rgba(76,201,255,.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{icon}</div>
      <span style={{ fontSize: 21, fontWeight: 500, lineHeight: 1.45 }}>{t(key)}</span>
    </div>
  );
  const icon = (d: ReactNode) => (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={CYAN} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
  );
  return (
    <>
      <div style={abs({ left: 64, top: 166, width: 500, height: 500 })}>
        <svg className="cfs-spin" viewBox="0 0 500 500" width="500" height="500" style={abs({ inset: 0 })} aria-hidden="true">
          <circle cx="250" cy="250" r="244" fill="none" stroke={CYAN} strokeWidth="1.5" strokeDasharray="90 38" strokeLinecap="round" opacity=".5" />
          <circle cx="250" cy="6" r="5" fill={CYAN2} />
        </svg>
        <svg className="cfs-spinr" viewBox="0 0 500 500" width="500" height="500" style={abs({ inset: 0 })} aria-hidden="true">
          <circle cx="250" cy="250" r="222" fill="none" stroke="#3C6FB5" strokeWidth="10" strokeDasharray="1.5 10.12" opacity=".8" />
        </svg>
        <div style={abs({ left: 50, top: 50, width: 400, height: 400, borderRadius: '50%', overflow: 'hidden', border: '1px solid rgba(76,201,255,.4)',
          background: 'radial-gradient(circle at 50% 42%,rgba(40,95,180,.45),rgba(8,16,30,.9) 72%)' })}>
          <svg className="cfs-mesh" viewBox="0 0 400 400" width="400" height="400" aria-hidden="true">
            <g fill="none" stroke={CYAN} strokeWidth="1.1" opacity=".8">{MESH_LINES}</g>
            <path d={MESH_DOTS} fill="none" stroke="#C4F0FF" strokeWidth="5.5" strokeLinecap="round" />
          </svg>
          <div className="cfs-sweep" style={abs({ left: 0, right: 0, height: 2, background: `linear-gradient(90deg,transparent,${CYAN2},transparent)`, boxShadow: '0 0 22px 4px rgba(76,201,255,.55)' })} />
        </div>
      </div>
      <div style={abs({ left: 620, top: 150, width: 530, display: 'flex', flexDirection: 'column' })}>
        <div className="cfs-mono" style={{ fontWeight: 700, fontSize: 15, color: CYAN, letterSpacing: '.22em' }}>{t('counterTablet.faceScan.intro.label')}</div>
        <h1 className="cfs-pre" style={{ margin: '14px 0 0', fontSize: 50, lineHeight: 1.28, fontWeight: 900, letterSpacing: '.02em' }} data-face-scan-head>{t('counterTablet.faceScan.intro.title')}</h1>
        <div style={{ marginTop: 30, display: 'flex', flexDirection: 'column', gap: 18 }}>
          {point(icon(<><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9.5 2.5h5" /></>), 'counterTablet.faceScan.intro.point1')}
          {point(icon(<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5" />), 'counterTablet.faceScan.intro.point2')}
          {point(icon(<><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>), 'counterTablet.faceScan.intro.point3')}
        </div>
        <div style={{ marginTop: 38, display: 'flex', gap: 18 }}>
          <button type="button" className="cfs-glow" disabled={busy} onClick={onStart} data-face-scan-action="start"
            style={{ ...PRIMARY, width: 300, height: 92, borderRadius: 46, fontSize: 32, letterSpacing: '.12em' }}>{t('counterTablet.faceScan.intro.start')}</button>
          <button type="button" disabled={busy} onClick={onDecline} data-face-scan-action="decline"
            style={{ ...OUTLINE, width: 190, height: 92, borderRadius: 46, fontSize: 25 }}>{t('counterTablet.faceScan.intro.decline')}</button>
        </div>
        <div style={{ marginTop: 20, fontSize: 17, color: '#8CA3C0' }} data-face-scan-auto-failed>{t('counterTablet.faceScan.intro.autoFailed')}</div>
      </div>
    </>
  );
}

function Scan({ frame, streak, videoRef, busy, onQuit, layout }: Pick<CounterFaceScanViewProps, 'frame' | 'streak' | 'videoRef' | 'busy' | 'onQuit'> & { layout: FaceScanLayout }) {
  const { t } = useI18n();
  const g = GEOMETRY[layout];
  const verdict = frame?.verdict ?? null;
  const adjust = faceScanMood(verdict) === 'adjust';
  const copy = faceScanCopy(verdict, layout);
  const color = adjust ? AMBER : CYAN;
  const color2 = adjust ? AMBER2 : CYAN2;
  const percent = adjust ? 0 : faceScanPercent(streak);
  return (
    <div data-face-scan-mood={adjust ? 'adjust' : 'hold'} data-face-scan-verdict={verdict ?? ''}>
      <Headline text={t(copy.head)} color={adjust ? AMBER2 : undefined} box={g.head} />
      {layout !== 'center' && <CameraMark side={layout} />}
      <Ring at={g.ring} color={color} color2={color2} frac={percent / 100} spin inside={
        <>
          <video ref={videoRef} className="cfs-video" autoPlay playsInline muted data-face-scan-video />
          {/* 合わせる目安の枠（直してほしい所が有る間だけ点線で見せる） */}
          {adjust && (
            <svg viewBox="0 0 400 400" width="440" height="440" style={abs({ inset: 0 })} aria-hidden="true">
              <ellipse cx="200" cy="182" rx="100" ry="122" fill="none" stroke={AMBER} strokeWidth="2.5" strokeDasharray="10 9" opacity=".95" />
            </svg>
          )}
          {!adjust && <div className="cfs-sweep" style={abs({ left: 0, right: 0, height: 2, background: `linear-gradient(90deg,transparent,${CYAN2},transparent)`, boxShadow: '0 0 22px 4px rgba(76,201,255,.55)' })} />}
        </>
      } />
      <Checklist states={faceScanChecks(frame)} at={g.check} />
      <Hud tag={adjust ? 'ADJUST' : 'HOLD'} tagColor={adjust ? AMBER : '#7F9BC0'} big={t(copy.big)} sub={t(copy.sub)} at={g.hud}>
        {adjust ? (
          <div className="cfs-pre" style={{ marginTop: 22, padding: '12px 14px', borderRadius: 12, border: '1px solid rgba(255,179,64,.45)', background: 'rgba(255,179,64,.08)', fontSize: 16, lineHeight: 1.55, color: AMBER2 }}>
            {t('counterTablet.faceScan.scan.note')}
          </div>
        ) : <Percent value={percent} color={CYAN} />}
      </Hud>
      <Privacy text={t('counterTablet.faceScan.scan.privacy')} />
      <button type="button" disabled={busy} onClick={onQuit} data-face-scan-action="quit"
        style={abs({ ...OUTLINE, right: 44, bottom: 32, minWidth: 176, height: 64, padding: '0 28px', borderRadius: 32, fontSize: 22 })}>{t('counterTablet.faceScan.scan.quit')}</button>
    </div>
  );
}

const Shot = ({ url, size }: { url: string | null; size: number }) => (
  url
    ? <img src={url} alt="" width={size} height={size} style={{ width: size, height: size, objectFit: 'cover', transform: 'scaleX(-1)', display: 'block' }} data-face-scan-shot />
    : <Silhouette size={size} />
);

function Lock({ shotUrl, layout }: Pick<CounterFaceScanViewProps, 'shotUrl'> & { layout: FaceScanLayout }) {
  const { t } = useI18n();
  const g = GEOMETRY[layout];
  const all = { one: 'okg', distance: 'okg', front: 'okg', light: 'okg', whole: 'okg' } as const;
  return (
    <>
      <Headline text={t('counterTablet.faceScan.lock.head')} color={GREEN2} box={g.head} />
      <Ring at={g.ring} color={GREEN} color2={GREEN2} frac={1} spin={false} inside={
        <>
          <Shot url={shotUrl} size={440} />
          <div className="cfs-flash" style={abs({ inset: 0, background: 'radial-gradient(circle,#FFFFFF,rgba(255,255,255,.4))' })} />
        </>
      } />
      <Checklist states={all} at={g.check} />
      <Hud tag="CAPTURED" tagColor={GREEN} big="OK" sub={t('counterTablet.faceScan.lock.sub')} at={g.hud}><Percent value={100} color={GREEN} /></Hud>
      <Privacy text={t('counterTablet.faceScan.scan.privacy')} />
    </>
  );
}

function Match({ shotUrl }: Pick<CounterFaceScanViewProps, 'shotUrl'>) {
  const { t } = useI18n();
  return (
    <>
      <Headline text={t('counterTablet.faceScan.match.head')} />
      <div style={abs({ left: 0, right: 0, top: 142, textAlign: 'center', fontSize: 22, color: '#C9D8EE' })}>{t('counterTablet.faceScan.match.sub')}</div>
      <div style={abs({ left: 96, top: 236, width: 340, height: 340 })}>
        <div className="cfs-halo" style={abs({ inset: 0, borderRadius: '50%', border: `2px solid ${GREEN}` })} />
        <svg viewBox="0 0 340 340" width="340" height="340" style={abs({ inset: 0 })} aria-hidden="true">
          <circle cx="170" cy="170" r="164" fill="none" stroke={GREEN} strokeWidth="5" style={{ filter: `drop-shadow(0 0 8px ${GREEN})` }} />
          <circle cx="170" cy="170" r="152" fill="none" stroke="#2C4A78" strokeWidth="8" strokeDasharray="2 9.9" />
        </svg>
        <div style={abs({ left: 30, top: 30, width: 280, height: 280, borderRadius: '50%', overflow: 'hidden', background: '#101B2E' })}><Shot url={shotUrl} size={280} /></div>
      </div>
      <div style={abs({ left: 96, top: 592, width: 340, textAlign: 'center', fontSize: 20, fontWeight: 700, color: GREEN2 })}>{t('counterTablet.faceScan.match.shot')}</div>
      <svg viewBox="0 0 220 400" width="220" height="400" style={abs({ left: 430, top: 206 })} fill="none" strokeLinecap="round" aria-hidden="true">
        <path className="cfs-flow" d="M6 200C80 200 110 90 214 90" stroke={CYAN} strokeWidth="2.5" strokeDasharray="6 14" opacity=".9" />
        <path className="cfs-flow" d="M6 200H214" stroke={CYAN2} strokeWidth="3" strokeDasharray="6 14" />
        <path className="cfs-flow" d="M6 200C80 200 110 310 214 310" stroke={CYAN} strokeWidth="2.5" strokeDasharray="6 14" opacity=".9" />
      </svg>
      <div className="cfs-mono" style={abs({ ...MONO_LABEL, left: 640, top: 200, color: '#7F9BC0' })}>REGISTERED</div>
      {/* 🔴 ただの絵（誰の顔でもない同じ人影 12 枚）。登録の写真・名前はこの頁に出さない */}
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="cfs-scan" style={abs({ left: 640 + (i % 4) * 122, top: 236 + Math.floor(i / 4) * 134, width: 108, height: 120, borderRadius: 14,
          border: '1.5px solid rgba(120,160,220,.28)', background: 'rgba(255,255,255,.04)', animationDelay: `${(i * 0.2167).toFixed(2)}s`,
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 9 })}>
          <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="16" r="9" fill="#5B769C" /><path d="M5 42c2-11 9-15 17-15s15 4 17 15Z" fill="#3F5880" /></svg>
          <span style={{ width: 62, height: 6, borderRadius: 3, background: '#3F5C86' }} /><span style={{ width: 40, height: 6, borderRadius: 3, background: '#2C4A78' }} />
        </div>
      ))}
      <div style={abs({ left: 640, top: 646, width: 474, height: 6, borderRadius: 3, background: 'rgba(255,255,255,.08)', overflow: 'hidden' })}>
        <div className="cfs-bar" style={abs({ top: 0, width: '40%', height: 6, borderRadius: 3, background: `linear-gradient(90deg,transparent,${CYAN},transparent)` })} />
      </div>
      <div style={abs({ left: 0, right: 0, bottom: 44, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, fontSize: 20, color: '#C9D8EE' })}>
        <LockIcon size={22} color={CYAN} />{t('counterTablet.faceScan.match.privacy')}
      </div>
    </>
  );
}

/** 「おかえりなさいませ ○○ 様」と はい／いいえ（D 稿 W82Jmhxp ①） */
function Hello({ shotUrl, greeting, busy, onConfirm, onDeny }: Pick<CounterFaceScanViewProps, 'shotUrl' | 'greeting' | 'busy' | 'onConfirm' | 'onDeny'>) {
  const { t } = useI18n();
  const g = faceGreetingView(greeting);
  const dash = t('counterTablet.faceScan.hello.unknown');
  const tiles: Array<{ label: string; value: string }> = [
    { label: t('counterTablet.faceScan.hello.lastVisit'), value: g.lastVisit ?? dash },
    { label: t('counterTablet.faceScan.hello.car'), value: g.plateTail ? t('counterTablet.faceScan.hello.carValue', { tail: g.plateTail }) : dash },
  ];
  return (
    <>
      <div style={abs({ left: 70, top: 196, width: 380, height: 380 })}>
        <div className="cfs-halo" style={abs({ inset: 0, borderRadius: '50%', border: `2px solid ${GREEN}` })} />
        <svg viewBox="0 0 380 380" width="380" height="380" style={abs({ inset: 0 })} aria-hidden="true">
          <circle cx="190" cy="190" r="184" fill="none" stroke={GREEN} strokeWidth="5" style={{ filter: `drop-shadow(0 0 10px ${GREEN})` }} />
          <circle cx="190" cy="190" r="170" fill="none" stroke="#2C4A78" strokeWidth="8" strokeDasharray="2 9.9" />
        </svg>
        <div style={abs({ left: 32, top: 32, width: 316, height: 316, borderRadius: '50%', overflow: 'hidden', background: '#101B2E' })}><Shot url={shotUrl} size={316} /></div>
        <div style={abs({ right: 18, bottom: 18, width: 76, height: 76, borderRadius: '50%', background: GREEN, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 0 24px ${GREEN}` })}>
          <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="#032B1F" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </div>
      </div>
      <div style={abs({ left: 510, top: 150, width: 620 })}>
        <div className="cfs-mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 36, padding: '0 16px', borderRadius: 18, border: `1.5px solid ${GREEN}`, color: GREEN2, fontSize: 17, fontWeight: 700, letterSpacing: '.12em' }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: GREEN, boxShadow: `0 0 8px ${GREEN}` }} />{t('counterTablet.faceScan.result.badge')}
        </div>
        <div style={{ marginTop: 18, fontSize: 30, fontWeight: 700, color: '#C9D8EE' }}>{t('counterTablet.faceScan.hello.welcome')}</div>
        <div style={{ marginTop: 4, height: 96, fontSize: g.name ? 78 : 56, lineHeight: '96px', fontWeight: 900, letterSpacing: '.04em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} data-face-scan-head>
          {g.name ? t('counterTablet.faceScan.hello.name', { name: g.name }) : t('counterTablet.faceScan.hello.nameless')}
        </div>
        <div style={{ marginTop: 22, display: 'flex', gap: 14 }}>
          {tiles.map(tile => (
            <div key={tile.label} style={{ width: 303, height: 108, borderRadius: 16, border: '1.5px solid rgba(120,160,220,.28)', background: 'rgba(255,255,255,.05)', padding: '16px 18px', boxSizing: 'border-box' }}>
              <div style={{ fontSize: 16, color: '#8CA3C0', whiteSpace: 'nowrap' }}>{tile.label}</div>
              <div style={{ marginTop: 8, fontSize: 32, fontWeight: 800, color: '#EAF2FF', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{tile.value}</div>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 34, fontSize: 28, fontWeight: 700 }}>{t('counterTablet.faceScan.hello.ask')}</div>
        <div style={{ marginTop: 18, display: 'flex', gap: 18 }}>
          <button type="button" className="cfs-glow" disabled={busy} onClick={() => onConfirm?.()} data-face-scan-action="confirm"
            style={{ border: 0, background: `linear-gradient(180deg,${GREEN2},${GREEN})`, color: '#032B1F', fontWeight: 900, width: 330, height: 92, borderRadius: 46, fontSize: 30, letterSpacing: '.06em' }}>{t('counterTablet.faceScan.hello.yes')}</button>
          <button type="button" disabled={busy} onClick={() => onDeny?.()} data-face-scan-action="deny"
            style={{ ...OUTLINE, width: 272, height: 92, borderRadius: 46, fontSize: 25 }}>{t('counterTablet.faceScan.hello.no')}</button>
        </div>
      </div>
      <div style={abs({ left: 0, right: 0, bottom: 40, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, fontSize: 18, color: '#8CA3C0' })}>
        <LockIcon size={20} color="#8CA3C0" />{t('counterTablet.faceScan.hello.foot')}
      </div>
    </>
  );
}

function CenterMessage({ color, color2, icon, title, sub, foot, spin = true, children }: {
  color: string; color2: string; icon: ReactNode; title: string; sub: string; foot: string; spin?: boolean; children?: ReactNode;
}) {
  return (
    <>
      <div style={abs({ left: 0, right: 0, top: children ? 118 : 156, display: 'flex', flexDirection: 'column', alignItems: 'center' })}>
        <div style={{ position: 'relative', width: 250, height: 250 }}>
          <svg className={spin ? 'cfs-spin' : undefined} viewBox="0 0 250 250" width="250" height="250" style={abs({ inset: 0 })} aria-hidden="true">
            <circle cx="125" cy="125" r="121" fill="none" stroke={color} strokeWidth="1.5" strokeDasharray="70 30" strokeLinecap="round" opacity=".55" />
            <circle cx="125" cy="4" r="4.5" fill={color2} />
          </svg>
          <svg viewBox="0 0 250 250" width="250" height="250" style={abs({ inset: 0 })} aria-hidden="true">
            <circle cx="125" cy="125" r="104" fill="none" stroke="#2C4A78" strokeWidth="10" strokeDasharray="2 9.67" />
            <circle cx="125" cy="125" r="88" fill="rgba(255,255,255,.04)" stroke={color} strokeWidth="5" style={{ filter: `drop-shadow(0 0 10px ${color})` }} />
          </svg>
          <div style={abs({ inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' })}>{icon}</div>
        </div>
        <h1 style={{ margin: '30px 0 0', padding: '0 40px', fontSize: 58, fontWeight: 900, letterSpacing: '.04em', lineHeight: 1.2, textAlign: 'center' }} data-face-scan-head>{title}</h1>
        <div className="cfs-pre" style={{ marginTop: 16, padding: '0 60px', fontSize: 27, lineHeight: 1.6, color: '#C9D8EE', textAlign: 'center' }}>{sub}</div>
        {children && <div style={{ marginTop: 34, display: 'flex', gap: 18, justifyContent: 'center' }}>{children}</div>}
      </div>
      <div style={abs({ left: 0, right: 0, bottom: 40, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, fontSize: 18, color: '#8CA3C0' })}>
        <LockIcon size={20} color="#8CA3C0" />{foot}
      </div>
    </>
  );
}

const bigIcon = (color: string, width: number, d: ReactNode) => (
  <svg width="96" height="96" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const ICON_DONE = bigIcon(GREEN, 2.4, <path d="M4.5 12.5l5 5L19.5 7" />);
const ICON_NO_CAMERA = (color: string) => bigIcon(color, 1.9, <><path d="M4 8.5h3l1.6-2.2h6.8L17 8.5h3v10H4z" /><circle cx="12" cy="13.2" r="3" /><path d="M3 3l18 18" /></>);
const ICON_WELCOME = bigIcon(GREEN, 1.9, <><path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z" /></>);
const ICON_STAFF = bigIcon(CYAN, 1.9, <><circle cx="9" cy="9" r="3.4" /><path d="M2.8 20c.8-3.6 3-5.4 6.2-5.4s5.4 1.8 6.2 5.4" /><path d="M15.5 4.5h5.5v5h-2.6l-1.9 1.8V9.5h-1z" /></>);

/** 頁ごとの地の光（位置と色） */
function glowOf(screen: FaceScanScreen, adjust: boolean, layout: FaceScanLayout): { at: string; tint: string } {
  switch (screen) {
    case 'intro': return { at: '52% 64% at 27% 52%', tint: TINT.cyan };
    case 'scan': return { at: GEOMETRY[layout].glowAt, tint: adjust ? TINT.amber : TINT.cyan };
    case 'lock': return { at: GEOMETRY[layout].glowAt, tint: TINT.green };
    case 'match': return { at: '60% 60% at 50% 52%', tint: TINT.cyan };
    case 'done':
    case 'thanks':
    case 'none':
      return { at: '48% 56% at 50% 38%', tint: TINT.green };
    case 'hello': return { at: '44% 60% at 24% 48%', tint: TINT.green };
    case 'retry': return { at: '48% 56% at 50% 38%', tint: TINT.amber };
    default: return { at: '48% 56% at 50% 38%', tint: TINT.cyan };
  }
}

export default function CounterFaceScanView(props: CounterFaceScanViewProps) {
  const { screen, companyName, frame, busy, layout = 'center' } = props;
  const { t } = useI18n();
  const scale = useStageScale();
  const adjust = screen === 'scan' && faceScanMood(frame?.verdict) === 'adjust';
  const glow = glowOf(screen, adjust, layout);

  let body: ReactNode;
  switch (screen) {
    case 'intro': body = <Intro busy={busy} onStart={props.onStart} onDecline={props.onDecline} />; break;
    case 'scan': body = <Scan frame={frame} streak={props.streak} videoRef={props.videoRef} busy={busy} onQuit={props.onQuit} layout={layout} />; break;
    case 'lock': body = <Lock shotUrl={props.shotUrl} layout={layout} />; break;
    case 'match': body = <Match shotUrl={props.shotUrl} />; break;
    case 'done':
      body = <CenterMessage color={GREEN} color2={GREEN2} icon={ICON_DONE} title={t('counterTablet.faceScan.done.title')} sub={t('counterTablet.faceScan.done.sub')} foot={t('counterTablet.faceScan.done.foot')} />;
      break;
    case 'retry':
      body = (
        <CenterMessage color={AMBER} color2={AMBER2} icon={ICON_NO_CAMERA(AMBER)} title={t('counterTablet.faceScan.retry.title')} sub={t('counterTablet.faceScan.retry.sub')} foot={t('counterTablet.faceScan.retry.foot')}>
          <button type="button" className="cfs-glow" disabled={busy} onClick={props.onRetry} data-face-scan-action="retry"
            style={{ ...PRIMARY, minWidth: 300, height: 88, padding: '0 36px', borderRadius: 44, fontSize: 30, letterSpacing: '.08em' }}>{t('counterTablet.faceScan.retry.again')}</button>
          <button type="button" disabled={busy} onClick={props.onWait} data-face-scan-action="wait"
            style={{ ...OUTLINE, minWidth: 230, height: 88, padding: '0 30px', borderRadius: 44, fontSize: 25 }}>{t('counterTablet.faceScan.retry.wait')}</button>
        </CenterMessage>
      );
      break;
    case 'hello':
      body = <Hello shotUrl={props.shotUrl} greeting={props.greeting} busy={busy} onConfirm={props.onConfirm} onDeny={props.onDeny} />;
      break;
    case 'thanks':
      body = <CenterMessage color={GREEN} color2={GREEN2} icon={ICON_DONE} title={t('counterTablet.faceScan.thanks.title')} sub={t('counterTablet.faceScan.thanks.sub')} foot={t('counterTablet.faceScan.done.foot')} />;
      break;
    case 'noted':
      body = <CenterMessage color={CYAN} color2={CYAN2} icon={ICON_STAFF} title={t('counterTablet.faceScan.noted.title')} sub={t('counterTablet.faceScan.noted.sub')} foot={t('counterTablet.faceScan.done.foot')} />;
      break;
    case 'many':
      body = <CenterMessage color={CYAN} color2={CYAN2} icon={ICON_STAFF} title={t('counterTablet.faceScan.many.title')} sub={t('counterTablet.faceScan.many.sub')} foot={t('counterTablet.faceScan.done.foot')} />;
      break;
    case 'none':
      body = <CenterMessage color={GREEN} color2={GREEN2} icon={ICON_WELCOME} title={t('counterTablet.faceScan.none.title')} sub={t('counterTablet.faceScan.none.sub')} foot={t('counterTablet.faceScan.done.foot')} />;
      break;
    case 'declined':
      body = <CenterMessage color={CYAN} color2={CYAN2} icon={ICON_STAFF} title={t('counterTablet.faceScan.declined.title')} sub={t('counterTablet.faceScan.declined.sub')} foot={t('counterTablet.faceScan.declined.foot')} />;
      break;
    case 'camera':
      body = <CenterMessage color={CYAN} color2={CYAN2} icon={ICON_NO_CAMERA(CYAN)} title={t('counterTablet.faceScan.camera.title')} sub={t('counterTablet.faceScan.camera.sub')} foot={t('counterTablet.faceScan.camera.foot')} />;
      break;
    default:
      body = <CenterMessage color={CYAN} color2={CYAN2} icon={ICON_STAFF} title={t('counterTablet.faceScan.failed.title')} sub={t('counterTablet.faceScan.failed.sub')} foot={t('counterTablet.faceScan.failed.foot')} />;
  }

  return (
    <div className="cfs-root" role="dialog" aria-modal="true" data-testid="face-scan-page" data-face-scan-screen={screen} data-face-scan-layout={layout}>
      <div className="cfs-stage" style={{ transform: `translate(-50%, -50%) scale(${scale})` }} data-face-scan-stage>
        <div className="cfs-dots" />
        <div style={abs({ inset: 0, background: `radial-gradient(${glow.at},rgba(${glow.tint},.6),rgba(4,7,13,0) 72%)`, transition: 'background 300ms linear' })} />
        <TopBar phase={faceScanPhase(screen)} companyName={companyName} />
        {/* 頁が替わるたびに中身を描き直して、ふわっと出す（key＝頁） */}
        <div key={screen} className="cfs-in" style={abs({ inset: 0 })}>{body}</div>
      </div>
    </div>
  );
}
