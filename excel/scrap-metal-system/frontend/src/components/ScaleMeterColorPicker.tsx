import { useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/useI18n';
import { useLayer } from '../hooks/useLayer';
import Modal from './ui/Modal';
import {
  deriveScaleMeterFace, hexHueLightness, isLightScaleMeterHex, hslHex, safeScaleMeterBase, SCALE_METER_PICK_LIGHTNESS_MAX, SCALE_METER_PICK_LIGHTNESS_MIN,
  SCALE_METER_PICK_PRESETS, SCALE_METER_PICK_SATURATION, type ScaleMeterFace,
} from '../utils/scaleMeterColor';

const LAYER = 'scale-meter-color-picker';
const CHIP_LABEL = {
  ground: 'slip.meterColor.pick.chip.ground', window: 'slip.meterColor.pick.chip.window', frame: 'slip.meterColor.pick.chip.frame',
  text: 'slip.meterColor.pick.chip.text', dim: 'slip.meterColor.pick.chip.dim', stable: 'slip.meterColor.pick.chip.stable',
  moving: 'slip.meterColor.pick.chip.moving', button: 'slip.meterColor.pick.chip.button',
} as const;
type ChipKey = keyof typeof CHIP_LABEL;
const HUE_STEP = 5;
const LIGHTNESS_STEP = 2;

/** 色板の中の小さな計器（安定／変動）。本物と同じ変数の意味で、値は選んでいる色から出したもの */
function PreviewCard({ face, state, label, value, steps }: { face: ScaleMeterFace; state: 'ready' | 'moving'; label: string; value: string; steps: string }) {
  const tone = face[state];
  const glow = face.glow === '0%' ? 'none' : `0 0 14px color-mix(in srgb, ${tone} ${face.glow}, transparent)`;
  return (
    <div data-testid={`scale-meter-pick-preview-${state}`} className="flex flex-col gap-1.5 rounded-lg p-2.5"
      style={{ background: `linear-gradient(180deg, ${face.bgTop}, ${face.bgBottom})`, border: `1px solid ${face.line}`, color: face.text }}>
      <div className="flex h-5 items-center gap-2 text-xs font-extrabold">
        <span style={{ color: face.strong }}>{label}</span>
        <span className="inline-flex h-5 items-center gap-1 rounded-full px-2" style={{ color: tone, border: `1px solid color-mix(in srgb, ${tone} 50%, transparent)`, background: `color-mix(in srgb, ${tone} 14%, transparent)` }}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: tone }} />{value}
        </span>
      </div>
      <div className="flex h-12 items-baseline justify-end gap-1 rounded-md px-2"
        style={{ background: `color-mix(in srgb, ${tone} 7%, ${face.window})`, border: `1px solid color-mix(in srgb, ${tone} 28%, ${face.windowLine})`, boxShadow: face.inset }}>
        <span className="text-4xl font-extrabold leading-[48px] tabular-nums" style={{ color: tone, textShadow: glow }}>1,240</span>
        <span className="text-sm font-extrabold" style={{ color: face.dim }}>kg</span>
      </div>
      <div className="flex h-7 items-center justify-between text-xs">
        <span style={{ color: face.dim }}>{steps}</span>
        <span className="inline-flex h-7 items-center rounded-md px-2.5 font-extrabold" style={{ background: face.btnBg, color: face.btnFg }}>F8</span>
      </div>
    </div>
  );
}

/** 横長の 1 本（色あい・明るさ）。ネイティブの input は使わない（大王の規則・見た目を揃える） */
function Strip({ testId, label, value, min, max, step, background, display, onChange }: {
  testId: string; label: string; value: number; min: number; max: number; step: number; background: string; display: string; onChange: (v: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const at = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    onChange(Math.round(min + f * (max - min)));
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    at(e.clientX);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.buttons === 1) at(e.clientX);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    onChange(Math.max(min, Math.min(max, value + (e.key === 'ArrowRight' ? step : -step))));
  };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between text-xs font-semibold text-content-secondary"><span>{label}</span><span className="tabular-nums">{display}</span></div>
      <div ref={ref} data-testid={testId} role="slider" tabIndex={0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value}
        className="relative h-7 cursor-pointer touch-none rounded-md border border-line outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        style={{ background }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onKeyDown={onKeyDown}>
        <span aria-hidden="true" className="pointer-events-none absolute top-[-3px] h-[32px] w-2 -translate-x-1/2 rounded border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.45)]"
          style={{ left: `${((value - min) / (max - min)) * 100}%` }} />
      </div>
    </div>
  );
}

const clampPickHl = ([h, l]: [number, number]): [number, number] =>
  [h, Math.min(SCALE_METER_PICK_LIGHTNESS_MAX, Math.max(SCALE_METER_PICK_LIGHTNESS_MIN, l))];

/**
 * 大秤の色の「自選」（D 草稿 v4・大王 11-22「大秤颜色色盘也得让我可以换任意一种颜色」）。
 * 頁の中の色板（ブラウザの取色器は出さない）: よく使う 27 色＋色あい・明るさの 2 本。右で計器の見え方がすぐ変わる。
 * 「この色にする」で初めて憶える。「やめる」・Esc・外を押すと何も変えずに閉じる（元の色のまま）。
 */
export default function ScaleMeterColorPicker({ initialHex, onApply, onClose }: { initialHex: string; onApply: (hex: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  useLayer(LAYER, true);
  const [draft, setDraft] = useState(initialHex);
  // 既定の白 #ffffff は明るさ 100＝帯の上限(97)の外。帯の内へ寄せて始める（aria-valuenow が上限を超えない）
  const [hl, setHl] = useState<[number, number]>(() => clampPickHl(hexHueLightness(initialHex)));
  const [hue, lightness] = hl;
  const face = deriveScaleMeterFace(draft);
  const safe = safeScaleMeterBase(draft);
  const isLightFace = isLightScaleMeterHex(draft);

  const fromSliders = (h: number, l: number) => { setHl([h, l]); setDraft(hslHex(h, SCALE_METER_PICK_SATURATION, l)); };
  const fromPreset = (hex: string) => { setDraft(hex); setHl(clampPickHl(hexHueLightness(hex))); };

  const hueBg = `linear-gradient(90deg, ${[0, 60, 120, 180, 240, 300, 360].map(h => hslHex(h, 45, lightness > 50 ? 80 : 30)).join(', ')})`;
  const lightBg = `linear-gradient(90deg, ${hslHex(hue, 40, 8)}, ${hslHex(hue, 40, 50)}, ${hslHex(hue, 40, 97)})`;
  const chips: [ChipKey, string][] = [
    ['ground', face.bgBottom], ['window', face.window], ['frame', face.lineStrong], ['text', face.text], ['dim', face.dim],
    ['stable', face.ready], ['moving', face.moving], ['button', face.btnBg],
  ];

  return createPortal(
    <Modal title={t('slip.meterColor.pick.title')} onClose={onClose} maxWidth="max-w-3xl">
      <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_280px]" data-testid="scale-meter-color-picker">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-content-secondary">{t('slip.meterColor.pick.presets')}</span>
            <div className="grid grid-cols-9 gap-1.5" role="group" aria-label={t('slip.meterColor.pick.presets')}>
              {SCALE_METER_PICK_PRESETS.map(c => (
                <button key={c} type="button" data-testid={`scale-meter-pick-${c.slice(1)}`} title={c.toUpperCase()} aria-label={c.toUpperCase()}
                  aria-pressed={c === draft}
                  className="h-7 rounded-md border border-line aria-pressed:outline aria-pressed:outline-2 aria-pressed:outline-offset-1 aria-pressed:outline-blue-600"
                  style={{ backgroundColor: c }} onClick={() => fromPreset(c)} />
              ))}
            </div>
          </div>
          <Strip testId="scale-meter-pick-hue" label={t('slip.meterColor.pick.hue')} value={hue} min={0} max={360} step={HUE_STEP}
            background={hueBg} display={`${hue}°`} onChange={h => fromSliders(h, lightness)} />
          <Strip testId="scale-meter-pick-lightness" label={t('slip.meterColor.pick.lightness')} value={lightness}
            min={SCALE_METER_PICK_LIGHTNESS_MIN} max={SCALE_METER_PICK_LIGHTNESS_MAX} step={LIGHTNESS_STEP}
            background={lightBg} display={`${lightness}%`} onChange={l => fromSliders(hue, l)} />
          {/* 選んだ色の札と説明。地を寄せたときの一言も同じ 2 行の枠の中（出たり消えたりで下を動かさない＝111） */}
          <div className="flex min-h-[40px] items-start gap-2 text-xs text-content-secondary">
            <span className="inline-block h-5 w-5 shrink-0 rounded border border-line" style={{ backgroundColor: draft }} />
            <span>
              <b className="font-mono text-content-heading" data-testid="scale-meter-pick-hex">{draft.toUpperCase()}</b>{' '}
              {t(isLightFace ? 'slip.meterColor.pick.kindLight' : 'slip.meterColor.pick.kindDark')}
              {safe !== draft && (
                <span data-testid="scale-meter-pick-adjusted">
                  {' '}{t('slip.meterColor.pick.adjusted', { hex: safe.toUpperCase(), dir: t(isLightFace ? 'slip.meterColor.pick.lighter' : 'slip.meterColor.pick.darker') })}
                </span>
              )}
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold text-content-secondary">{t('slip.meterColor.pick.preview')}</span>
          <PreviewCard face={face} state="ready" label={t('slip.meterColor.pick.scale')} value={t('slip.meterColor.pick.stable')} steps={t('slip.meterColor.pick.steps')} />
          <PreviewCard face={face} state="moving" label={t('slip.meterColor.pick.scale')} value={t('slip.meterColor.pick.movingState')} steps={t('slip.meterColor.pick.steps')} />
          <div className="flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-content-secondary" data-testid="scale-meter-pick-derived">
            {chips.map(([k, c]) => (
              <span key={k} className="inline-flex items-center gap-1">
                <i className="inline-block h-3 w-3 rounded-sm border border-line" style={{ backgroundColor: c } as CSSProperties} />
                {t(CHIP_LABEL[k])}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
        <button type="button" data-testid="scale-meter-pick-cancel" onClick={onClose}
          className="h-10 rounded-lg border border-line px-4 text-sm font-semibold text-content-heading hover:bg-surface-hover">
          {t('slip.meterColor.pick.cancel')}
        </button>
        <button type="button" data-testid="scale-meter-pick-use" onClick={() => onApply(draft)}
          className="h-10 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">
          {t('slip.meterColor.pick.use')}
        </button>
      </div>
    </Modal>,
    document.body,
  );
}
