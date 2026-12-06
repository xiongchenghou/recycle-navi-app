import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { forceReleaseCounterDevice, getCounterDeviceOccupancy } from '../../api/counter';
import {
  resolveOccupancyFace, type CounterDeviceOccupancyDto, type OccupancyFace,
} from '../../utils/counterDeviceOccupancy';

/**
 * 受付端末 1 台の「いま何が押さえているか」と強制解放（BOARD #41・Q-20260926-06）。
 *
 * <p>大王: 断電・再起動・どのタブが押さえているか分からないとき、一押しでその端末を空にしたい
 * （押し間違えたら消えるのは承知）。それでも<b>二度確かめる</b> —— 1 度目で何が消えるかを言い、
 * 2 度目で撃つ。「やめる」が出口。判断は `resolveOccupancyFace`。</p>
 */
export default function CounterDeviceOccupancy({ deviceId }: { deviceId: string }) {
  const { t } = useI18n();
  const [dto, setDto] = useState<CounterDeviceOccupancyDto | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setDto(await getCounterDeviceOccupancy(deviceId));
    } catch {
      setDto(null);   // 読めなければ何も言わない（空いていると嘘をつかないよう、釦も出さない）
    }
  }, [deviceId]);

  useEffect(() => { void load(); }, [load]);

  const face: OccupancyFace = resolveOccupancyFace(dto, new Date());
  if (dto == null || face.kind === 'FREE') return null;

  const release = async () => {
    setBusy(true);
    try {
      const n = await forceReleaseCounterDevice(deviceId);
      toast.success(t('counterDevice.forceRelease.done', { count: String(n) }));
      setConfirming(false);
      await load();
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('counterDevice.forceRelease.failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-1 text-xs" data-testid={`counter-device-occupancy-${deviceId}`}>
      <p className="font-bold text-amber-700 dark:text-amber-400">
        {face.live
          ? t('counterDevice.occupancy.live', {
            plate: face.live.plateNo ?? '—',
            step: face.live.stepKey ? t(face.live.stepKey) : '—',
            minutes: face.live.sinceMinutes == null ? '—' : String(face.live.sinceMinutes),
            who: face.live.operatorName ?? '—',
          })
          : face.resident
            ? t('counterDevice.occupancy.resident', { plate: face.resident.plateNo ?? '—', minutes: face.resident.minutes == null ? '—' : String(face.resident.minutes) })
            : t('counterDevice.occupancy.none')}
        {face.suspendedCount > 0 && ` ${t('counterDevice.occupancy.suspended', { count: String(face.suspendedCount) })}`}
      </p>
      {!confirming ? (
        <Button variant="danger" className="mt-1" onClick={() => setConfirming(true)}
          data-testid={`counter-device-force-release-${deviceId}`}>
          {t('counterDevice.forceRelease.button')}
        </Button>
      ) : (
        <div className="mt-1 rounded border border-red-300 p-2 dark:border-red-800" role="alertdialog"
          aria-label={t('counterDevice.forceRelease.button')}>
          <p className="text-content">{t('counterDevice.forceRelease.confirm')}</p>
          <div className="mt-2 flex gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void release()}
              data-testid={`counter-device-force-release-confirm-${deviceId}`}>
              {t('counterDevice.forceRelease.confirmButton')}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
              {t('counterDevice.forceRelease.cancel')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
