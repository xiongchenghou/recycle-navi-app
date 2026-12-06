import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import PageHeader from '../components/PageHeader';
import WatchOcrScreenButton from '../components/counter/WatchOcrScreenButton';
import { Alert, Badge, Button, Card } from '../components/ui';
import { useI18n } from '../i18n/useI18n';
import { getApiErrorMessage } from '../api/client';
import {
  closeCounterShift,
  listCounterShifts,
  openCounterShift,
  type CounterShift,
} from '../api/counter';
import {
  canOpenTestShift,
  dispatchConfirmKey,
  formatJoinCode,
  isCautionDispatchDevice,
  isNewDispatchDevice,
  lastSeenAgo,
  shiftClock,
  splitTodayShifts,
  type CounterShiftMode,
} from '../utils/counterShift';
import { useAuthStore } from '../stores/useAuthStore';
import { chooseDispatchDevice, refreshCounterDispatch, useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { NetworkLabel, NewBadge, TodayOnlyBadge } from '../components/counter/CounterDispatchPrompt';
import RegisteredTerminalsPanel from '../components/counter/RegisteredTerminalsPanel';
import ReservedSlot from '../components/ui/ReservedSlot';
import FloatingNotice from '../components/ui/FloatingNotice';

/** iPad が入ってくるのを待つ間の読み直し。入った瞬間に一覧へ出したい */
const REFRESH_MS = 5_000;

/**
 * 今日の受付（V123・大王 2026-09-21 裁定・09-27 草稿 G・BOARD #66）。
 *
 * <p>朝「営業開始」→ 🔴 登録した端末（V166・草稿 v2）が自動でつながる。未登録の端末は 6 桁で
 * 「登録する」か「今日だけ使う」（どちらも名前が要る）。名前の無い端末を作らない（09-21 の反省は守る）。
 * 🔴 PC は端末を自分では選ばない —— 一覧の名前・ネットワーク・「新」を見て操作員が選び、PC が覚える（大王 2026-10-19 ③）。
 * 「テスト開始」は押した人だけの回で、その人の「iPad へ渡す」だけがテストの iPad へ届き、作った物に「テスト」の印が付く。</p>
 *
 * <p>判断（どの回を出すか・送り先）は {@code utils/counterShift.ts} の純関数が持つ。</p>
 */
export default function CounterTodayPage() {
  const { t } = useI18n();
  const role = useAuthStore((s) => s.role);
  const [shifts, setShifts] = useState<CounterShift[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const dispatchId = useCounterDeviceStore((s) => s.dispatch?.deviceId ?? null);
  const confirmed = useCounterDeviceStore((s) => s.confirmed);

  const load = useCallback(async () => {
    try {
      setShifts(await listCounterShifts());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const open = async (mode: CounterShiftMode) => {
    setBusy(true);
    try {
      await openCounterShift(mode);
      await load();
      void refreshCounterDispatch();
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('counterToday.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  const close = async (shiftId: string) => {
    setBusy(true);
    try {
      await closeCounterShift(shiftId);
      setConfirming(null);
      await load();
      void refreshCounterDispatch();
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('counterToday.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  // 「この PC から送る」を押した＝この端末で合っていると確かめた（「新」も外れる）
  const choose = (device: CounterShift['devices'][number], testMode: boolean) => {
    chooseDispatchDevice({ id: device.id, registeredTerminalId: device.registeredTerminalId ?? null, testMode });
  };
  const now = Date.now();

  const { live, test } = splitTodayShifts(shifts ?? []);

  const shiftCard = (shift: CounterShift) => {
    const isTest = shift.mode === 'TEST';
    return (
      <Card
        className={isTest ? 'border-2 border-orange-500' : 'border-2 border-emerald-600'}
        data-testid={`counter-shift-${shift.mode}`}
      >
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={isTest ? 'orange' : 'emerald'} size="md">
              {t(isTest ? 'counterToday.test' : 'counterToday.live')}
            </Badge>
            <span className="text-sm text-content-secondary">
              {t('counterToday.openedAt', { time: shiftClock(shift.openedAt), name: shift.openedBy })}
            </span>
          </div>
          {/* テストの回はコード。営業の回は二段の上線の第 1 段の間だけ後端がコードを返す（第 2 段は null） */}
          {shift.code ? (
            <>
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="text-content-secondary">{t(isTest ? 'counterToday.code' : 'counterToday.liveCode')}</span>
                <span
                  className="text-5xl font-extrabold tracking-[0.18em] tabular-nums"
                  data-testid={`counter-shift-code-${shift.mode}`}
                >
                  {formatJoinCode(shift.code)}
                </span>
              </div>
              <p className="text-sm text-content-secondary">{t(isTest ? 'counterToday.testCodeHint' : 'counterToday.liveCodeHint')}</p>
            </>
          ) : (
            <p className="text-sm text-content-secondary">{t('counterToday.liveNoCode')}</p>
          )}

          <div>
            <p className="font-bold mb-1">{t('counterToday.devices')}</p>
            {shift.devices.length === 0 ? (
              <p className="text-sm text-content-secondary" data-testid="counter-shift-no-devices">
                {t('counterToday.noDevices')}
              </p>
            ) : (
              <>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-content-secondary">
                    <th className="py-1 pr-2 font-medium">{t('counterToday.devices')}</th>
                    <th className="py-1 pr-2 font-medium">{t('counterToday.joinedAt')}</th>
                    <th className="py-1 pr-2 font-medium">{t('counterToday.lastSeen')}</th>
                    <th className="py-1 pr-2 font-medium">{t('counterToday.network')}</th>
                    <th className="py-1 font-medium">{t('counterToday.sendFromThisPc')}</th>
                  </tr>
                </thead>
                <tbody>
                  {shift.devices.map((d) => {
                    const ago = lastSeenAgo(d.lastSeenAt, now);
                    return (
                      <tr key={d.id}
                        className={`border-t border-line ${isCautionDispatchDevice(d) ? 'bg-amber-50 dark:bg-amber-950/40' : ''}`}
                        data-testid="counter-shift-device" data-network={d.network ?? 'UNKNOWN'}>
                        <td className="py-1 pr-2 font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            {d.name}
                            {isNewDispatchDevice(dispatchConfirmKey(d), confirmed) && <NewBadge label={t('counterToday.newBadge')} />}
                            {d.todayOnly && <TodayOnlyBadge />}
                          </span>
                        </td>
                        <td className="py-1 pr-2 tabular-nums">{shiftClock(d.joinedAt)}</td>
                        <td className="py-1 pr-2 tabular-nums">{'clock' in ago ? ago.clock : t(ago.key, { n: ago.n })}</td>
                        <td className="py-1 pr-2"><NetworkLabel device={d} /></td>
                        <td className="py-1">
                          {/* 小さい丸は <label> で包んで的を広げる（front-end の規則）。🔴 既定では選ばない */}
                          <label className="inline-flex items-center gap-2 cursor-pointer max-md:min-h-touch">
                            <input
                              type="radio"
                              name={`dispatch-${shift.id}`}
                              checked={dispatchId === d.id}
                              onChange={() => choose(d, isTest)}
                            />
                            <span className="sr-only">{t('counterToday.sendFromThisPc')}</span>
                          </label>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <ReservedSlot heightClass="h-10">{shift.devices.some((d) => d.network === 'OTHER') && (
                <p data-no-jump="reserved" className="mt-1 text-sm font-bold text-amber-800 dark:text-amber-300" data-testid="counter-today-other-note">
                  {t('counterToday.otherNote')}
                </p>
              )}</ReservedSlot>
              </>
            )}
          </div>

          {confirming === shift.id ? (
            <div className="flex flex-wrap items-center gap-2" data-testid="counter-shift-confirm">
              <span className="text-sm font-medium">{t('counterToday.confirmClose')}</span>
              <Button variant="danger" disabled={busy} onClick={() => void close(shift.id)}>
                {t('counterToday.confirmYes')}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => setConfirming(null)}>
                {t('counterToday.cancel')}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => setConfirming(shift.id)}
                data-testid={`counter-shift-close-${shift.mode}`}
              >
                {t(isTest ? 'counterToday.closeTest' : 'counterToday.close')}
              </Button>
              <span className="text-xs text-content-secondary">{t('counterToday.closeHint')}</span>
            </div>
          )}
        </div>
      </Card>
    );
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <PageHeader title={t('counterToday.title')} subtitle={t('counterToday.subtitle')}
        actions={<WatchOcrScreenButton className="min-h-touch text-sm" />} />

      <FloatingNotice>{loadFailed && <Alert data-no-jump="float" variant="warning">{t('counterToday.loadFailed')}</Alert>}</FloatingNotice>

      {live ? shiftCard(live) : (
        <Card>
          <div className="p-4">
            <Button
              size="lg"
              disabled={busy || shifts === null}
              onClick={() => void open('LIVE')}
              data-testid="counter-shift-start-LIVE"
            >
              {t('counterToday.startLive')}
            </Button>
          </div>
        </Card>
      )}

      {/* テストの回を開くのは管理者だけ（権限監査 F5・判断は utils/counterShift.ts）。操作員には口を出さない */}
      {test ? shiftCard(test) : canOpenTestShift(role) && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            className="border-orange-500 text-orange-700 dark:text-orange-300"
            disabled={busy || shifts === null}
            onClick={() => void open('TEST')}
            data-testid="counter-shift-start-TEST"
          >
            {t('counterToday.startTest')}
          </Button>
          <span className="text-xs text-content-secondary">{t('counterToday.startTestHint')}</span>
        </div>
      )}

      <RegisteredTerminalsPanel />
    </div>
  );
}
