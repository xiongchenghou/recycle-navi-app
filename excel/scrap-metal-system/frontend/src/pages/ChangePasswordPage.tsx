import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authApi } from '../api/auth';
import { getApiErrorMessage } from '../api/client';
import { useAuthStore } from '../stores/useAuthStore';
import { currentLandingPath } from '../navConfig';
import AuthShell from '../components/AuthShell';
import { Alert, Button, Input, Spinner } from '../components/ui';
import { useI18n } from '../i18n/useI18n';
import ReservedSlot from '../components/ui/ReservedSlot';

export default function ChangePasswordPage() {
  const { t } = useI18n();
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const clearMustChangePassword = useAuthStore(s => s.clearMustChangePassword);
  const mustChangePassword = useAuthStore(s => s.mustChangePassword);
  const logout = useAuthStore(s => s.logout);
  const navigate = useNavigate();

  const confirmMismatch = confirmPassword !== '' && newPassword !== confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (newPassword.length < 6) {
      setError(t('auth.changePassword.error.minLength'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('auth.changePassword.error.mismatch'));
      return;
    }

    setLoading(true);
    try {
      await authApi.changePassword({ oldPassword, newPassword });
      clearMustChangePassword();
      navigate(currentLandingPath(useAuthStore.getState().role), { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err, t('auth.changePassword.error.api')));
    } finally {
      setLoading(false);
    }
  };

  const canSubmit = !loading && oldPassword !== '' && newPassword !== '' && confirmPassword !== '' && !confirmMismatch;
  const switchOperator = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="system-page" data-system-page="ChangePasswordPage"><AuthShell>
      <h2 className="text-2xl font-bold text-content-heading">{t('auth.changePassword.title')}</h2>
      <p className="mt-1.5 mb-6 text-sm text-content-secondary">
        {t('auth.changePassword.subtitle')}
      </p>

      {mustChangePassword && (
        <Alert data-no-jump="initial" variant="info" className="mb-6">
          {t('auth.changePassword.firstLogin')}
        </Alert>
      )}

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <Input
          label={t('auth.changePassword.current')}
          type="password"
          showPasswordToggle
          value={oldPassword}
          onChange={e => { setOldPassword(e.target.value); setError(''); }}
          autoComplete="current-password"
          autoFocus
        />
        <Input
          label={t('auth.changePassword.new')}
          type="password"
          showPasswordToggle
          value={newPassword}
          onChange={e => { setNewPassword(e.target.value); setError(''); }}
          autoComplete="new-password"
          placeholder={t('auth.changePassword.placeholder')}
        />
        <Input
          label={t('auth.changePassword.confirm')}
          type="password"
          value={confirmPassword}
          onChange={e => { setConfirmPassword(e.target.value); setError(''); }}
          autoComplete="new-password"
          error={confirmMismatch ? t('auth.changePassword.mismatch') : undefined}
        />

        <ReservedSlot heightClass="h-16">{error && <Alert data-no-jump="reserved" variant="error">{error}</Alert>}</ReservedSlot>

        <Button type="submit" size="lg" disabled={!canSubmit} className="w-full min-h-[50px] text-base">
          {loading ? (
            <>
              <Spinner className="w-5 h-5" />
              {t('auth.changePassword.changing')}
            </>
          ) : (
            t('auth.changePassword.action')
          )}
        </Button>
        {mustChangePassword && (
          <Button type="button" variant="ghost" disabled={loading} onClick={switchOperator} className="w-full min-h-[46px]">
            {t('auth.setPin.switchOperator')}
          </Button>
        )}
      </form>
    </AuthShell></div>
  );
}
