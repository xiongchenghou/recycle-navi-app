import { useState } from 'react';
import { toast } from 'sonner';
import { authApi } from '../api/auth';
import { getApiErrorMessage } from '../api/client';
import { useAuthStore } from '../stores/useAuthStore';
import { usePinPolicyStore } from '../stores/usePinPolicyStore';
import { Alert, Button, Input } from '../components/ui';
import PageHeader from '../components/PageHeader';
import { useI18n } from '../i18n/useI18n';

/**
 * 自分の PIN を自分で変える画面。全ロールに開く（`navConfig.ts` 参照 —
 * PIN は各自が自分のものを管理するものであって、ADMIN 専属の設定ではない）。
 *
 * PIN を忘れても詰まない: 本人確認は「現在の PIN」または「ログインパスワード」の
 * どちらか一方でよい（大王裁定 — makoto の再設定は「もう一本の経路」であって唯一ではない）。
 *
 * 🔴 <b>この画面自体は PIN で守らない。</b> 守ると「PIN を忘れた人は PIN 画面に
 * 入れず、入れないから直せない」という自己ロックになる。守るのは会社の方針を
 * 決める `/settings/pin-policy` のほう（`pinProtectedRoutes.ts` の ALWAYS_PIN_PROTECTED）。
 */
export default function PinSettingsPage() {
  const { t } = useI18n();
  // PinGate が期限切れでここへ飛ばしてきたときに理由を出す。飛ばさないと
  // 「何もしていないのに設定画面に来た」に見える。
  //
  // ⚠️ URL の `?expired=1` を判定に使わない。<b>PIN を変え終わっても消えず</b>
  // 「直したのにまだ期限切れと言われる」になる（実機で踏んだ）。
  // ⚠️ `getState()` でもいけない — 購読しないので refreshPinState() 後に再描画されない。
  // 購読する形で store から取る。
  const expired = useAuthStore(s => s.pinExpired);
  const maxAgeDays = usePinPolicyStore(s => s.policy.pinMaxAgeDays);
  const [currentPin, setCurrentPin] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPin, setNewPin] = useState('');
  const [saving, setSaving] = useState(false);

  const canSubmit = !saving && newPin.length === 4;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await authApi.setPin({
        currentPin: currentPin || undefined,
        currentPassword: currentPassword || undefined,
        newPin,
      });
      toast.success(t('pinSettings.success'));
      setCurrentPin('');
      setCurrentPassword('');
      setNewPin('');
      // 期限切れで飛ばされて来た場合、直したことをサーバに聞き直して関所を解く
      await useAuthStore.getState().refreshPinState();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('pinSettings.error')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="system-page" data-system-page="PinSettingsPage">
      <PageHeader title={t('pinSettings.title')} subtitle={t('pinSettings.subtitle')} />
      <div className="px-4 pb-8 md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-6 max-w-md space-y-5">
        {/* 期限切れは頁を開く前から store に在る（読込待ちなし）。消えるのはこの頁で PIN を変え終えた後だけ */}
        {expired && (
          <Alert variant="warning" data-no-jump="initial">
            {t('pinSettings.expired', { days: maxAgeDays })}
          </Alert>
        )}
        <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5">
          <p className="system-note text-xs text-content-tertiary mb-5 leading-relaxed">
            {t('pinSettings.recovery')}
            <br />
            {t('pinSettings.rotationLead')}<b>{t('pinSettings.rotationValue', { days: maxAgeDays })}</b>{t('pinSettings.rotationTail')}
          </p>

          <form onSubmit={submit} className="space-y-4" noValidate>
            <Input
              label={t('pinSettings.currentPin')}
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              value={currentPin}
              onChange={e => {
                // maxlength は使わない。ブラウザは清掃より先に4文字で切るため、
                // `12a34` の貼付が `123` になってしまう。数字化してから4桁へ切る。
                const v = e.target.value.replace(/\D/g, '').slice(0, 4);
                setCurrentPin(v);
                // ⚠️ 最終ホールブランチレビュー Ruling J: 両方を非空で送信すると、
                // PIN がロック中の場合に本来通るはずのパスワード復旧まで 429 で弾かれる
                // （I1 が保証した「パスワード復旧は PIN ロック中でも通る」が送信側で壊れる）。
                // 常にどちらか一方だけが非空になるよう、入力のたびに他方を消す。
                if (v && currentPassword) setCurrentPassword('');
              }}
              className="text-center text-xl tracking-[0.5em]"
            />
            <p className="system-note text-center text-xs text-content-tertiary">{t('pinSettings.or')}</p>
            <Input
              label={t('pinSettings.password')}
              type="password"
              showPasswordToggle
              value={currentPassword}
              onChange={e => {
                const v = e.target.value;
                setCurrentPassword(v);
                if (v && currentPin) setCurrentPin('');
              }}
              autoComplete="current-password"
            />

            <hr className="border-line" />

            <Input
              label={t('pinSettings.newPin')}
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              value={newPin}
              onChange={e => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              className="text-center text-xl tracking-[0.5em]"
            />

            <Button type="submit" size="lg" disabled={!canSubmit} className="w-full max-md:min-h-[48px]">
              {saving ? t('pinSettings.changing') : t('pinSettings.change')}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
