import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi } from '../api/auth';
import { getApiErrorMessage } from '../api/client';
import { useAuthStore } from '../stores/useAuthStore';
import AuthShell from '../components/AuthShell';
import { Alert, Button, Input, Spinner } from '../components/ui';
import { useI18n } from '../i18n/useI18n';
import ReservedSlot from '../components/ui/ReservedSlot';

/**
 * 初回の PIN 設定。`PinGate` が `hasPin=false` のとき強制的にここへ飛ばす
 * （`mustChangePassword` → `ChangePasswordPage` と同型なので、外殻も同じ `AuthShell` を使う）。
 *
 * 設定が終わったら「/」へ戻す。`PinGate` の `<Navigate to="/set-pin" replace />` は
 * 元の行き先を state に載せていないので、ここで拾い直すことはできない —
 * ログイン直後と同じ着地点（`RoleLanding`）へ戻すのが安全な既定。
 */
export default function SetPinPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const setHasPin = useAuthStore(s => s.setHasPin);
  const operatorName = useAuthStore(s => s.operatorName);
  const loginCode = useAuthStore(s => s.loginCode);
  const role = useAuthStore(s => s.role);
  const logout = useAuthStore(s => s.logout);
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const mismatch = pin2 !== '' && pin !== pin2;
  const canSubmit = !busy && password !== '' && pin.length === 4 && pin2.length === 4 && !mismatch;
  const roleLabel = t(role === 'ADMIN' ? 'auth.setPin.role.admin' : 'auth.setPin.role.operator');

  const switchOperator = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin !== pin2) { setError(t('auth.setPin.mismatch')); return; }
    setBusy(true);
    setError('');
    try {
      await authApi.setPin({ currentPassword: password, newPin: pin });
      // ⚠️ ここで「免除」を書かない。V49 は書いていたが、それが
      // 「一度通せば N 時間は聞かない」の入口だった。設定直後に保護画面へ入れば
      // もう一度聞かれる — それが大王の求めた実時間の保護。
      setHasPin(true);
      navigate('/', { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err, t('auth.setPin.error.api')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="system-page" data-system-page="SetPinPage"><AuthShell>
      <h2 className="text-2xl font-bold text-content-heading">{t('auth.setPin.title')}</h2>
      <p className="mt-1.5 mb-6 text-sm text-content-secondary">
        {t('auth.setPin.subtitle')}
      </p>

      <Alert variant="info" className="mb-6">
        <p className="system-note text-xs font-semibold">{t('auth.setPin.operator')}</p>
        <p className="mt-1 text-base font-bold">
          {operatorName || t('auth.setPin.operatorLoading')} <span className="text-sm font-medium">（{roleLabel}）</span>
        </p>
        {loginCode && <p className="system-note mt-1 text-xs">{t('auth.setPin.loginId')}<span className="font-mono font-semibold">{loginCode}</span></p>}
        <p className="system-note mt-1 text-xs">{t('auth.setPin.personalOnly')}</p>
      </Alert>

      <form onSubmit={submit} className="space-y-5" noValidate>
        <Input
          label={t('auth.setPin.password')}
          type="password"
          showPasswordToggle
          value={password}
          onChange={e => { setPassword(e.target.value); setError(''); }}
          autoComplete="current-password"
          autoFocus
        />
        <Input
          label={t('auth.setPin.newPin')}
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          value={pin}
          onChange={e => { setPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setError(''); }}
          className="text-center text-xl tracking-[0.5em]"
        />
        <Input
          label={t('auth.setPin.repeat')}
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          value={pin2}
          onChange={e => { setPin2(e.target.value.replace(/\D/g, '').slice(0, 4)); setError(''); }}
          className="text-center text-xl tracking-[0.5em]"
          error={mismatch ? t('auth.setPin.mismatch') : undefined}
        />
        <ReservedSlot heightClass="h-16">{error && <Alert data-no-jump="reserved" variant="error">{error}</Alert>}</ReservedSlot>

        <Button type="submit" size="lg" disabled={!canSubmit} className="w-full min-h-[50px] text-base">
          {busy ? (
            <>
              <Spinner className="w-5 h-5" />
              {t('auth.setPin.setting')}
            </>
          ) : (
            t('auth.setPin.action')
          )}
        </Button>
        <Button type="button" variant="ghost" onClick={switchOperator} className="w-full min-h-[46px]">
          {t('auth.setPin.switchOperator')}
        </Button>
      </form>
    </AuthShell></div>
  );
}
