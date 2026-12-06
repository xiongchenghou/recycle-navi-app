import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import {
  idDocumentApi,
  type DocumentSide,
  type IdDocumentSide,
  type IdDocumentStatus,
  type OcrStatus,
} from '../../api/idDocuments';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import type { TranslationKey } from '../../i18n/types';
import { useAuthStore } from '../../stores/useAuthStore';
import { formatIdDocumentDate, maskedDocNoDisplay } from '../../utils/idDocument';
import { websiteImageDataUrl } from '../../utils/priceCenterWebsiteImage';
import ConfirmDialog from '../ConfirmDialog';
import { Button } from '../ui';

const SIDES: ReadonlyArray<{ side: DocumentSide; labelKey: TranslationKey }> = [
  { side: 'FRONT', labelKey: 'idDoc.side.front' },
  { side: 'BACK', labelKey: 'idDoc.side.back' },
];

const OCR_STATE_LABELS: Record<OcrStatus, TranslationKey> = {
  PENDING: 'idDoc.ocr.state.pending',
  DONE: 'idDoc.ocr.state.done',
  FAILED: 'idDoc.ocr.state.failed',
  SKIPPED: 'idDoc.ocr.state.skipped',
};

/**
 * 顧客詳細の「免許証」タブ。控えの中身をここだけで見せる。
 *
 * <p>2026-09-05 裁定: 顧客管理・取引履歴・売掛金で、ログイン両ロールが閲覧できる。
 * 削除は ADMIN のまま。呼び出し側は画像閲覧入口を明示して渡す。</p>
 *
 * <p><b>「画像を表示」は 1 回しか取りに行かない。</b>取得のたびに後端が閲覧監査を
 * 書く（読み取りと同一トランザクション）ので、再描画のたびに取ると
 * <b>監査ログが「何十回も見た」と嘘をつく</b>。</p>
 */
export default function IdDocumentPanel({
  customerId,
  status,
  allowImageView = false,
  readOnly = false,
  onChanged,
}: {
  customerId: number;
  status: IdDocumentStatus | null;
  /** 呼び出し側の同意。既定 false —— 明示的に渡した画面だけが画像を見られる */
  allowImageView?: boolean;
  /**
   * 見るだけの窓（開単頁の「証件を見る」・BOARD #43）。<b>削除も登録も出さない</b>——
   * ADMIN でも。削除・登録は顧客詳細の免許証タブの仕事で、開単頁に入口を増やさない（A 審査 #331）
   */
  readOnly?: boolean;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const role = useAuthStore((s) => s.role);
  const isAdmin = role === 'ADMIN';
  const canDelete = isAdmin && !readOnly;
  const canSeeImages = allowImageView && (role === 'ADMIN' || role === 'OPERATOR');
  const mounted = useRef(true);
  const imageRequests = useRef(new Set<DocumentSide>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const [images, setImages] = useState<Partial<Record<DocumentSide, string>>>({});
  const [loadingSide, setLoadingSide] = useState<DocumentSide | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentSide | null>(null);
  const [deleting, setDeleting] = useState(false);

  /**
   * 削除の確認は<b>自分が持つ内側の層</b>。`ConfirmDialog` は document へ
   * Escape を張って `onCancel` を呼ぶが、それは「開いたことを帳簿へ伝える」のとは別の仕事。
   *
   * <p>積まないと、同じ Escape 1 回で<b>確認と顧客詳細が一緒に閉じる</b> ——
   * 「取り消したつもりが画面ごと消えた」に見える。積むのは自分の内側の層だけで、
   * このパネル自身の枠（免許証タブ）は宿主が持つ。</p>
   *
   * <p>札に `customer-detail:` を冠しているのは、このパネルが顧客詳細の中でしか
   * 描かれないから（宿主はその接頭辞で「自分の内側に層が居る」と判る）。</p>
   */
  useLayer('customer-detail:idDocDelete', deleteTarget !== null);

  const showImage = useCallback(
    async (side: DocumentSide) => {
      // 既に持っているなら取りに行かない（取得 1 回 = 監査 1 行）
      if (!canSeeImages || images[side] || imageRequests.current.has(side)) return;
      imageRequests.current.add(side);
      setLoadingSide(side);
      try {
        const res = await idDocumentApi.getSideImage(customerId, side);
        if (mounted.current && res.data) setImages((prev) => ({ ...prev, [side]: websiteImageDataUrl(res.data) }));
      } catch (err) {
        // 403（権限が JWT の 24h スナップショットと食い違った等）でも画面は壊さない
        toast.error(getApiErrorMessage(err, t('idDoc.panel.imageLoadFailed')));
      } finally {
        imageRequests.current.delete(side);
        if (mounted.current) setLoadingSide(null);
      }
    },
    [customerId, images, canSeeImages, t]
  );

  const confirmDelete = useCallback(async () => {
    if (!isAdmin || deleteTarget == null || deleting) return;
    setDeleting(true);
    try {
      await idDocumentApi.deleteSide(customerId, deleteTarget);
      setImages((prev) => {
        const next = { ...prev };
        delete next[deleteTarget];
        return next;
      });
      toast.success(t('idDoc.panel.deleted'));
      setDeleteTarget(null);
      onChanged();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('idDoc.panel.deleteFailed')));
    } finally {
      setDeleting(false);
    }
  }, [customerId, deleteTarget, deleting, isAdmin, onChanged, t]);

  const bySide = new Map<DocumentSide, IdDocumentSide>(
    (status?.sides ?? []).map((s) => [s.side, s])
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h4 className="text-sm font-bold text-content-heading">{t('idDoc.panel.title')}</h4>
        <span className="flex items-center gap-2 flex-wrap">
          {/* 何で本人確認したか。古物営業法の帳簿はこの一項を要求している ——
              以前は ocr_json の中にしか無く、画面のどこにも出ていなかった */}
          {status?.docType && (
            <span className="text-xs text-content-secondary" data-testid="id-doc-type">
              {t('idDoc.panel.docType', { type: status.docType })}
            </span>
          )}
          {status?.copied && status.copiedAt && (
            <span className="text-xs accent-green">
              {t('idDoc.badge.copied', { date: formatIdDocumentDate(status.copiedAt) })}
            </span>
          )}
        </span>
      </div>

      {SIDES.map(({ side, labelKey }) => {
        const row = bySide.get(side);
        const hasImage = row?.hasImage === true;
        return (
          <div key={side} className="rounded-lg border border-line p-3 space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-content">{t(labelKey)}</span>
              <span className={`text-xs ${hasImage ? 'accent-green' : 'text-content-tertiary'}`}>
                {hasImage ? t('idDoc.panel.hasImage') : t('idDoc.panel.noImage')}
              </span>
              {row?.ocrStatus && (
                <span className="text-xs text-content-secondary">{t(OCR_STATE_LABELS[row.ocrStatus])}</span>
              )}
              {/* テストの受付で預かった写し。本物と同じ顔で並ぶと見分けがつかない（2026-10-16） */}
              {row?.test === true && (
                <span
                  data-testid="id-doc-test-copy"
                  className="rounded bg-amber-100 px-1.5 text-xs font-bold text-amber-800"
                >
                  {t('idDoc.panel.testCopy')}
                </span>
              )}
            </div>

            <dl className="text-xs text-content-secondary space-y-0.5">
              {/* ⚠️ **ここは伏せたままにする。**上（プロフィール欄）に出る全桁とは
                  <b>別のもの</b>: あちらは顧客マスタの正本で、人が直せて、大王の裁定
                  （2026-09-03）で全号を出すと決まっている。こちらは<b>この 1 面の画像から
                  読み取った控え</b>で、面ごとに違いうるし人は直せない。読み取り控えまで
                  全桁で並べると、画面に同じ番号が 2 通り出てどちらが正本か分からなくなる。
                  **「揃っていない」のではなく、意味が違うので出し方も違う。** */}
              {row?.docNoMasked && (
                <div className="flex gap-2">
                  <dt className="w-24 shrink-0">{t('idDoc.ocr.field.docNo')}</dt>
                  <dd className="tabular-nums">{maskedDocNoDisplay(row.docNoMasked)}</dd>
                </div>
              )}
              {row?.expiresOn && (
                <div className="flex gap-2">
                  <dt className="w-24 shrink-0">{t('idDoc.ocr.field.expiresOn')}</dt>
                  <dd className="tabular-nums">{formatIdDocumentDate(row.expiresOn)}</dd>
                </div>
              )}
              {row?.createdByName && (
                <div className="text-content-tertiary">
                  {t('idDoc.panel.registeredBy', {
                    name: row.createdByName,
                    date: formatIdDocumentDate(row.createdAt),
                  })}
                </div>
              )}
            </dl>

            {hasImage && canSeeImages && (
              <div className="space-y-2">
                {images[side] ? (
                  <img
                    src={images[side]}
                    alt={t(labelKey)}
                    className="max-w-full rounded border border-line"
                  />
                ) : (
                  <Button
                    variant="secondary"
                    onClick={() => showImage(side)}
                    disabled={loadingSide === side}
                  >
                    {t('idDoc.panel.viewImage')}
                  </Button>
                )}
                <p className="text-xs text-content-tertiary">{t('idDoc.panel.viewLogged')}</p>
                {canDelete && <Button variant="danger" onClick={() => setDeleteTarget(side)}>
                  {t('idDoc.panel.delete')}
                </Button>}
              </div>
            )}

            {hasImage && !canSeeImages && (
              <p className="text-xs text-content-tertiary">{t('idDoc.panel.viewUnavailable')}</p>
            )}

          </div>
        );
      })}

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('idDoc.panel.delete')}
        message={t('idDoc.panel.deleteConfirm')}
        variant="error"
        confirmText={deleting ? t('idDoc.upload.sending') : t('idDoc.panel.delete')}
        cancelText={t('ui.common.cancel')}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
