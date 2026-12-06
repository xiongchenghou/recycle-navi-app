import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  customerProfileGapApi,
  type ProfileGapItem,
  type ProfileGapView,
} from '../../api/customerProfileGaps';
import { idDocumentApi, type IdDocumentStatus } from '../../api/idDocuments';
import { useI18n } from '../../i18n/useI18n';
import { formatIdDocumentDate, intakeAgeDays } from '../../utils/idDocument';
import { gapKey } from '../../utils/profileGapKey';
import OcrApplyPanel from './OcrApplyPanel';
import { Button } from '../ui';
import FloatingNotice from '../ui/FloatingNotice';
import LoadCheckFailed from '../ui/LoadCheckFailed';

/**
 * 「顧客資料 未完成」の待办（ダッシュボード）。
 *
 * <h2>🔴 これが 4 つ目の入口</h2>
 *
 * <p>計画 §5.3:「確認面は 1 つ（`OcrApplyPanel`）を <b>4 入口が共有</b>
 * （取引履歴 / 顧客詳細 / ダッシュボード / 伝票入力）」。
 * 実測すると<b>ダッシュボードだけ入口が 1 つも無かった</b> ——
 * しかも V77 は待办のための部分索引を 2 本<b>先に作ってあった</b>のに、
 * 誰もそれを読んでいなかった（作った物に読み手が居ない型の 4・5 本目）。</p>
 *
 * <h2>🔴 ゼロに到達できる数だけを警報にする</h2>
 *
 * <p>§2.5:「未確認の数え方 = 『読んだが未確認』だけ（ゼロに到達できる数）」。
 * <b>住所が空は警報に混ぜない</b> —— 旧顧客 9,300 人は「紙のみ済」で住所を
 * 持たないので、混ぜた瞬間に永久にゼロにならない（§2.11 が明記）。</p>
 *
 * <p><b>件数だけだと慣れる</b>（§5.3）ので、いちばん古いものの経過日数を必ず添える。</p>
 *
 * <p>⚠️ <b>押しても何も起きない釦を置かない。</b>住所の区分は直す場所が
 * 顧客管理なので、行ごとの釦ではなく<b>区分に 1 つだけ</b>「顧客管理へ」を置く。</p>
 */
export default function ProfileGapPanel() {
  const { t, locale } = useI18n();
  const number = (value: number) => value.toLocaleString(locale);
  const navigate = useNavigate();
  const [view, setView] = useState<ProfileGapView | null>(null);
  const [loadError, setLoadError] = useState(false);
  const readRequest = useRef(0);
  const reviewRequest = useRef(0);
  const handlingRequests = useRef(new Set<string>());
  const [handling, setHandling] = useState<ReadonlySet<string>>(new Set());
  /** 確認の面を開いている行。null なら開いていない */
  const [reviewing, setReviewing] = useState<
    { item: ProfileGapItem; status: IdDocumentStatus | null; startedAt: number } | null
  >(null);

  const load = useCallback(async () => {
    const request = ++readRequest.current;
    setLoadError(false);
    try {
      const res = await customerProfileGapApi.list();
      if (request !== readRequest.current) return;
      setView(res.data ?? null);
    } catch {
      if (request !== readRequest.current) return;
      // 未取得を「対象なし」と同じ見た目にしない。ほかの指標は利用できる。
      setView(null);
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { readRequest.current += 1; reviewRequest.current += 1; };
  }, [load]);

  /**
   * 🔴 <b>失敗した写しの出口</b>。撮り直さずに手で入力して片付けた人が押す。
   *
   * <p>既存の {@code POST /{side}/ocr/review} は {@code DONE} を要求せず
   * <b>写しが在ることだけ</b>を見るので、失敗した写しにもそのまま押せる。
   * これが無いと、この区分こそが「ゼロに到達できない数」になる。</p>
   */
  const markHandled = useCallback(
    async (item: ProfileGapItem) => {
      if (!item.side) return;
      const key = gapKey(item);
      if (handlingRequests.current.has(key)) return;
      handlingRequests.current.add(key);
      setHandling(new Set(handlingRequests.current));
      try {
        await idDocumentApi.markOcrReviewed(item.customerId, item.side, false, item.contactId);
        toast.success(t('profileGap.markHandledDone'));
        await load();
      } catch {
        // 印が付かなかったことは黙らせない —— 黙ると「押したのに減らない」になる
        toast.error(t('profileGap.markHandledFailed'));
      } finally {
        handlingRequests.current.delete(key);
        setHandling(new Set(handlingRequests.current));
      }
    },
    [load, t],
  );

  const openReview = useCallback(async (item: ProfileGapItem) => {
    const request = ++reviewRequest.current;
    let status: IdDocumentStatus | null = null;
    try {
      // 突き合わせの「現在」側。取れなくても面は開く（全項目が「入れる」候補になるだけ）
      const res = await idDocumentApi.getStatus(item.customerId, item.contactId);
      status = res.data ?? null;
    } catch {
      status = null;
    }
    if (request === reviewRequest.current) setReviewing({ item, status, startedAt: Date.now() });
  }, []);

  const unreviewed = view?.unreviewedCount ?? 0;
  const failed = view?.failedCount ?? 0;
  const addressMissing = view?.addressMissingCount ?? 0;
  const addressTotal = view?.addressMissingTotal ?? addressMissing;
  /**
   * 🔴 窓の外の人数。<b>消さずに小さく出す</b> —— 消すと「見えない＝無い」に化けて、
   * 帳簿要件の欠落が画面から蒸発する（それは鳴りっぱなしより悪い）。
   */
  const addressBeyondWindow = Math.max(0, addressTotal - addressMissing);
  const items = view?.items ?? [];
  const unreviewedItems = items.filter((i) => i.kind === 'ID_DOCUMENT_UNREVIEWED');
  const failedItems = items.filter((i) => i.kind === 'ID_DOCUMENT_FAILED');
  const addressItems = items.filter((i) => i.kind === 'ADDRESS_MISSING');

  // 画面が出た後に分かる失敗なので重ねて出す（下を押し下げない・裁定 111）
  if (loadError) return (
    <FloatingNotice testId="profile-gap-load-failed">
      <LoadCheckFailed message={t('profileGap.loadFailed')} onRetry={() => void load()} />
    </FloatingNotice>
  );

  // 待办が 1 件も無い日は何も描かない（毎日「0 件」を見せると、溜まった日に気づけない）
  if (unreviewed === 0 && failed === 0 && addressTotal === 0) return null;

  const oldestDays = intakeAgeDays(view?.oldestUnreviewedAt, Date.now());

  return (
    <div
      className="system-panel bg-surface-card p-4 md:p-5"
      data-testid="profile-gap-panel"
    >
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="system-section-title text-content">{t('profileGap.title')}</h3>
        {unreviewed > 0 && (
          <span className="system-note text-content-secondary" data-testid="profile-gap-unreviewed">
            {/* 🔴 件数だけだと慣れる。いちばん古いものが何日前かを必ず添える */}
            {oldestDays == null
              ? t('profileGap.unreviewed', { count: number(unreviewed) })
              : t('profileGap.unreviewedWithAge', {
                  count: number(unreviewed),
                  days: String(oldestDays),
                })}
          </span>
        )}
        {failed > 0 && (
          <span className="system-note text-content-secondary" data-testid="profile-gap-failed">
            {t('profileGap.failed', { count: number(failed) })}
          </span>
        )}
      </div>

      {unreviewedItems.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {unreviewedItems.map((item) => (
            <li
              key={`u-${gapKey(item)}`}
              className="rounded border border-line bg-surface-card px-3 py-2"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-base">
                <span className="font-bold">{item.customerName}</span>
                {item.contactName && <span className="font-semibold" data-testid="gap-contact">{item.contactName}</span>}
                <span className="text-content-secondary tabular-nums">{item.plateNo}</span>
                <span className="text-content-tertiary">
                  {formatIdDocumentDate(item.since)}
                </span>
                <button
                  type="button"
                  className="system-action ml-auto rounded border border-line bg-surface-card px-3 font-semibold text-content hover:bg-surface-hover"
                  onClick={() => void openReview(item)}
                >
                  {t('idDoc.action.review')}
                </button>
              </div>

              {reviewing && gapKey(reviewing.item) === gapKey(item) && (
                <div className="mt-2">
                  <OcrApplyPanel
                    customerId={item.customerId}
                    contactId={item.contactId}
                    /* 🔴 面を「表」に固定しない —— 裏だけ未確認のとき空の面が開き、
                       琥珀が永久に降りない。どちらが待っているかは後端が返す */
                    side={item.side ?? 'FRONT'}
                    /* 司機の写しは司機の氏名と見比べる（会社名と比べると必ず「違う」になる） */
                    customerName={(item.contactId != null ? item.contactName : item.customerName) ?? ''}
                    current={{
                      address: reviewing.status?.address,
                      birthDate: reviewing.status?.birthDate,
                      docNo: reviewing.status?.idDocumentNo,
                    }}
                    startedAt={reviewing.startedAt}
                    onApplied={() => {}}
                    onFinished={() => {
                      reviewRequest.current += 1;
                      setReviewing(null);
                      // 確認の印が付いたので数を引き直す。引き直さないと
                      // 「片付けたのに減らない」＝ゼロに到達できない警報になる
                      void load();
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {failedItems.length > 0 && (
        <div className="mt-3 border-t border-line pt-2" data-testid="profile-gap-failed-list">
          <p className="system-note text-content-secondary">{t('profileGap.failedWhy')}</p>
          <p className="system-note mt-1 text-content-secondary">{t('profileGap.visibleSides', { count: number(failedItems.length) })}</p>
          <ul className="mt-1.5 space-y-1.5">
            {failedItems.map((item) => (
              <li
                key={`f-${gapKey(item)}`}
                className="rounded border border-line bg-surface-card px-3 py-2"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-base">
                  <span className="font-bold">{item.customerName}</span>
                  {item.contactName && <span className="font-semibold">{item.contactName}</span>}
                  <span className="text-content-secondary tabular-nums">{item.plateNo}</span>
                  <span className="system-caption rounded border border-line px-2 py-1">{item.side ? t(item.side === 'FRONT' ? 'idDoc.side.front' : 'idDoc.side.back') : t('profileGap.sideUnknown')}</span>
                  <span className="text-content-tertiary">
                    {formatIdDocumentDate(item.since)}
                  </span>
                  <button
                    type="button"
                    className="system-action ml-auto rounded border border-line bg-surface-card px-3 hover:bg-surface-hover"
                    aria-label={`${item.customerName ?? ''} ${item.side ? t(item.side === 'FRONT' ? 'idDoc.side.front' : 'idDoc.side.back') : t('profileGap.sideUnknown')} ${t('profileGap.markHandled')}`}
                    disabled={!item.side || handling.has(gapKey(item))}
                    onClick={() => void markHandled(item)}
                  >
                    {t('profileGap.markHandled')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {addressTotal > 0 && (
        <section className="mt-4 border-t border-line pt-4" data-testid="profile-gap-address">
          <div className="system-toolbar justify-between items-start">
            <div className="min-w-0">
              <h4 className="system-section-title">{t('profileGap.addressMissing', { count: number(addressMissing) })}</h4>
              <p className="system-note text-content-secondary mt-1">{t('profileGap.addressWindow')}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => navigate('/customers?addressMissing=1&addressMissingRecent=1')}>
                {t('profileGap.toRecentCustomers')}
              </Button>
              <Button variant="secondary" onClick={() => navigate('/customers?addressMissing=1')}>
                {t('profileGap.toCustomers')}
              </Button>
            </div>
          </div>
          <p className="system-note text-content-secondary mt-3" data-testid="profile-gap-address-total">
            {t('profileGap.addressTotal', { count: number(addressTotal) })}
          </p>
          {addressBeyondWindow > 0 && (
            <p className="system-note text-content-secondary mt-1" data-testid="profile-gap-address-more">
              {t('profileGap.addressMore', { count: number(addressBeyondWindow) })}
            </p>
          )}
          {addressItems.length > 0 && (
            <div className="mt-3" data-testid="profile-gap-address-preview">
              <p className="system-note text-content-secondary">
                {t('profileGap.addressPreview', { count: number(Math.min(5, addressItems.length)) })}
              </p>
              <p className="mt-1 text-base leading-relaxed break-words">
                {addressItems.slice(0, 5).map((i) => i.customerName).join('、')}
              </p>
            </div>
          )}
          <p className="system-note text-content-secondary mt-3">{t('profileGap.addressWhy')}</p>
        </section>
      )}
    </div>
  );
}
