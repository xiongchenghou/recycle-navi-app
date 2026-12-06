import { useCallback, useRef } from 'react';
import { Modal } from '../ui';
import IdDocumentFillPanel from './IdDocumentFillPanel';
import { useI18n } from '../../i18n/useI18n';
import type { FilledCustomer } from '../../api/idDocumentFill';
import { useConfirm } from '../../hooks/useConfirm';

/**
 * 「証件の内容で補う」を単独で開く殻（PC 受付条など、顧客詳細の外から呼ぶ入口用）。
 * 中身は顧客詳細の「本人確認」タブと同じ {@link IdDocumentFillPanel}。
 *
 * <p>呼び出し側の条件: その客の個人証件の写しが<b>顧客に挂いている</b>ときだけ出す（来店者の証件が今回の受付にだけ
 * 在って客に挂いていないとき、パネルは読むものが無く自動で消える）。未保存の選択があるまま閉じようとしたら確認する。</p>
 */
export default function IdDocumentFillModal({ customerId, onClose, onSaved }: {
  customerId: number;
  onClose: () => void;
  onSaved?: (customer: FilledCustomer) => void;
}) {
  const { t } = useI18n();
  const dirty = useRef(false);
  const onDirty = useCallback((d: boolean) => { dirty.current = d; }, []);
  const { ask, dialog } = useConfirm();
  const requestClose = async () => {
    if (dirty.current && !(await ask({
      variant: 'warning',
      title: t('idFill.leave.title'),
      message: t('idFill.leave.body'),
      cancelText: t('idFill.leave.cancel'),
      confirmText: t('idFill.leave.ok'),
    }))) return;
    onClose();
  };
  return (
    <Modal title={t('idFill.title')} onClose={() => void requestClose()} maxWidth="max-w-3xl" ariaLabel={t('idFill.title')}>
      <div className="px-4 py-3" data-testid="idfill-modal">
        <IdDocumentFillPanel customerId={customerId} onSaved={(c) => onSaved?.(c)} onDirtyChange={onDirty} scrollOnReady />
      </div>
      {dialog}
    </Modal>
  );
}
