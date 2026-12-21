import { useEffect, useRef } from 'react';
import { trackCounterUx } from '../../hooks/useCounterUx';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import {
  PRICE_NOTIFY_SHOWN_AFTER_MS, priceNotifyCanToggle, priceNotifyLine, priceNotifyPopCanToggle, priceNotifyPopLine,
  type PriceNotifyLine, type PriceNotifyPopLine, type PriceNotifySwitch,
} from '../../utils/counterPriceNotify';

/**
 * 受付 iPad の「価格のお知らせ（SMS）」カード・札・小窓（裁定 306〔仮番〕第③便・D 稿 G7KHP25dkcCgZVZS3tAokd）。
 *
 * <p>🔴 判断（出すか・押せるか・どの一行か）は全部 `utils/counterPriceNotify.ts`。ここは並べるだけ。
 * 音は鳴らさない（任意の質問・係員を呼ぶ話ではない）。スイッチの状態は頁が受付ごとに持つ
 * （PC が送り直してカードが一度退いても、戻ったとき同じ状態で出る）。</p>
 */

/** 頁が DetailsFace へ渡す 1 か所（card＝表の席のカード／chip＝見出しの札） */
export interface CounterPriceNotifyView {
  kind: 'card' | 'chip';
  phoneMasked: string | null;
  sw: PriceNotifySwitch;
  /** カードが特典・機台・飲み物の大枠に覆われている（「聞いた」の 5 秒を数えない） */
  covered: boolean;
  onToggle: () => void;
  onShown: () => void;
}

const LINE_KEY: Record<PriceNotifyLine, TranslationKey> = {
  off: 'counterTablet.priceNotify.lineOff',
  saving: 'counterTablet.priceNotify.lineSaving',
  on: 'counterTablet.priceNotify.lineOn',
  failOn: 'counterTablet.priceNotify.lineFailOn',
  failOff: 'counterTablet.priceNotify.lineFailOff',
};

const LINE_TONE: Record<PriceNotifyLine, { bg: string; fg: string }> = {
  off: { bg: '#f5f5f7', fg: '#6e6e73' },
  saving: { bg: '#e8f2fd', fg: '#0062c4' },
  on: { bg: '#e9f6ec', fg: '#1a7f37' },
  failOn: { bg: '#fdecea', fg: '#b3261e' },
  failOff: { bg: '#fdecea', fg: '#b3261e' },
};

const POP_LINE_KEY: Record<PriceNotifyPopLine, TranslationKey> = {
  hint: 'counterTablet.priceNotify.popHint',
  saving: 'counterTablet.priceNotify.popSaving',
  stopped: 'counterTablet.priceNotify.popStopped',
  fail: 'counterTablet.priceNotify.popFail',
};

/** 大きいスイッチ（role=switch）。保存中は真ん中に止まって回る */
function BigSwitch({ s, w, h, knob, disabled, label, onPress, testId }: {
  s: PriceNotifySwitch; w: number; h: number; knob: number; disabled: boolean; label: string;
  onPress: () => void; testId: string;
}) {
  const saving = s.phase === 'saving';
  const pad = (h - knob) / 2;
  const left = saving ? (w - knob) / 2 : s.value ? w - knob - pad : pad;
  const bg = saving ? '#8fc1f5' : s.value ? '#34c759' : '#c7c7cc';
  return (
    <button type="button" role="switch" aria-checked={s.value} aria-disabled={disabled || undefined} aria-label={label}
      data-testid={testId} data-phase={s.phase}
      onClick={() => { if (!disabled) onPress(); }}
      className="relative shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-[#0071e3]/40"
      style={{ width: w, height: h, background: bg, cursor: disabled ? 'default' : 'pointer' }}>
      <span className="absolute rounded-full bg-white shadow-md transition-[left] duration-200"
        style={{ width: knob, height: knob, top: pad, left }}>
        {saving && (
          <span aria-hidden className="absolute inset-0 m-auto animate-spin rounded-full border-4 border-[#8fc1f5] border-t-[#0062c4]"
            style={{ width: Math.round(knob * 0.42), height: Math.round(knob * 0.42) }} />
        )}
      </span>
    </button>
  );
}

function Dot() {
  return <span aria-hidden className="mt-[9px] shrink-0 rounded-full bg-[#0071e3]" style={{ width: 10, height: 10 }} />;
}

/**
 * 明細の表の席に重ねるカード（親が `absolute inset-0` で席の寸法を渡す・下の帯と合計は 1px も動かない＝裁定 111）。
 * 「聞いた」は隠れずに 5 秒載ったときだけ 1 回（covered の間は数え直し）。
 */
export function CounterPriceNotifyCard({ phoneMasked, sw, covered, onToggle, onShown, side = false }: {
  /** 「お受け取り」画面の右の席（細長い）。<b>文は 1 字も変えない</b> —— 同意した文言の版（PRICE_NOTIFY_TEXT_VERSION）が同じなので */
  side?: boolean;
  phoneMasked: string | null;
  sw: PriceNotifySwitch;
  covered: boolean;
  onToggle: () => void;
  onShown: () => void;
}) {
  const { t } = useI18n();
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  useEffect(() => {
    if (covered) return;
    const id = window.setTimeout(() => onShownRef.current(), PRICE_NOTIFY_SHOWN_AFTER_MS);
    return () => window.clearTimeout(id);
  }, [covered]);
  const line = priceNotifyLine(sw);
  const tone = LINE_TONE[line];
  const canToggle = priceNotifyCanToggle(sw);
  const bigSwitch = (w: number, h: number) => (
    <BigSwitch s={sw} w={w} h={h} knob={h - 12} disabled={!canToggle} label={t('counterTablet.priceNotify.switch')}
      testId="counter-price-notify-switch" onPress={() => { trackCounterUx('TAP', 'price-notify-switch'); onToggle(); }} />
  );
  if (side) {
    return (
      <div className="counter-face-in flex w-full flex-col gap-3 rounded-[20px] border bg-white"
        style={{ borderColor: '#d2d2d7', padding: '18px 18px 16px' }}
        data-testid="counter-price-notify-card" data-side="yes" role="region" aria-label={t('counterTablet.priceNotify.title1') + t('counterTablet.priceNotify.title2')}>
        <div className="flex flex-wrap items-center gap-2 text-[15px]">
          <span className="rounded-full bg-[#f5f5f7] px-3 py-0.5 font-semibold text-[#6e6e73]">{t('counterTablet.priceNotify.tag')}</span>
          <span className="font-semibold text-[#6e6e73]">{t('counterTablet.priceNotify.for')}</span>
        </div>
        <p className="text-[21px] font-extrabold leading-snug text-[#1d1d1f]" data-testid="counter-price-notify-title">
          {t('counterTablet.priceNotify.title1')}<br />{t('counterTablet.priceNotify.title2')}
        </p>
        <ul className="flex flex-col gap-1 text-[16px] leading-snug text-[#1d1d1f]">
          <li className="flex flex-wrap items-baseline gap-x-2">
            <span>
              {t('counterTablet.priceNotify.to')}{' '}
              <b className="tabular-nums" data-testid="counter-price-notify-phone">{phoneMasked ?? '—'}</b>
            </span>
            {/* 折り返すときは注記ごと次の行へ（「番／号」と 1 字だけ残さない） */}
            <span className="text-[14px] text-[#6e6e73]">{t('counterTablet.priceNotify.toNote')}</span>
          </li>
          <li>{t('counterTablet.priceNotify.max')}</li>
          <li style={{ textWrap: 'balance' }}>{t('counterTablet.priceNotify.stop')}</li>
        </ul>
        <div className="flex items-center justify-between gap-3 rounded-[16px] bg-[#f5f5f7] px-4 py-3">
          <span className="flex min-w-0 flex-col">
            <span className="text-[22px] font-extrabold leading-tight text-[#1d1d1f]">{t('counterTablet.priceNotify.switch')}</span>
            <span className="text-[17px] font-bold" style={{ color: sw.value ? '#1a7f37' : '#6e6e73' }}>
              {sw.value ? t('counterTablet.priceNotify.on') : t('counterTablet.priceNotify.off')}
            </span>
          </span>
          {bigSwitch(124, 70)}
        </div>
        {/* 状態の一行は 2 行ぶんの席に固定（字と色だけ替わる＝裁定 111） */}
        <div aria-live="polite" data-testid="counter-price-notify-line" data-line={line}
          className="flex shrink-0 items-center rounded-xl px-4 text-[15px] font-semibold leading-snug"
          style={{ height: 56, background: tone.bg, color: tone.fg }}>
          <span style={{ textWrap: 'balance' }}>{t(LINE_KEY[line])}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="counter-face-in flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-white"
      style={{ borderColor: '#d2d2d7', padding: '24px 26px 20px' }}
      data-testid="counter-price-notify-card" role="region" aria-label={t('counterTablet.priceNotify.title1') + t('counterTablet.priceNotify.title2')}>
      <div className="grid min-h-0 flex-1" style={{ gridTemplateColumns: '1fr 268px', gap: 26 }}>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center gap-2" style={{ fontSize: 17 }}>
            <span className="rounded-full bg-[#f5f5f7] px-3 py-0.5 font-semibold text-[#6e6e73]">{t('counterTablet.priceNotify.tag')}</span>
            <span className="font-semibold text-[#6e6e73]">{t('counterTablet.priceNotify.for')}</span>
          </div>
          <p className="font-extrabold leading-tight text-[#1d1d1f]" style={{ fontSize: 30, minHeight: 78 }} data-testid="counter-price-notify-title">
            {t('counterTablet.priceNotify.title1')}<br />{t('counterTablet.priceNotify.title2')}
          </p>
          <ul className="flex flex-col gap-2 text-[#1d1d1f]" style={{ fontSize: 20 }}>
            <li className="flex gap-3">
              <Dot />
              <span className="min-w-0">
                {t('counterTablet.priceNotify.to')}{' '}
                <b className="tabular-nums" data-testid="counter-price-notify-phone">{phoneMasked ?? '—'}</b>
                <span className="ml-2 text-[#6e6e73]" style={{ fontSize: 16 }}>{t('counterTablet.priceNotify.toNote')}</span>
              </span>
            </li>
            <li className="flex gap-3"><Dot /><span>{t('counterTablet.priceNotify.max')}</span></li>
            <li className="flex gap-3"><Dot /><span>{t('counterTablet.priceNotify.stop')}</span></li>
          </ul>
        </div>
        <div className="flex flex-col items-center justify-center gap-4 rounded-[18px] bg-[#f5f5f7]">
          <span className="font-extrabold text-[#1d1d1f]" style={{ fontSize: 26 }}>{t('counterTablet.priceNotify.switch')}</span>
          {bigSwitch(148, 84)}
          <span className="font-bold tabular-nums" style={{ fontSize: 20, color: sw.value ? '#1a7f37' : '#6e6e73' }}>
            {sw.value ? t('counterTablet.priceNotify.on') : t('counterTablet.priceNotify.off')}
          </span>
        </div>
      </div>
      {/* 状態の一行は 58px の席に固定（字と色だけ替わる＝裁定 111） */}
      <div aria-live="polite" data-testid="counter-price-notify-line" data-line={line}
        className="mt-4 flex shrink-0 items-center rounded-xl px-5 font-semibold"
        style={{ height: 58, fontSize: 20, background: tone.bg, color: tone.fg }}>
        <span className="truncate">{t(LINE_KEY[line])}</span>
      </div>
    </div>
  );
}

/**
 * 受け取っている客の札（見出しの行の右端の空いた席に置く）。押すと宿主が小窓を開く。
 * 小窓は宿主の頁の根（relative）に浮かべる —— 札の親は入場の transform を持つので、そこに absolute を置くと位置がずれる。
 */
export function CounterPriceNotifyChip({ sw, open, onOpen }: { sw: PriceNotifySwitch; open: boolean; onOpen: () => void }) {
  const { t } = useI18n();
  const off = !sw.value && sw.phase !== 'saving';
  return (
    <button type="button" data-testid="counter-price-notify-chip" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { trackCounterUx('TAP', 'price-notify-chip'); onOpen(); }}
      className="inline-flex items-center whitespace-nowrap rounded-full px-4 font-bold"
      style={{ height: 40, fontSize: 17, background: off ? '#f5f5f7' : '#e8f2fd', color: off ? '#6e6e73' : '#0071e3' }}>
      {off ? t('counterTablet.priceNotify.chipOff') : t('counterTablet.priceNotify.chip')}
    </button>
  );
}

/** 札を押すと出る小窓（止めるだけ・浮き層＝他は動かない・裁定 111） */
export function CounterPriceNotifyPop({ phoneMasked, sw, onToggle, onClose }: {
  phoneMasked: string | null;
  sw: PriceNotifySwitch;
  onToggle: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const popLine = priceNotifyPopLine(sw);
  const canToggle = priceNotifyPopCanToggle(sw);
  return (
    <div role="dialog" aria-label={t('counterTablet.priceNotify.popTitle')} data-testid="counter-price-notify-pop"
      className="absolute flex flex-col gap-4 rounded-[18px] bg-white p-6 shadow-2xl ring-1 ring-black/5"
      style={{ right: 24, top: 100, width: 440, zIndex: 8 }}>
      <p className="font-extrabold text-[#1d1d1f]" style={{ fontSize: 22 }}>{t('counterTablet.priceNotify.popTitle')}</p>
      <div className="flex items-center justify-between gap-4">
        <span className="min-w-0 text-[#1d1d1f]" style={{ fontSize: 19 }}>
          {/* 状態と番号は 2 行に分ける。1 行に続けると日本語で「受け取っていま／す」と語の途中で折れた（2026-12-21 実測） */}
          <b className="block">{sw.value ? t('counterTablet.priceNotify.popOn') : t('counterTablet.priceNotify.popOff')}</b>
          {phoneMasked && <span className="block whitespace-nowrap tabular-nums text-[#6e6e73]">{phoneMasked}</span>}
        </span>
        <BigSwitch s={sw} w={112} h={64} knob={52} disabled={!canToggle} label={t('counterTablet.priceNotify.popTitle')}
          testId="counter-price-notify-pop-switch" onPress={() => { trackCounterUx('TAP', 'price-notify-pop-switch'); onToggle(); }} />
      </div>
      <div aria-live="polite" data-testid="counter-price-notify-pop-line" data-line={popLine}
        className="flex items-center rounded-xl px-4 font-semibold"
        style={{
          height: 50, fontSize: 17,
          background: popLine === 'fail' ? '#fdecea' : popLine === 'saving' ? '#e8f2fd' : '#f5f5f7',
          color: popLine === 'fail' ? '#b3261e' : popLine === 'saving' ? '#0062c4' : '#6e6e73',
        }}>
        {t(POP_LINE_KEY[popLine])}
      </div>
      <button type="button" data-testid="counter-price-notify-pop-close"
        onClick={() => { trackCounterUx('TAP', 'price-notify-pop-close'); onClose(); }}
        className="rounded-xl bg-[#f5f5f7] font-bold text-[#1d1d1f]" style={{ height: 52, fontSize: 19 }}>
        {t('counterTablet.priceNotify.close')}
      </button>
    </div>
  );
}
