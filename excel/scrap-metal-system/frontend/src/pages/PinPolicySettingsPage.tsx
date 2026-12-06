import { useCallback, useEffect, useReducer, useState } from 'react';
import { toast } from 'sonner';
import { authApi, type PinStatusRow, type PinPolicyDTO } from '../api/auth';
import { getApiErrorMessage } from '../api/client';
import { useAuthStore } from '../stores/useAuthStore';
import { usePinPolicyStore, type PinPolicy } from '../stores/usePinPolicyStore';
import { pinPolicyChoices, IDLE_LOCK_CHOICES, toSavedPaths } from '../utils/pinPolicyChoices';
import { isPaused, pausedMinutesLeft, PAUSE_CHOICES } from '../utils/pinPause';
import { Alert, Button, Card, Spinner } from '../components/ui';
import PageHeader from '../components/PageHeader';
import { useConfirm } from '../hooks/useConfirm';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';
import ReservedSlot from '../components/ui/ReservedSlot';
import SelectField from '../components/ui/SelectField';

/**
 * PIN の関所の<b>会社の方針</b>を決める画面（ADMIN 限定・V51）。
 *
 * 🔴 <b>この画面自身は必ず PIN で守られる</b>（`ALWAYS_PIN_PROTECTED`）。
 * 守らないと「この端末に座った誰か」がここへ来て保護を全部切れてしまう。
 *
 * ⚠️ 自分の PIN を変えるのは別画面 `/settings/pin`。あちらは PIN で守らない
 * （守ると PIN を忘れた人が入れず、入れないから直せない自己ロックになる）。
 */
/** サーバの DTO（任意項目つき）を store の形へ揃える */
function toPolicy(d: PinPolicyDTO): PinPolicy {
  return {
    protectedPaths: d.protectedPaths,
    idleLockSeconds: d.idleLockSeconds,
    pinMaxAgeDays: d.pinMaxAgeDays,
    pausedUntil: d.pausedUntil ?? null,
    pausedBy: d.pausedBy ?? null,
  };
}

const IDLE_LABEL_KEYS: Record<(typeof IDLE_LOCK_CHOICES)[number]['seconds'], TranslationKey> = {
  30: 'pinPolicy.idle.option.30',
  60: 'pinPolicy.idle.option.60',
  180: 'pinPolicy.idle.option.180',
  300: 'pinPolicy.idle.option.300',
  600: 'pinPolicy.idle.option.600',
  1800: 'pinPolicy.idle.option.1800',
  3600: 'pinPolicy.idle.option.3600',
};

const PAUSE_LABEL_KEYS: Record<(typeof PAUSE_CHOICES)[number]['hours'], TranslationKey> = {
  1: 'pinPolicy.pause.option.1',
  4: 'pinPolicy.pause.option.4',
  8: 'pinPolicy.pause.option.8',
  24: 'pinPolicy.pause.option.24',
};

export default function PinPolicySettingsPage() {
  const { t } = useI18n();
  const policy = usePinPolicyStore(s => s.policy);
  const loadPolicy = usePinPolicyStore(s => s.load);
  const setPolicy = usePinPolicyStore(s => s.set);
  const canReset = useAuthStore(s => s.canResetOthersPin);

  const choices = pinPolicyChoices();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [idle, setIdle] = useState(policy.idleLockSeconds);
  const [maxAge, setMaxAge] = useState(policy.pinMaxAgeDays);
  const [saving, setSaving] = useState(false);

  const [rows, setRows] = useState<PinStatusRow[] | null>(null);
  const [resetting, setResetting] = useState<number | null>(null);
  const [pausing, setPausing] = useState(false);
  // 残り時間の表示を毎分書き換えるための刻み
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);

  const paused = isPaused(policy.pausedUntil);
  const remainingMinutes = pausedMinutesLeft(policy.pausedUntil);
  const remainingHours = Math.floor(remainingMinutes / 60);
  const remainingMinutePart = remainingMinutes % 60;
  const pausedLeft = remainingHours > 0
    ? t('pinPolicy.pause.remaining.hoursMinutes', { hours: remainingHours, minutes: remainingMinutePart })
    : t('pinPolicy.pause.remaining.minutes', { minutes: remainingMinutePart });

  useEffect(() => { void loadPolicy(true); }, [loadPolicy]);

  // 方針が届いたら画面へ写す。⚠️ 決め打ち初期値のまま保存すると設定が戻る
  // （PinSettingsPage で実際に起きた Fix 5 と同じ形）。
  useEffect(() => {
    setSelected(new Set(policy.protectedPaths));
    setIdle(policy.idleLockSeconds);
    setMaxAge(policy.pinMaxAgeDays);
  }, [policy]);

  // ⚠️ void を付ける。`useEffect(loadStatus, [])` と書くと Promise が返り、
  // React はそれを cleanup 関数と解釈しようとして警告を出す。
  const loadStatus = useCallback(() => {
    authApi.getPinStatus()
      .then(res => setRows(res.data))
      .catch(err => toast.error(getApiErrorMessage(err, t('pinPolicy.error.status'))));
  }, [t]);
  useEffect(() => { loadStatus(); }, [loadStatus]);

  const toggle = (to: string, locked: boolean) => {
    if (locked) return;
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(to)) next.delete(to); else next.add(to);
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await authApi.savePinPolicy({
        protectedPaths: toSavedPaths(selected),
        idleLockSeconds: idle,
        pinMaxAgeDays: maxAge,
      });
      setPolicy(toPolicy(res.data));
      toast.success(t('pinPolicy.success.save'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('pinPolicy.error.save')));
    } finally {
      setSaving(false);
    }
  };

  const doPause = async (hours: number) => {
    setPausing(true);
    try {
      const res = await authApi.pausePinPolicy(hours);
      setPolicy(toPolicy(res.data));
      toast.success(t('pinPolicy.success.pause', { hours }));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('pinPolicy.error.pause')));
    } finally {
      setPausing(false);
    }
  };

  const doResume = async () => {
    setPausing(true);
    try {
      const res = await authApi.resumePinPolicy();
      setPolicy(toPolicy(res.data));
      toast.success(t('pinPolicy.success.resume'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('pinPolicy.error.resume')));
    } finally {
      setPausing(false);
    }
  };

  const { ask, dialog } = useConfirm();
  const resetPin = async (row: PinStatusRow) => {
    if (!(await ask({
      variant: 'warning',
      title: t('pinPolicy.reset.confirmTitle', { name: row.name }),
      message: t('pinPolicy.reset.confirmBody'),
      cancelText: t('ui.confirm.stop'),
      confirmText: t('pinPolicy.reset.confirmOk'),
    }))) return;
    setResetting(row.operatorId);
    try {
      await authApi.resetOthersPin(row.operatorId);
      toast.success(t('pinPolicy.reset.success', { name: row.name }));
      loadStatus();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('pinPolicy.reset.error')));
    } finally {
      setResetting(null);
    }
  };

  return (
    <div className="system-page" data-system-page="PinPolicySettingsPage">
      {dialog}
      <PageHeader title={t('pinPolicy.title')} subtitle={t('pinPolicy.subtitle')} />
      {/*
        底の導線の分は PageTransition（PAGE_BOTTOM_NAV_SPACE）が全画面まとめて空ける。ここで足すと二重になる
        （以前は 375×812 で最終行が 28px 隠れるため、この画面だけ max-md:pb-24 で逃げていた）。
      */}
      <div className="px-4 pb-8 md:px-6 md:pb-6 space-y-5 max-w-3xl">

        {/*
          🔴 一時停止。**この画面自体が常に PIN で守られている**ので、止めるには
          一度 PIN を通す必要がある。スイッチが関所の外にあったら、座った人が
          最初にこれを押すだけで関所は無意味になる。
        */}
        <Card className={`p-5 space-y-3 ${paused ? 'border-2 border-state-warning-fg' : ''}`}>
          <h2 className="font-semibold text-content-primary">{t('pinPolicy.pause.title')}</h2>
          {paused ? (
            <>
              <Alert variant="warning">
                <b>{t('pinPolicy.pause.active', { remaining: pausedLeft })}</b>
                <br />
                {t('pinPolicy.pause.activeDescription')}
                {policy.pausedBy && <><br />{t('pinPolicy.pause.pausedBy', { name: policy.pausedBy })}</>}
              </Alert>
              <Button size="lg" onClick={doResume} disabled={pausing} className="max-md:min-h-[48px]">
                {pausing ? '…' : t('pinPolicy.pause.resumeNow')}
              </Button>
            </>
          ) : (
            <>
              <p className="system-note text-xs text-content-tertiary leading-relaxed">
                {t('pinPolicy.pause.descriptionLead')}
                <b>{t('pinPolicy.pause.descriptionEmphasis')}</b>{t('pinPolicy.pause.descriptionTail')}
              </p>
              <div className="flex flex-wrap gap-2">
                {PAUSE_CHOICES.map(c => (
                  <Button key={c.hours} variant="secondary" size="sm"
                          disabled={pausing} onClick={() => doPause(c.hours)}
                          className="max-md:min-h-touch">
                    {t(PAUSE_LABEL_KEYS[c.hours])}
                  </Button>
                ))}
              </div>
            </>
          )}
        </Card>

        <Card className="p-5 space-y-4">
          <h2 className="font-semibold text-content-primary">{t('pinPolicy.paths.title')}</h2>
          <p className="system-note text-xs text-content-tertiary leading-relaxed">
            {t('pinPolicy.paths.descriptionLead')}<b>{t('pinPolicy.paths.descriptionEmphasis')}</b>{t('pinPolicy.paths.descriptionTail')}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
            {choices.map(c => (
              <label
                key={c.to}
                className={`system-choice flex items-center gap-3 rounded-lg px-3 max-md:min-h-touch py-2 -m-0
                            ${c.locked ? 'opacity-60' : 'cursor-pointer hover:bg-surface-hover'}`}
              >
                <input
                  type="checkbox"
                  className="w-4 h-4 shrink-0"
                  checked={c.locked || selected.has(c.to)}
                  disabled={c.locked}
                  onChange={() => toggle(c.to, c.locked)}
                />
                <span className="text-sm text-content-primary">{t(c.labelKey)}</span>
                {c.adminOnly && <span className="system-caption text-[10px] text-content-tertiary">{t('pinPolicy.paths.adminOnly')}</span>}
                {c.locked && <span className="system-caption text-[10px] text-content-tertiary">{t('pinPolicy.paths.alwaysRequired')}</span>}
              </label>
            ))}
          </div>
          <ReservedSlot heightClass="h-16">{selected.size === 0 && (
            <Alert data-no-jump="reserved" variant="warning">
              {t('pinPolicy.paths.noneWarning')}
            </Alert>
          )}</ReservedSlot>
        </Card>

        <Card className="p-5 space-y-4">
          <h2 className="font-semibold text-content-primary">{t('pinPolicy.idle.title')}</h2>
          <p className="system-note text-xs text-content-tertiary leading-relaxed">
            {t('pinPolicy.idle.descriptionLead')}<b>{t('pinPolicy.idle.descriptionEmphasis')}</b>{t('pinPolicy.idle.descriptionTail')}
          </p>
          <SelectField
            className="system-field w-full max-w-xs rounded-lg border border-line bg-surface-card px-3 max-md:min-h-touch py-2 text-sm text-content-primary"
            value={idle}
            onChange={e => setIdle(Number(e.target.value))}
          >
            {IDLE_LOCK_CHOICES.map(c => (
              <option key={c.seconds} value={c.seconds}>{t(IDLE_LABEL_KEYS[c.seconds])}</option>
            ))}
          </SelectField>
        </Card>

        <Card className="p-5 space-y-4">
          <h2 className="font-semibold text-content-primary">{t('pinPolicy.expiry.title')}</h2>
          <p className="system-note text-xs text-content-tertiary leading-relaxed">
            {t('pinPolicy.expiry.description')}
          </p>
          <div className="flex items-center gap-2">
            <input
              type="number" min={1} max={365}
              className="system-field w-24 rounded-lg border border-line bg-surface-card px-3 max-md:min-h-touch py-2 text-sm text-content-primary"
              value={maxAge}
              onChange={e => setMaxAge(Number(e.target.value))}
            />
            <span className="text-sm text-content-secondary">{t('pinPolicy.expiry.daysUnit')}</span>
          </div>
        </Card>

        <Button size="lg" onClick={save} disabled={saving} className="w-full sm:w-auto max-md:min-h-[48px]">
          {saving ? t('pinPolicy.saving') : t('pinPolicy.save')}
        </Button>

        <Card className="p-5 space-y-3">
          <h2 className="font-semibold text-content-primary">{t('pinPolicy.status.title')}</h2>
          <p className="system-note text-xs text-content-tertiary leading-relaxed">
            {canReset
              ? t('pinPolicy.status.canReset')
              : t('pinPolicy.status.cannotReset')}
          </p>
          {rows === null ? <Spinner className="w-5 h-5" /> : (
            <div className="system-data-region overflow-x-auto">
              <table className="system-table w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-content-tertiary border-b border-line">
                    <th className="py-2 pr-3">{t('pinPolicy.status.name')}</th>
                    <th className="py-2 pr-3">PIN</th>
                    <th className="py-2 pr-3">{t('pinPolicy.status.setAt')}</th>
                    {canReset && <th className="py-2">{t('pinPolicy.status.action')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.filter(r => r.active).map(r => (
                    <tr key={r.operatorId} className="border-b border-line/50">
                      <td className="py-2 pr-3 h-touch md:h-auto text-content-primary">{r.name}</td>
                      <td className="py-2 pr-3">
                        {!r.hasPin ? <span className="text-content-tertiary">{t('pinPolicy.status.unset')}</span>
                          : r.pinExpired ? <span className="text-state-warning-fg">{t('pinPolicy.status.expired')}</span>
                          : <span className="text-state-success-fg">{t('pinPolicy.status.active')}</span>}
                      </td>
                      <td className="py-2 pr-3 text-content-secondary">
                        {r.pinSetAt ? r.pinSetAt.slice(0, 10) : '—'}
                      </td>
                      {canReset && (
                        <td className="py-2">
                          <Button
                            variant="secondary" size="sm"
                            disabled={!r.hasPin || resetting === r.operatorId}
                            onClick={() => resetPin(r)}
                          >
                            {resetting === r.operatorId ? '…' : t('pinPolicy.status.clear')}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
