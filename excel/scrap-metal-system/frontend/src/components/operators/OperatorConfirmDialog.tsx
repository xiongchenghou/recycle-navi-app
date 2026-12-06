import { useState } from 'react';
import { toast } from 'sonner';
import { operatorAdminApi, type ManagedOperator } from '../../api/operators';
import { getApiErrorMessage } from '../../api/client';
import { useAuthStore } from '../../stores/useAuthStore';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import { Button, Input, Modal } from '../ui';
import Segmented from '../ui/Segmented';
import { confirmImpact, isDemotion, roleCodeLabel, type ConfirmKind } from '../../utils/operatorAdmin';
import type { TranslationKey } from '../../i18n/types';

export const OPERATOR_CONFIRM_LAYER = 'operator-confirm';

type TargetRole = 'ADMIN' | 'OPERATOR';

const TITLE_KEY: Record<ConfirmKind, TranslationKey> = {
  deactivate: 'operators.confirm.deactivate.title',
  reactivate: 'operators.confirm.reactivate.title',
  role: 'operators.confirm.role.title',
  password: 'operators.confirm.password.title',
  logout: 'operators.confirm.logout.title',
  logoutOthers: 'operators.confirm.logoutOthers.title',
};
const BODY_KEY: Partial<Record<ConfirmKind, TranslationKey>> = {
  deactivate: 'operators.confirm.deactivate.body',
  reactivate: 'operators.confirm.reactivate.body',
  password: 'operators.confirm.password.body',
  logout: 'operators.confirm.logout.body',
  logoutOthers: 'operators.confirm.logoutOthers.body',
};
const ACTION_KEY: Record<ConfirmKind, TranslationKey> = {
  deactivate: 'operators.confirm.deactivate.action',
  reactivate: 'operators.confirm.reactivate.action',
  role: 'operators.confirm.role.action',
  password: 'operators.confirm.password.action',
  logout: 'operators.confirm.logout.action',
  logoutOthers: 'operators.confirm.logoutOthers.action',
};
/** 押して通らなかったとき「まだ前のままです」と言う（D 稿 改 7）。閉じずに残す */
const FAILED_KEY: Record<ConfirmKind, TranslationKey> = {
  deactivate: 'operators.confirm.failed.deactivate',
  reactivate: 'operators.confirm.failed.reactivate',
  role: 'operators.confirm.failed.role',
  password: 'operators.confirm.failed.password',
  logout: 'operators.confirm.failed.logout',
  logoutOthers: 'operators.confirm.failed.logout',
};

/** 役割の二択の初期値: 今と逆の側（退役ロールは操作員へ） */
function initialTargetRole(role: string): TargetRole {
  return role === 'OPERATOR' ? 'ADMIN' : 'OPERATOR';
}

/**
 * 停止・再開・役割・パスワード再設定・ログアウトの確認框（D 稿 ③）。
 * 相手の画面がどうなるか（今日ログインした端末の数）を一行で言い、失敗したら閉じずに赤字で「前のまま」と言う。
 */
export default function OperatorConfirmDialog({ kind, op, initialRole, onClose, onDone }: {
  kind: ConfirmKind;
  op: ManagedOperator;
  /** 詳細の二択で押した側（無ければ今と逆の側） */
  initialRole?: TargetRole;
  onClose: () => void;
  /** 通ったとき（一覧・詳細を読み直す） */
  onDone: () => void;
}) {
  const { t } = useI18n();
  const replaceToken = useAuthStore(s => s.replaceToken);
  useLayer(OPERATOR_CONFIRM_LAYER, true);
  const [toRole, setToRole] = useState<TargetRole>(() => initialRole ?? initialTargetRole(op.role));
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const roleUnchanged = kind === 'role' && toRole === op.role;
  const passwordShort = kind === 'password' && password.length < 6;
  const impact = confirmImpact(kind, op.todayDevices, t, { toRole });

  const run = async () => {
    if (working) return;
    if (roleUnchanged) return;
    if (passwordShort) { setError(t('operators.error.passwordLength')); return; }
    setWorking(true);
    setError(null);
    try {
      switch (kind) {
        case 'deactivate':
        case 'reactivate':
          await operatorAdminApi.changeActive(op.id, kind === 'reactivate');
          toast.success(t(kind === 'reactivate' ? 'operators.success.activated' : 'operators.success.deactivated', { name: op.name }));
          break;
        case 'role':
          await operatorAdminApi.changeRole(op.id, toRole);
          toast.success(t('operators.success.role', { name: op.name, role: roleCodeLabel(toRole, t) }));
          break;
        case 'password':
          await operatorAdminApi.resetPassword(op.id, password);
          toast.success(t('operators.success.passwordReset', { name: op.name }));
          break;
        case 'logout':
          await operatorAdminApi.logoutEverywhere(op.id);
          toast.success(t('operators.success.logout', { name: op.name }));
          break;
        case 'logoutOthers': {
          // 自分に押すと本機用の新しい鍵が返る。差し替えないと本機も次の要求で落ちる
          const { data } = await operatorAdminApi.logoutEverywhere(op.id);
          if (data?.token) replaceToken(data.token);
          toast.success(t('operators.success.logoutOthers'));
          break;
        }
      }
      onDone();
      onClose();
    } catch (err) {
      const failed = t(FAILED_KEY[kind]);
      const server = getApiErrorMessage(err, '');
      setError(server && server !== failed ? `${failed}\n${server}` : failed);
    } finally {
      setWorking(false);
    }
  };

  const title = kind === 'logoutOthers' ? t(TITLE_KEY[kind]) : t(TITLE_KEY[kind], { name: op.name });
  const body = kind === 'role'
    ? t(toRole === 'ADMIN' ? 'operators.confirm.role.toAdmin' : 'operators.confirm.role.toOperator')
    : t(BODY_KEY[kind]!);
  const danger = kind === 'deactivate' || (kind === 'role' && isDemotion(op.role, toRole));

  return (
    <Modal title={title} onClose={() => { if (!working) onClose(); }} maxWidth="max-w-md" ariaLabel={title}>
      <div className="space-y-3 p-4 md:p-5" data-testid={`operator-confirm-${kind}`}>
        {kind === 'role' && (
          <Segmented<TargetRole>
            value={toRole}
            ariaLabel={t('operators.detail.role')}
            testId="operator-confirm-role"
            touch
            options={[
              { value: 'ADMIN', label: t('operators.roleTag.admin') },
              { value: 'OPERATOR', label: t('operators.roleTag.operator') },
            ]}
            onChange={v => { setToRole(v); setError(null); }}
          />
        )}
        <p className={`text-sm leading-relaxed ${danger ? 'accent-red font-medium' : 'text-content-secondary'}`}
          data-testid="operator-confirm-body">{body}</p>
        {kind === 'password' && (
          <Input
            label={t('operators.confirm.password.field')}
            type="password"
            showPasswordToggle
            autoComplete="new-password"
            value={password}
            onChange={e => { setPassword(e.target.value); setError(null); }}
            data-testid="operator-confirm-password"
          />
        )}
        {impact && (
          <p className="rounded-lg bg-surface-alt px-3 py-2 text-xs leading-relaxed text-content-secondary"
            data-testid="operator-confirm-impact">{impact}</p>
        )}
        {/* 失敗の字は確保した高さの中に出す（出ても釦が動かない・111） */}
        <div className="min-h-[2.75rem]" aria-live="polite">
          {error && <p data-no-jump="reserved" role="alert" className="whitespace-pre-line text-xs font-medium accent-red" data-testid="operator-confirm-error">{error}</p>}
          {!error && roleUnchanged && <p className="text-xs text-content-tertiary">{t('operators.confirm.role.same')}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={working}>{t('operators.cancel')}</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={() => void run()}
            aria-disabled={working || roleUnchanged || undefined} data-testid="operator-confirm-run">
            {working ? t('operators.confirm.working') : t(ACTION_KEY[kind])}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
