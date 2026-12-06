import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import {
  idDocumentIntakeApi,
  type IntakeTriageRow,
  type IntakeTriageView,
} from '../../api/idDocuments';
import { useAuthStore } from '../../stores/useAuthStore';
import { useI18n } from '../../i18n/useI18n';
import { formatIdDocumentDate, intakeAgeDays } from '../../utils/idDocument';
import { automaticIntakeCount, intakeReason, intakeReasonTone } from '../../utils/intakeTriage';
import ReservedSlot from '../ui/ReservedSlot';
import LoadCheckFailed from '../ui/LoadCheckFailed';

/**
 * まだ誰にも紐付いていない写し＝<b>預かり</b>の一覧（第 2 便 2-B）。
 *
 * <h2>なぜ要るのか</h2>
 *
 * <p>顧客が決まる前に受け付けられるようにした以上、<b>成約せずに帰った客の写しが必ず残る</b>。
 * 当場では追わない（大王の裁定 2026-09-05: 客が帰ったあとに画面で急かしても
 * 次の客を待たせるだけ）ので、<b>拾い直す場所</b>がここになる。
 * 無いと、受け付けた写しが誰の目にも触れないまま溜まり続ける。</p>
 *
 * <h2>🔴 件数だけを出さない</h2>
 *
 * <p>計画 §5.3:「件数だけだと慣れる」。3 件が<b>3 か月置き去り</b>なのか
 * <b>今日の 3 件</b>なのかで意味が正反対なので、いちばん古いものが何日前かを出す。</p>
 *
 * <p><b>サムネイルは出さない</b>（裁定）—— 用の無い人の目に身分証を一日中さらさない。
 * 画像を見るのは ADMIN の詳細経路だけ（閲覧監査が残る）。</p>
 *
 * <p><b>削除はオーナーだけ</b>（裁定 §2.5）。2026-11-01 から枠ごとオーナーにだけ出す（下記）。</p>
 */
/**
 * 🔴 大王 2026-10-30（D 草稿 v1 FeAGVUxE8oJqwaAcMkRfrQ・問答卡）: 「預かり中の写し 77 件」は 1 件ずつ<b>なぜそこに在るか</b>が
 * 判らなかった（「看不懂、是干什么用的」）。<b>人が手を動かす写しだけ</b>を並べ、行ごとに理由とすることを書く。
 * 撮り直しの捨て札・受付が完了した写し・取消／期限切れの受付の写しは後端の夜の整理が片付けるので出さない（件数だけ右上）。
 * 振り分けは後端 `IntakeTriage` 1 か所（ここで条件を書き直さない）。
 *
 * 🔴 大王 2026-11-01 問答卡: 「登记到客户」は外した（「反人类」）。伝票の本人確認記録が指している写しは後端が
 * 頁へ出さず伝票と一緒に残す（{@code IntakeTriage.KEPT_BY_LEDGER}）ので、ここに残るのは<b>どの取引にも使われていない</b>写しだけ。
 * 人がすることは「要らなければ消す」1 つで、消せるのはオーナーだけ（裁定 §2.5）なので、枠もオーナーにだけ出す。
 *
 * 草稿どおり行は最初から並べる（10-12 の「既定は 1 行」は 325 件を並べていた頃の手当て）。
 * 並ぶのは人の手が要る物だけになったが、万一溜まっても頁が伸び切らないよう 20 件ずつ。
 */
export const INTAKE_PAGE_SIZE = 20;

/**
 * @param onSettled 最初の読み込みが返った（失敗も含む）ときに 1 回呼ぶ。顧客管理の頁はこれを待ってから
 *   下の一覧を画く（裁定 111/120「④ 等齐再画」—— 後からこの枠が出て下を押し下げない）
 */
export default function IdDocumentIntakePanel({ onSettled }: { onSettled?: () => void } = {}) {
  const { t } = useI18n();
  const role = useAuthStore((s) => s.role);
  const [view, setView] = useState<IntakeTriageView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const items: IntakeTriageRow[] = view?.rows ?? [];
  const setItems = useCallback((update: (prev: IntakeTriageRow[]) => IntakeTriageRow[]) => {
    setView((prev) => (prev ? { ...prev, rows: update(prev.rows ?? []) } : prev));
  }, []);
  const settledRef = useRef(false);
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;
  const [busyId, setBusyId] = useState<number | null>(null);
  /**
   * 削除を一度押した行。<b>二段にする</b> —— 預かりの写しは消すと二度と戻らないのに、
   * 一覧の釦は指が滑る位置に並ぶ（弾窓にしないのは、この画面の他の破壊操作と同じ流儀）。
   */
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  /* 🔴 まとめて消す（大王の指摘 2026-09-19「为什么不能批量操作呢」）。
     ⚠️ 確認は<b>中身を並べてから</b> —— 件数だけの確認は、同じ日に本物のお客様 1 件を
     巻き込んで消している。選んだ物を人が読める形で出すのがこの機能の本体。 */
  const [selected, setSelected] = useState<number[]>([]);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const bulkPending = useRef(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [shownCount, setShownCount] = useState(INTAKE_PAGE_SIZE);
  const shownItems = items.slice(0, shownCount);
  // 件数・確認内容・送信 ID は同じ現在の一覧から取る。消えた行を送らない。
  const selectedItems = items.filter((item) => selected.includes(item.id));
  const selectedCount = selectedItems.length;
  const actionsBusy = bulkBusy || busyId !== null;

  const load = useCallback(async () => {
    try {
      const res = await idDocumentIntakeApi.triage();
      const next: IntakeTriageView = { rows: res.data?.rows ?? [], automatic: res.data?.automatic ?? {} };
      setView(next);
      setLoadFailed(false);
      setSelected((prev) => prev.filter((id) => next.rows.some((item) => item.id === id)));
    } catch {
      // 読めないことは顧客管理を止める理由ではない。ただし黙って消さず、この枠の場所に赤で出す（裁定 120）
      setLoadFailed(true);
    } finally {
      if (!settledRef.current) {
        settledRef.current = true;
        onSettledRef.current?.();
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const removeSelected = useCallback(async () => {
    if (role !== 'ADMIN' || bulkPending.current || busyId !== null || selectedCount === 0) return;
    bulkPending.current = true;
    setBulkBusy(true);
    setBulkError(null);
    try {
      const { data } = await idDocumentIntakeApi.removeAll(selectedItems.map((item) => item.id));
      setItems((prev) => prev.filter((i) => !data.deleted.includes(i.id)));
      setSelected(data.skipped.map((item) => item.intakeId));
      setConfirmBulk(false);
      if (data.skipped.length > 0) {
        // ⚠️ 消せなかった物は<b>黙って消えたことにしない</b>。件数と理由を言う
        toast.warning(t('idDoc.intake.bulkPartly', {
          deleted: String(data.deleted.length), skipped: String(data.skipped.length),
        }));
      } else {
        toast.success(t('idDoc.intake.bulkDeleted', { count: String(data.deleted.length) }));
      }
    } catch (err) {
      const message = getApiErrorMessage(err, t('idDoc.intake.deleteFailed'));
      setBulkError(message);
      toast.error(message);
    } finally {
      bulkPending.current = false;
      setBulkBusy(false);
    }
  }, [role, busyId, selectedCount, selectedItems, setItems, t]);

  const remove = useCallback(
    async (intake: IntakeTriageRow) => {
      setBusyId(intake.id);
      try {
        await idDocumentIntakeApi.remove(intake.id);
        setItems((prev) => prev.filter((i) => i.id !== intake.id));
        setSelected((prev) => prev.filter((id) => id !== intake.id));
        setConfirmDelete(null);
        toast.success(t('idDoc.intake.deleted'));
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('idDoc.intake.deleteFailed')));
      } finally {
        setBusyId(null);
      }
    },
    [setItems, t]
  );

  if (loadFailed && view == null) {
    return (
      <LoadCheckFailed className="mb-4" onRetry={() => void load()}
        message={t('idDoc.intake.loadFailed')} testId="id-doc-intake-load-failed" />
    );
  }
  // 人の手が要る写しが 1 件も無い日は、この枠そのものを出さない（毎日「0 件」を見せない）。
  // オーナー以外は消せない＝することが無いので出さない（大王 11-01）
  if (items.length === 0 || role !== 'ADMIN') return null;

  const now = Date.now();
  const automatic = automaticIntakeCount(view);

  return (
    <div
      className="mb-4 rounded-lg border border-line bg-surface-card"
      data-testid="id-doc-intake-panel"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <p className="text-sm font-bold">{t('idDoc.intake.title')}</p>
        <span className="rounded-full accent-amber-bg accent-amber px-2.5 text-xs font-bold tabular-nums"
          data-testid="id-doc-intake-summary">
          {t('idDoc.intake.count', { count: String(items.length) })}
        </span>
        <span className="ml-auto text-xs text-content-secondary" data-testid="id-doc-intake-automatic">
          {t('idDoc.intake.automatic', { count: String(automatic) })}
        </span>
        {role === 'ADMIN' && (
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <Button variant="secondary" size="sm"
              disabled={actionsBusy || shownItems.every((item) => selected.includes(item.id))}
              // 全選択は「見えている分」だけ。見ていない預かりまで一括削除へ載せない
              onClick={() => setSelected((prev) => [...new Set([...prev, ...shownItems.map((item) => item.id)])])}
              data-testid="id-doc-intake-select-all">
              {t('idDoc.intake.selectAll')}
            </Button>
            <Button variant="secondary" size="sm"
              disabled={actionsBusy || selectedCount === 0}
              onClick={() => { setSelected([]); setConfirmBulk(false); setBulkError(null); }}
              data-testid="id-doc-intake-clear-all">
              {t('idDoc.intake.clearAll')}
            </Button>
            {/* 釦は常に置き、選んでいない間は押せないだけ（出入りで隣を動かさない・裁定 111） */}
            <Button variant="danger" size="sm" disabled={actionsBusy || selectedCount === 0}
              onClick={() => { setBulkError(null); setConfirmDelete(null); setConfirmBulk(true); }}
              data-testid="id-doc-intake-bulk-delete">
              {t('idDoc.intake.bulkDelete', { count: String(selectedCount) })}
            </Button>
          </div>
        )}
      </div>

      {/* 件数だけで確認させない。一覧と確定釦を同じダイアログに置く。 */}
      {role === 'ADMIN' && confirmBulk && selectedCount > 0 && createPortal(
        <Modal title={t('idDoc.intake.bulkDelete', { count: String(selectedCount) })}
          ariaLabel={t('idDoc.intake.bulkDelete', { count: String(selectedCount) })}
          onClose={() => { if (!bulkPending.current) setConfirmBulk(false); }}
          maxWidth="max-w-2xl">
          <div className="p-4" data-testid="id-doc-intake-bulk-confirm" aria-busy={bulkBusy}>
            <p className="text-sm font-bold accent-red">
              {t('idDoc.intake.bulkAsk', { count: String(selectedCount) })}
            </p>
            <ul className="mt-3 max-h-[45dvh] overflow-y-auto text-sm">
              {selectedItems.map((item) => (
                <li key={item.id} className="flex flex-wrap gap-x-3 gap-y-1 border-b border-line py-2 last:border-b-0">
                  <span className="tabular-nums">{item.plateNo || t('idDoc.intake.noPlate')}</span>
                  <span className="font-bold break-all">{item.ocrName || t('idDoc.intake.nameUnread')}</span>
                  <span className="text-content-secondary">{formatIdDocumentDate(item.createdAt)}</span>
                </li>
              ))}
            </ul>
            <ReservedSlot heightClass="h-8">{bulkError && <p data-no-jump="reserved" role="alert" className="mt-3 text-sm accent-red">{bulkError}</p>}</ReservedSlot>
            <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-line pt-3">
              <Button variant="secondary" disabled={bulkBusy} onClick={() => setConfirmBulk(false)}>
                {t('idDoc.intake.deleteCancel')}
              </Button>
              <Button variant="danger" onClick={() => void removeSelected()} disabled={bulkBusy}
                data-testid="id-doc-intake-bulk-confirm-ok">
                {t(bulkBusy ? 'idDoc.intake.deleting' : 'idDoc.intake.deleteConfirm')}
              </Button>
            </div>
          </div>
        </Modal>, document.body
      )}

      <ul data-testid="id-doc-intake-list">
        {shownItems.map((intake) => {
          const days = intakeAgeDays(intake.createdAt, now);
          const reason = intakeReason(intake.reason);
          const tone = intakeReasonTone(reason);
          return (
            <li key={intake.id} className="border-b border-line px-4 py-2.5 last:border-b-0"
              data-testid={`id-doc-intake-row-${intake.id}`}>
              <div className="grid grid-cols-1 items-center gap-x-4 gap-y-1 md:grid-cols-[auto_6rem_10rem_1fr_auto]">
                {/* 🔴 まとめて選ぶための枠。触るのは ADMIN の画面なので既定は未選択 */}
                {role === 'ADMIN' ? <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={selected.includes(intake.id)}
                  disabled={actionsBusy || confirmBulk}
                  onChange={(e) => setSelected((prev) =>
                    e.target.checked ? [...prev, intake.id] : prev.filter((x) => x !== intake.id))}
                  aria-label={t('idDoc.intake.select')}
                  data-testid={`id-doc-intake-check-${intake.id}`}
                /> : <span />}
                <span className="text-base font-bold tabular-nums">
                  {intake.plateNo || t('idDoc.intake.noPlate')}
                </span>
                {/* 🔴 <b>誰の写しか</b>。これが無いせいで、消してよい物かを人が判断できなかった */}
                <span className="min-w-0">
                  <span className="block font-bold break-all" data-testid={`id-doc-intake-name-${intake.id}`}>
                    {intake.ocrName || t('idDoc.intake.nameUnread')}
                  </span>
                  <span className="block text-xs text-content-secondary">
                    {formatIdDocumentDate(intake.createdAt)}
                    {days != null && ` · ${t('idDoc.intake.age', { days: String(days) })}`}
                    {intake.createdByName && ` · ${intake.createdByName}`}
                  </span>
                </span>
                {/* 🔴 なぜここに在るか・どうすればよいか（大王「看不懂」への答え） */}
                <span className="min-w-0 text-sm" data-testid={`id-doc-intake-reason-${intake.id}`} data-reason={reason}>
                  <span className={`mr-1.5 inline-block rounded-md px-2 text-xs font-bold ${
                    tone === 'amber' ? 'accent-amber-bg accent-amber' : 'accent-blue-bg accent-blue'}`}>
                    {t(`idDoc.intake.reason.${reason}.tag`)}
                  </span>
                  {t(`idDoc.intake.reason.${reason}.why`)}
                  {intake.sessionCustomerName && (
                    <span className="ml-1 text-content-secondary">
                      {t('idDoc.intake.sessionCustomer', { name: intake.sessionCustomerName })}
                    </span>
                  )}
                  <span className="block text-xs text-content-secondary">{t('idDoc.intake.hint')}</span>
                </span>
                <span className="flex flex-wrap justify-end gap-2 text-xs">
                  {/* 削除はオーナーだけ（裁定 §2.5）。消えると二度と戻らない */}
                  {role === 'ADMIN' && confirmDelete !== intake.id && (
                    <button
                      type="button"
                      className="rounded-lg border border-line accent-red px-3 py-1.5 max-md:min-h-touch hover:brightness-95"
                      onClick={() => setConfirmDelete(intake.id)}
                      disabled={actionsBusy || confirmBulk}
                      data-testid="id-doc-intake-delete"
                    >
                      {t('idDoc.intake.delete')}
                    </button>
                  )}
                  {role === 'ADMIN' && confirmDelete === intake.id && (
                    <>
                      <span className="accent-red font-bold" data-testid="id-doc-intake-delete-ask">
                        {t('idDoc.intake.deleteAsk')}
                      </span>
                      <button
                        type="button"
                        className="rounded-lg border accent-red-border accent-red-bg accent-red px-3 py-1.5 font-bold max-md:min-h-touch"
                        onClick={() => void remove(intake)}
                        disabled={actionsBusy || confirmBulk}
                        data-testid="id-doc-intake-delete-confirm"
                      >
                        {t('idDoc.intake.deleteConfirm')}
                      </button>
                      <button
                        type="button"
                        className="rounded-lg border border-line px-3 py-1.5 max-md:min-h-touch hover:bg-surface-hover"
                        onClick={() => setConfirmDelete(null)}
                      >
                        {t('ui.common.cancel')}
                      </button>
                    </>
                  )}
                </span>
              </div>

            </li>
          );
        })}
      </ul>
      {items.length > shownCount && (
        <div className="border-t border-line px-4 py-2">
          <Button variant="secondary" size="sm" data-testid="id-doc-intake-more"
            onClick={() => setShownCount((c) => c + INTAKE_PAGE_SIZE)}>
            {t('idDoc.intake.more', { count: String(Math.min(INTAKE_PAGE_SIZE, items.length - shownCount)), rest: String(items.length - shownCount) })}
          </Button>
        </div>
      )}
      <p className="border-t border-line px-4 py-2 text-xs text-content-secondary" data-testid="id-doc-intake-foot">
        {t('idDoc.intake.foot')}
      </p>
    </div>
  );
}
