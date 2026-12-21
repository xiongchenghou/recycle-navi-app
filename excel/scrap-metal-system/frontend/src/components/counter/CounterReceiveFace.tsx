import type { ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { DRINK_FREEZE_SRC } from '../../utils/counterDrinkBigBox';
import type { CounterDrinkNotice } from '../../utils/counterDrinkPerk';
import {
  counterReceiveAmountPx, counterReceiveSeats, type CounterReceiveStepState, type CounterReceiveView,
} from '../../utils/counterReceiveView';
import '../../styles/counter-receive.css';

/**
 * 「確定する」の後の「お受け取り」画面（大王 2026-12-21・草稿 PdJywwsAKPCoebN57Umim6 の 1）。
 *
 * <p>何を出すかは全部 {@code utils/counterReceiveView.ts}。ここは並べるだけ。明細の頁の見出しの行の下に
 * <b>重ねる</b>（表も合計も下に測ったまま居る）ので、「明細を見る」で外しても何も動かない（裁定 111）。</p>
 */
export function CounterReceiveFace({ view, top, colW, narrow, note, pop, drink, drinkQuiet, side, onSeeDetails }: {
  view: CounterReceiveView;
  /** 見出しの行の下端（px）。見出しと「お忘れ物」の席は隠さない */
  top: number;
  colW: number;
  narrow: boolean;
  /** 差し引きの一文（印紙代・ゴミ代）。大きい字が合計と違う便だけ */
  note?: string;
  /** 確定した直後の 1 回だけ金額を弾ませる */
  pop: boolean;
  drink: CounterDrinkNotice | null;
  /** 正中の大枠が出ている間（文は透明・場所は動かさない） */
  drinkQuiet: boolean;
  /** 価格のお知らせ／口コミの札（view.side が price・review の便に呼び出し側が渡す） */
  side?: ReactNode;
  onSeeDetails: () => void;
}) {
  const { t } = useI18n();
  const seats = counterReceiveSeats(colW, narrow, view.side != null);
  const centered = view.side == null || seats.stacked;
  return (
    <div className="absolute inset-x-px bottom-px z-[7] mx-auto flex max-w-[1022px] flex-col overflow-y-auto overscroll-contain rounded-b-[19px] bg-white px-6 pb-4 pt-2"
      style={{ top }} data-testid="counter-receive" data-side={view.side ?? 'none'}>
      <div className="grid flex-1 items-center"
        style={{ gridTemplateColumns: seats.stacked || view.side == null ? 'minmax(0,1fr)' : 'minmax(0,1.35fr) minmax(0,1fr)', gap: seats.gap }}>
        <div className={`flex min-w-0 flex-col ${centered ? 'items-center text-center' : ''}`}>
          <p className="font-semibold text-[#6e6e73]" style={{ fontSize: 'clamp(16px,2vw,20px)' }} data-testid="counter-receive-label">
            {t(view.labelKey)}
          </p>
          <p className={`crv-amount whitespace-nowrap font-bold tabular-nums ${view.collect ? 'text-[#c93400]' : 'text-[#1d1d1f]'}`}
            style={{ fontSize: counterReceiveAmountPx(view.amount, seats.leftW), lineHeight: 1.05, letterSpacing: '-.02em' }}
            data-pop={pop ? 'yes' : undefined} data-testid="counter-receive-amount">
            {view.amount}
          </p>
          {note && <p data-no-jump="initial" className="mt-2 text-[15px] leading-snug text-[#6e6e73]" data-testid="counter-receive-note">{note}</p>}
          <ol className="mt-[26px] grid w-full max-w-[560px] grid-cols-3" data-testid="counter-receive-steps">
            {view.steps.map((s, i) => (
              <li key={s.key} className="relative flex flex-col items-center gap-2 text-center" data-step={s.key} data-state={s.state}
                aria-current={s.state === 'now' ? 'step' : undefined}>
                {i > 0 && (
                  <span aria-hidden className="absolute top-[19px] h-[3px] transition-colors duration-300"
                    style={{ left: 'calc(-50% + 26px)', right: 'calc(50% + 26px)', background: s.state === 'todo' ? '#d2d2d7' : '#16a34a' }} />
                )}
                <StepMark state={s.state} />
                <span className={`font-semibold leading-tight ${s.state === 'todo' ? 'text-[#6e6e73]' : 'text-[#1d1d1f]'}`}
                  style={{ fontSize: 'clamp(14px,1.7vw,18px)' }}>{t(s.labelKey)}</span>
              </li>
            ))}
          </ol>
          {/* 席は 3 行ぶん固定（英語は 3 段目で 1 行増える。縦は中央寄せなので、伸びると金額まで動く＝裁定 111） */}
          <p role="status" aria-live="polite" className="mt-5 font-bold tabular-nums text-[#1d1d1f]"
            style={{ fontSize: 'clamp(17px,2.2vw,23px)', lineHeight: 1.5, minHeight: '4.5em' }} data-testid="counter-receive-message">
            {view.message.map(m => <span key={m.key} className="block" style={{ textWrap: 'balance' }}>{t(m.key, m.params)}</span>)}
          </p>
        </div>
        {view.side === 'drink' && drink ? (
          <div className="flex min-w-0 flex-col items-center gap-3 rounded-[20px] bg-[#ecfdf5] px-5 py-[22px] text-center"
            data-testid="counter-details-drink" data-drink-pay={drink.pay}>
            {/* 止め絵だけ（動画は正中の大枠が 1 回だけ流し、ここへ縮む） */}
            <img src={DRINK_FREEZE_SRC} alt={t('counterTablet.details.drinkVideo')} data-testid="counter-details-drink-still"
              className="aspect-[4/3] w-full max-w-[320px] rounded-2xl bg-white object-cover" />
            <p className={`font-bold leading-snug text-[#1d1d1f] transition-opacity duration-300 ${drinkQuiet ? 'opacity-0' : 'opacity-100'}`}
              style={{ fontSize: 'clamp(17px,2.1vw,22px)' }} data-quiet={drinkQuiet} data-testid="counter-details-drink-text">
              {/* 2 文を 1 文ずつの行にする（続けて書くと「その／間に」で折れる）。句は大枠と同じもの */}
              <span className="block">{t('counterTablet.details.drinkBigLine1')}</span>
              <span className="mt-1 block font-semibold" style={{ fontSize: 'clamp(15px,1.75vw,18px)', textWrap: 'balance' }}>{t(drink.pay === 'CASH' ? 'counterTablet.details.drinkBigCash' : 'counterTablet.details.drinkBigSlip')}</span>
            </p>
          </div>
        ) : view.side != null ? <div className="min-w-0">{side}</div> : null}
      </div>
      <div className="mt-3 flex shrink-0 items-center gap-4" style={{ minHeight: 48 }}>
        <button type="button" onClick={onSeeDetails} data-testid="counter-receive-see-details"
          className="min-h-[48px] shrink-0 rounded-xl border border-[#d2d2d7] bg-white px-5 text-[17px] font-semibold text-[#0071e3]">
          {t('counterTablet.receive.seeDetails')}
        </button>
        {view.foot && (
          <span className="ml-auto min-w-0 text-right text-[16px] font-semibold leading-snug text-[#0058b0]" data-testid="counter-receive-foot" data-foot={view.foot}>
            {t(view.foot === 'drink' ? 'counterTablet.details.drinkBigLine1' : 'counterTablet.receive.nextFaster')}
          </span>
        )}
      </div>
    </div>
  );
}

function StepMark({ state }: { state: CounterReceiveStepState }) {
  return (
    <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full border-[3px] transition-colors duration-300"
      style={{
        borderColor: state === 'done' ? '#16a34a' : state === 'now' ? '#0071e3' : '#d2d2d7',
        background: state === 'done' ? '#16a34a' : '#fff',
      }}>
      {state === 'done' && (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      )}
      {state === 'now' && <span className="crv-beat h-3.5 w-3.5 rounded-full bg-[#0071e3]" />}
    </span>
  );
}
