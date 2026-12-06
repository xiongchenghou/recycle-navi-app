import { useEffect, useState, type MouseEvent } from 'react';
import { useI18n } from '../../i18n/useI18n';
import Modal from '../ui/Modal';
import { idDocumentApi } from '../../api/idDocuments';
import type { CustomerListIdThumb } from '../../types';
import type { CustomerIdThumbView } from '../../hooks/useCustomerIdThumbs';

/**
 * 顧客一覧の「証明書」列の 1 格（52×34・大王 2026-10-25 客户页改版 ②・草稿 B）。
 *
 * <ul>
 *   <li>🔴 <b>証明書画像の無い顧客は何も描かない</b>（空の格）。特徴写真（customers.photo）は証件ではないので出さない</li>
 *   <li>取得中は同じ大きさの灰の骨組み（出てきても行は動かない・裁定 111）。取れなかったら黙って空</li>
 *   <li>🔴 <b>押しても顧客詳細は開かない</b>（`<tr>` の onClick へ伝えない）。押すと拡大（監査付きの原図 1 枚）</li>
 * </ul>
 */
export default function CustomerListIdThumbCell({
  name,
  view,
  onOpen,
}: {
  name: string;
  /** `useCustomerIdThumbs().viewFor(c)`。null＝証明書画像なし */
  view: CustomerIdThumbView | null;
  onOpen: (record: CustomerListIdThumb) => void;
}) {
  const { t } = useI18n();
  if (view == null || view.status === 'empty') {
    return <span data-testid="customer-list-id-empty" className="block h-[34px] w-[52px]" />;
  }
  if (view.status === 'loading') {
    return <span data-testid="customer-list-id-loading" className="block h-[34px] w-[52px] animate-pulse rounded-[5px] bg-surface-alt" />;
  }
  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onOpen(view.record);
  };
  return (
    <button
      type="button"
      data-testid="customer-list-id-cell"
      aria-label={t('customerManagement.idThumb.enlarge')}
      title={t('customerManagement.idThumb.enlarge')}
      onClick={handleClick}
      // system-action を付けない —— min-height 40px が格を縦に伸ばす（HistoryIdCell と同じ理由）
      className="block h-[34px] w-[52px] cursor-zoom-in rounded-[5px] p-0 hover:ring-2 hover:ring-blue-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
    >
      <img
        src={view.src}
        alt={t('customerManagement.idThumb.alt', { name })}
        className="block h-full w-full rounded-[5px] border border-line bg-white object-contain"
        loading="lazy"
        data-testid="customer-list-id-thumb"
      />
    </button>
  );
}

type ZoomState = { attempt: number; status: 'ready'; url: string } | { attempt: number; status: 'failed' };

/**
 * 一覧の小図の拡大。原図は既存の `GET /customers/{id}/id-document/FRONT/image`（開くたびに後端が閲覧監査を 1 行）。
 * 原図は控えない（閉じたら捨てる）。出口は ✕ と「顧客詳細を開く」。
 */
export function CustomerListIdZoom({
  record,
  name,
  onClose,
  onOpenDetail,
}: {
  record: CustomerListIdThumb;
  name: string;
  onClose: () => void;
  /** 渡したときだけ「詳細を開く」釦を出す（詳細の中から開いたときは渡さない） */
  onOpenDetail?: (customerId: number) => void;
}) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ZoomState | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    void (async () => {
      try {
        const res = await idDocumentApi.getSideImage(record.customerId, 'FRONT', record.contactId, controller.signal);
        if (!live) return;
        const mime = res.data?.mime ?? '';
        const b64 = res.data?.imageBase64 ?? '';
        setState(mime.startsWith('image/') && b64
          ? { attempt, status: 'ready', url: `data:${mime};base64,${b64}` }
          : { attempt, status: 'failed' });
      } catch {
        if (live) setState({ attempt, status: 'failed' });
      }
    })();
    return () => {
      live = false;
      controller.abort();
    };
  }, [record.customerId, record.contactId, attempt]);
  const current = state && state.attempt === attempt ? state : null;

  return (
    <Modal title={t('customerManagement.idThumb.title')} ariaLabel={t('customerManagement.idThumb.title')} onClose={onClose} maxWidth="max-w-2xl">
      <div className="p-4" data-testid="customer-list-id-zoom">
        <div className="mb-2 font-medium text-content">{name}</div>
        {current?.status === 'ready' ? (
          <img src={current.url} alt={t('customerManagement.idThumb.alt', { name })} className="block w-full rounded border border-line bg-white" data-testid="customer-list-id-zoom-image" />
        ) : current?.status === 'failed' ? (
          <div role="alert" className="flex aspect-[1.6] w-full flex-col items-center justify-center gap-2 rounded border border-line bg-surface-alt p-3 text-center text-sm text-content-secondary">
            <span>{t('history.idEvidence.zoom.failed')}</span>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="system-action rounded border border-line px-3 py-1 text-sm max-md:min-h-touch">
              {t('history.idEvidence.zoom.retry')}
            </button>
          </div>
        ) : (
          <div role="status" className="flex aspect-[1.6] w-full animate-pulse items-center justify-center rounded border border-line bg-surface-alt text-xs text-content-tertiary">
            {t('history.idEvidence.zoom.loading')}
          </div>
        )}
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-sm text-content-secondary">{t('counterStrip.idThumb.audit')}</p>
          {onOpenDetail && (
            <button type="button" onClick={() => onOpenDetail(record.customerId)} className="system-action shrink-0 rounded-lg border border-line px-3 py-1.5 text-sm text-blue-700 dark:text-blue-300">
              {t('customerManagement.idThumb.openDetail')}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
