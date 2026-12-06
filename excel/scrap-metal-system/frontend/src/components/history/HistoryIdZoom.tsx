import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import Modal from '../ui/Modal';
import { idDocumentApi, idDocumentIntakeApi } from '../../api/idDocuments';
import { fetchHistoryIdThumbRecord } from '../../hooks/useHistoryIdThumbs';
import type { Slip, SlipIdThumb } from '../../types';
import {
  idEvidenceFace,
  idZoomBackPlan,
  idZoomBackSource,
  idZoomDescription,
  idZoomFrontSource,
  idZoomStateLabel,
  type IdZoomImageSource,
} from '../../utils/idEvidenceFace';

/**
 * 取引履歴の証件の拡大（2026-10-10 v8 草稿 `zoomPop()`・規格 §2.9）。
 *
 * <ul>
 *   <li>表：THIS_SLIP / REUSED は受付の証件（台帳が凍結した物）、ON_FILE は顧客の控え（現在）。
 *       どちらも既存の口で、<b>開くたびに後端が閲覧監査を 1 行書く</b>。原図は控えない（閉じたら捨てる）</li>
 *   <li>🔴 表の取り先は<b>小図の応答（後端が表・テストでない物だけを選んだ出どころ）だけ</b>。
 *       開いた時点で一覧が持っていた応答を<b>凍結</b>して使い、無ければこの 1 枚だけを引く
 *      （手機・一覧の取得前・取得失敗）。応答に表が無ければ取りに行かず「すべて見る」へ案内する
 *      （一覧の材料から推すと、表裏を見ない受付の口から裏が「表」として出る）。
 *       凍結するのは、開いた後に一覧の取得が終わって取り先が替わると同じ表を 2 回引き、閲覧監査が 2 行になるため</li>
 *   <li>裏：<b>`idBackViewable=true` のときだけ</b>取りに行く（番号法 —— マイナンバーカードの裏面には
 *       個人番号が必ず載る）。それ以外は 1 バイトも取らず、案内の文だけ</li>
 *   <li>Escape はこの拡大<b>だけ</b>を閉じる（宿主が `history:idZoom` を層の帳簿へ載せる。`ui/Modal` は自前の Escape）</li>
 *   <li>出口：✕・「この客の証件をすべて見る」・「伝票を開く」</li>
 * </ul>
 */

type ImageState = { key: string; status: 'ready'; url: string } | { key: string; status: 'failed' };

function sourceKey(src: IdZoomImageSource | null): string {
  if (!src) return '';
  return src.kind === 'intake'
    ? `intake:${src.intakeId}`
    : `doc:${src.customerId}:${src.side}:${src.contactId ?? ''}`;
}

/** 原図を 1 枚取る。閉じた・取り先が替わったら取りやめて、遅れた応答は捨てる */
function useZoomImage(src: IdZoomImageSource | null, attempt: number): 'idle' | 'loading' | 'failed' | { url: string } {
  const key = src ? `${sourceKey(src)}#${attempt}` : '';
  const [state, setState] = useState<ImageState | null>(null);
  useEffect(() => {
    if (!src) return;
    const controller = new AbortController();
    let live = true;
    void (async () => {
      try {
        const res = src.kind === 'intake'
          ? await idDocumentIntakeApi.image(src.intakeId, controller.signal)
          : await idDocumentApi.getSideImage(src.customerId, src.side, src.contactId, controller.signal);
        if (!live) return;
        const mime = res.data?.mime ?? '';
        const b64 = res.data?.imageBase64 ?? '';
        if (!mime.startsWith('image/') || !b64) {
          setState({ key, status: 'failed' });
          return;
        }
        setState({ key, status: 'ready', url: `data:${mime};base64,${b64}` });
      } catch {
        if (live) setState({ key, status: 'failed' });
      }
    })();
    return () => {
      live = false;
      controller.abort();
    };
    // key が src と attempt を全部含んでいる（src の参照は毎レンダ新しい）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!src) return 'idle';
  if (!state || state.key !== key) return 'loading';
  return state.status === 'ready' ? { url: state.url } : 'failed';
}

/** 拡大の 1 欄の姿。unavailable ＝ 後端が出せる表を返さなかった（取りに行かない） */
type PaneImage = ReturnType<typeof useZoomImage> | 'unavailable';

/** 表の取り先（小図の応答）の姿 */
type RecordState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; record: SlipIdThumb | null };

/**
 * 表の取り先を決める。開いた時点の応答（`initial`）が分かっていれば<b>それを凍結</b>して使い、
 * 分からなければ（undefined）この 1 枚だけを引く。失敗は `attempt` を進めると引き直す。
 */
function useZoomRecord(slip: Slip, initial: SlipIdThumb | null | undefined, attempt: number): RecordState {
  const [known] = useState(initial);
  const [fetched, setFetched] = useState<{ attempt: number; value: RecordState } | null>(null);
  useEffect(() => {
    if (known !== undefined) return;
    const controller = new AbortController();
    let live = true;
    void (async () => {
      try {
        const record = await fetchHistoryIdThumbRecord(slip, controller.signal);
        if (live) setFetched({ attempt, value: { status: 'ready', record } });
      } catch {
        if (live) setFetched({ attempt, value: { status: 'failed' } });
      }
    })();
    return () => {
      live = false;
      controller.abort();
    };
    // 拡大は 1 枚の伝票に固定（宿主が key={slip.id} で開き直す）。attempt だけで引き直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);
  if (known !== undefined) return { status: 'ready', record: known };
  if (!fetched || fetched.attempt !== attempt) return { status: 'loading' };
  return fetched.value;
}

function ZoomPane({
  label,
  alt,
  image,
  onRetry,
}: {
  label: string;
  alt: string;
  image: PaneImage;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs text-content-secondary">{label}</div>
      {typeof image === 'object' ? (
        <img src={image.url} alt={alt} className="block w-full rounded border border-line bg-white" data-testid="history-id-zoom-image" />
      ) : image === 'failed' || image === 'idle' || image === 'unavailable' ? (
        // idle ＝ 取り先が無い。unavailable ＝ 後端が「出せる表が無い」と言った（総開関オフ・表でない等）。
        // どちらも取りに行けないので再試行は出さない（出口は下の「この客の証件をすべて見る」）
        <div role="alert" data-testid="history-id-zoom-unavailable" className="flex aspect-[1.6] w-full flex-col items-center justify-center gap-2 rounded border border-line bg-surface-alt p-3 text-center text-sm text-content-secondary">
          <span>{t(image === 'unavailable' ? 'history.idEvidence.zoom.frontElsewhere' : 'history.idEvidence.zoom.failed')}</span>
          {image === 'failed' && (
            <button type="button" onClick={onRetry} className="system-action rounded border border-line px-3 py-1 text-sm max-md:min-h-touch">
              {t('history.idEvidence.zoom.retry')}
            </button>
          )}
        </div>
      ) : (
        <div role="status" className="flex aspect-[1.6] w-full animate-pulse items-center justify-center rounded border border-line bg-surface-alt text-xs text-content-tertiary">
          {t('history.idEvidence.zoom.loading')}
        </div>
      )}
    </div>
  );
}

const PILL_CLASS = {
  blue: 'bg-blue-600/10 text-blue-700 dark:text-blue-300',
  orange: 'bg-[#b25000]/10 text-[#b25000] dark:text-orange-300',
  gray: 'bg-surface-alt text-content-secondary',
} as const;

function slipWhen(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function HistoryIdZoom({
  slip,
  record,
  onClose,
  onOpenSlip,
  onOpenCustomerDocs,
}: {
  slip: Slip;
  /**
   * 開いた時点の小図の応答（出どころ）。null ＝ 後端が「出せる表が無い」と言った（取りに行かない）／
   * undefined ＝ まだ分からない（この 1 枚だけを引く）。<b>開いた後に変わっても読み直さない</b>
   */
  record: SlipIdThumb | null | undefined;
  onClose: () => void;
  onOpenSlip: (slip: Slip) => void;
  onOpenCustomerDocs: (customerId: number) => void;
}) {
  const { t, locale } = useI18n();
  const [recordAttempt, setRecordAttempt] = useState(0);
  const [frontAttempt, setFrontAttempt] = useState(0);
  const [backAttempt, setBackAttempt] = useState(0);
  const face = idEvidenceFace(slip, t);
  const source = useZoomRecord(slip, record, recordAttempt);
  const known = source.status === 'ready' ? source.record : undefined;
  const frontImage = useZoomImage(source.status === 'ready' ? idZoomFrontSource(source.record) : null, frontAttempt);
  const back = useZoomImage(idZoomBackSource(slip), backAttempt);
  if (!face) return null;
  const front: PaneImage = source.status === 'loading'
    ? 'loading'
    : source.status === 'failed'
      ? 'failed'
      : frontImage === 'idle' ? 'unavailable' : frontImage;
  const state = idZoomStateLabel(face.kind, t);
  const description = idZoomDescription(slip, t);
  const backPlan = idZoomBackPlan(slip, known?.docType);

  const title = (
    <span className="flex flex-wrap items-center gap-2">
      <span className="font-bold">{slip.customerName || '—'}</span>
      {state && (
        <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${PILL_CLASS[state.tone]}`} data-testid="history-id-zoom-state">
          {state.text}
        </span>
      )}
      {face.expired && (
        <span className="rounded px-1.5 py-0.5 text-xs font-semibold bg-red-600/10 text-red-700 dark:text-red-300">
          {face.expiredText}
        </span>
      )}
      <span className="text-xs font-normal text-content-secondary">
        {t('history.idEvidence.zoom.slipLine', { no: slip.slipNo, when: slipWhen(slip.transactionDate, locale) })}
      </span>
    </span>
  );

  return (
    <Modal
      title={title}
      ariaLabel={t('history.idEvidence.zoom.aria', { no: slip.slipNo })}
      onClose={onClose}
      maxWidth="max-w-2xl"
      mobileFull
    >
      <div className="p-4" data-testid="history-id-zoom">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ZoomPane
            label={t('history.idEvidence.zoom.front')}
            alt={t('history.idEvidence.zoom.altFront')}
            image={front}
            // 取り先（小図の応答）が落ちたならそれを、原図が落ちたなら原図を引き直す
            onRetry={() => (source.status === 'failed' ? setRecordAttempt((n) => n + 1) : setFrontAttempt((n) => n + 1))}
          />
          {backPlan === 'fetch' ? (
            <ZoomPane
              label={t('history.idEvidence.zoom.backFile')}
              alt={t('history.idEvidence.zoom.altBack')}
              image={back}
              onRetry={() => setBackAttempt((n) => n + 1)}
            />
          ) : (
            <div className="min-w-0">
              <div className="mb-1 text-xs text-content-secondary">{t('history.idEvidence.zoom.back')}</div>
              <div className="flex aspect-[1.6] w-full items-center justify-center rounded border border-dashed border-line p-3 text-center text-sm text-content-secondary" data-testid="history-id-zoom-back-note">
                {t(backPlan === 'myNumber' ? 'history.idEvidence.zoom.backMyNumber' : 'history.idEvidence.zoom.backElsewhere')}
              </div>
            </div>
          )}
        </div>
        {description && <p className="mt-3 text-sm text-content">{description}</p>}
        {face.expired && <p className="mt-1 text-sm text-red-700 dark:text-red-300">{t('history.idEvidence.zoom.expired')}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {slip.customerId != null && (
            <button
              type="button"
              onClick={() => onOpenCustomerDocs(slip.customerId!)}
              className="system-action rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface-hover max-md:min-h-touch"
            >
              {t('history.idEvidence.zoom.allDocs')}
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenSlip(slip)}
            className="system-action rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface-hover max-md:min-h-touch"
          >
            {t('history.idEvidence.zoom.openSlip')}
          </button>
        </div>
        <p className="mt-2 text-xs text-content-tertiary">{t('history.idEvidence.zoom.audit')}</p>
      </div>
    </Modal>
  );
}
