import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Modal from '../ui/Modal';
import { Button } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { translate } from '../../i18n';
import { answerDispatchPrompt, useCounterDeviceStore, type DispatchCandidate } from '../../stores/useCounterDeviceStore';
import { counterNetworkLabelKey, dispatchConfirmKey, isCautionDispatchDevice, isNewDispatchDevice, shiftClock } from '../../utils/counterShift';
import { COUNTER_TODAY_PATH } from '../../utils/counterStrip';
import { useAuthStore } from '../../stores/useAuthStore';
import { SharedCodeBox } from './CounterOpenBanner';
import ReservedSlot from '../ui/ReservedSlot';

/**
 * 「OCR へ渡す」の前に出す枠（大王 2026-10-19 草稿 v1 ③④）。画面に 1 つだけ（Layout に置く）。
 *
 * <ul>
 *   <li>④ この PC がまだ平板を選んでいない →「どの端末へ送りますか？」。選ぶまで送れない。
 *       🔴 1 台しか居なくても押させる（PC は自分では選ばない）。選んだことが初めの確かめを兼ねる</li>
 *   <li>③ この PC から初めて送る端末 → 青の確かめ。別のネットワーク・今日だけの端末なら黄色・重い文言・「確かめた」</li>
 *   <li>🔴 営業中なのにつながっている OCR 端末が 0 台 → 送らない。つなぎ方の 3 手と今日のコード・既定の焦点は「閉じる」。
 *       端末がつながると枠が自分で「つながりました」に変わり、青い「OCR へ渡す」で渡せる（大王 2026-10-20 ④⑤）</li>
 * </ul>
 *
 * <p>判断は {@code ensureDispatchReady} / {@code utils/counterShift.ts} が持つ。ここは描くだけ。</p>
 */
export default function CounterDispatchPrompt() {
  const { t } = useI18n();
  const prompt = useCounterDeviceStore((s) => s.prompt);
  const confirmed = useCounterDeviceStore((s) => s.confirmed);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => { setPicked(null); }, [prompt]);

  if (!prompt) return null;
  const cancel = () => answerDispatchPrompt(null);

  if (prompt.kind === 'none') return <NoTerminalPrompt onClose={cancel} />;
  if (prompt.kind === 'connected') {
    const name = prompt.device.name ?? '';
    return (
      <Modal title={t('counterDispatch.connectedTitle', { name })} onClose={cancel} maxWidth="max-w-lg">
        <div className="space-y-3 p-4" data-testid="pc-dispatch-connected">
          <p className="text-content-primary">{t('counterDispatch.connectedBody')}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={cancel}>{t('common.close')}</Button>
            <Button autoFocus onClick={() => answerDispatchPrompt(prompt.device.id)}>{t('counterHandoff.send')}</Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (prompt.kind === 'pick') {
    const pickedDevice = prompt.candidates.find((d) => d.id === picked);
    return (
      <Modal title={t('counterDispatch.pickTitle')} onClose={cancel} maxWidth="max-w-lg">
        <div className="space-y-3 p-4" data-testid="pc-dispatch-pick">
          <p className="text-sm text-content-secondary">{t('counterDispatch.pickBody')}</p>
          <div className="space-y-2" role="radiogroup" aria-label={t('counterDispatch.pickTitle')}>
            {prompt.candidates.map((d) => (
              <label key={d.id}
                className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 min-h-touch ${rowTone(d)} ${picked === d.id ? 'ring-2 ring-blue-600' : ''}`}>
                <input type="radio" name="pc-dispatch-pick" checked={picked === d.id} onChange={() => setPicked(d.id)}
                  aria-label={`${d.name ?? ''} ${t(counterNetworkLabelKey(d.network))}`} />
                <span className="font-bold">{d.name}</span>
                {isNewDispatchDevice(dispatchConfirmKey(d), confirmed) && <NewBadge label={t('counterToday.newBadge')} />}
                {d.todayOnly && <TodayOnlyBadge />}
                <span className="tabular-nums text-sm text-content-secondary">{shiftClock(d.joinedAt)}</span>
                <NetworkLabel device={d} />
              </label>
            ))}
          </div>
          <ReservedSlot heightClass="h-10">{pickedDevice?.network === 'OTHER' && (
            <p data-no-jump="reserved" className="text-sm font-bold text-amber-800 dark:text-amber-300" data-testid="pc-dispatch-other-note">
              {t('counterToday.otherNote')}
            </p>
          )}</ReservedSlot>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={cancel}>{t('counterDispatch.cancel')}</Button>
            <Button disabled={!pickedDevice} onClick={() => pickedDevice && answerDispatchPrompt(pickedDevice.id)}>
              {t('counterDispatch.pickSend')}
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  const d = prompt.device;
  // 別のネットワーク・今日だけの端末は黄色の重い確かめ（草稿 v2「今日だけの端末は黄色・初めて送るときに一度確認」）
  const other = isCautionDispatchDevice(d);
  const otherBody = d.network === 'OTHER' ? 'counterDispatch.confirmOtherBody' : 'counterDispatch.confirmTodayBody';
  const name = d.name ?? '';
  const time = shiftClock(d.joinedAt);
  return (
    <Modal title={t(other ? 'counterDispatch.confirmOtherTitle' : 'counterDispatch.confirmTitle', { name })} onClose={cancel} maxWidth="max-w-lg">
      <div className="p-4">
        <div data-testid="pc-dispatch-confirm" data-tone={other ? 'other' : 'same'}
          className={`space-y-3 rounded-lg border-2 p-3 ${other ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40' : 'border-blue-600'}`}>
          <p className={other ? 'font-bold text-amber-900 dark:text-amber-200' : 'text-content-primary'}>
            {t(other ? otherBody : d.network === 'SAME' ? 'counterDispatch.confirmBody' : 'counterDispatch.confirmBodyUnknown', { time })}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={cancel}>{t('counterDispatch.cancel')}</Button>
            <Button onClick={() => answerDispatchPrompt(d.id)}>
              {t(other ? 'counterDispatch.confirmOtherSend' : 'counterDispatch.confirmSend', { name })}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** 営業中なのにつながっている端末が無い（④）。送っていない・この単は残っている・つなぎ方と今日のコード */
function NoTerminalPrompt({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const code = useCounterDeviceStore((s) => s.terminalStatus?.code ?? null);
  const isAdmin = useAuthStore((s) => s.role === 'ADMIN');
  const goTerminals = () => { onClose(); navigate(COUNTER_TODAY_PATH); };
  return (
    <Modal title={t('counterDispatch.noneTitle')} onClose={onClose} maxWidth="max-w-xl">
      <div className="space-y-3 p-4" data-testid="pc-dispatch-none">
        <p className="text-content-primary">{t('counterDispatch.noneBody')}</p>
        <ol className="list-decimal space-y-1 pl-6 text-content-primary">
          <li>{t('counterDispatch.noneStep1')}</li>
          <li>{t('counterDispatch.noneStep2')}</li>
          {/* 平板の釦の名前は平板に出る日本語の原字（中文・English の画面でも同じ字を探せるように） */}
          <li>{t(code?.kind === 'TODAY' || (!code && !isAdmin) ? 'counterDispatch.noneStep3Today' : 'counterDispatch.noneStep3', {
            register: translate('ja-JP', 'counter.choose.register'), today: translate('ja-JP', 'counter.choose.today') })}</li>
        </ol>
        {code && <div className="flex justify-center"><SharedCodeBox code={code} large /></div>}
        <p className="text-sm text-content-secondary">{t('counterDispatch.noneAuto')}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" data-leave-guard="" onClick={goTerminals} className="min-h-touch font-bold text-blue-700 dark:text-blue-300"
            data-testid="pc-dispatch-none-terminals">
            {t(isAdmin ? 'counterDispatch.noneRegisterLink' : 'counterDispatch.noneViewLink')}
          </button>
          <Button variant="secondary" autoFocus onClick={onClose}>{t('common.close')}</Button>
        </div>
      </div>
    </Modal>
  );
}

function rowTone(d: Pick<DispatchCandidate, 'network' | 'todayOnly'>): string {
  return isCautionDispatchDevice(d) ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40' : 'border-line';
}

/** 今日だけの端末（0:00 で切れる）。草稿 v2 の黄色の札 */
export function TodayOnlyBadge() {
  const { t } = useI18n();
  return (
    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-bold text-amber-900 dark:bg-amber-900/60 dark:text-amber-100">
      {t('counterTerminals.todayOnlyBadge')}
    </span>
  );
}

export function NewBadge({ label }: { label: string }) {
  return <span className="rounded bg-blue-600 px-1.5 py-0.5 text-xs font-bold text-white">{label}</span>;
}

export function NetworkLabel({ device }: { device: Pick<DispatchCandidate, 'network'> }) {
  const { t } = useI18n();
  const tone = device.network === 'SAME' ? 'text-emerald-700 dark:text-emerald-300'
    : device.network === 'OTHER' ? 'font-bold text-amber-800 dark:text-amber-300' : 'text-content-secondary';
  return <span className={`text-sm ${tone}`}>{t(counterNetworkLabelKey(device.network))}</span>;
}
