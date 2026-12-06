import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { decideCounterIdentity, getCounterIdentity, type CounterIdentityCandidate, type CounterIdentityContext } from '../../api/counter';
import { idDocumentApi } from '../../api/idDocuments';
import { useCounterIdThumb } from '../../hooks/useCounterIdThumb';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { Modal } from '../ui';
import ReservedSlot from '../ui/ReservedSlot';

/**
 * 🔴 P0 A「客人先签字，打印前在电脑上认人」（大王 2026-10-10 08:19・草稿 D ② 大王批准）。
 *
 * <p>認人が決まらず署名へ進んだ受付（待認）を、PC が「どなたの伝票か」で決める。受付条の卡片（variant=card）と
 * 印刷の門の対話框（variant=dialog）は同じ部品 —— 出口は必ず三つ（この方です／新しいお客様として登録／検索して選ぶ）。</p>
 * <ul>
 *   <li>「新しいお客様として登録」は決して灰にしない（宁可错了，也不能挡营业）</li>
 *   <li>本次の証件と硬く食い違う候補（後端 conflict）は選べず、理由を出す（A 審 P1-①）</li>
 *   <li>焦点: 卡片は奪わない。対話框は最初の選べる「この方です」、候補が無ければ検索。新規登録には置かない（Enter の反射で新客を作らない）</li>
 *   <li>「認人してからお支払いください」—— 印刷を止めても現金は止まらないので、先に払わない一言（総司令 2026-10-10）</li>
 * </ul>
 */
export interface CounterIdentityChoiceProps {
  sessionId: string;
  pcTabKey: string;
  variant: 'card' | 'dialog';
  onDecided: (result: { customerId: number; created: boolean }) => void;
  /** 「ほかのお客様を検索して選ぶ」: 顧客欄で選ばせる（選んだ客を SAME で決めるのは呼び手） */
  onSearch: () => void;
  /** 卡片の「ほか N 人」: 横にスクロールさせず、全員を並べる対話框を開く（D 審・漏れて見落とさない） */
  onMore?: () => void;
  /** 対話框だけ: 「キャンセル（印刷しない）」 */
  onCancel?: () => void;
  /** 対話框だけ: 足元左の「署名なしで強制印刷」（大王 2026-10-14・草稿 D pc-force-print-v1）。中身は呼び手が持つ */
  forcePrint?: ReactNode;
}

const CARD_LIMIT = 3;

function shortDate(iso: string | null): string | null {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  return m ? `${m[2]}/${m[3]}` : null;
}

function CandidatePhoto({ candidate, large }: { candidate: CounterIdentityCandidate; large: boolean }) {
  const { t } = useI18n();
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => {
    if (!candidate.hasStoredFront) return;
    const controller = new AbortController();
    let alive = true;
    // 写しのある候補だけ読む（読むたびに後端が閲覧監査を書く）。写真は最大 120×76 で拡大も無いので縮小版（長辺 320px）で足りる
    // —— 原図は平均約 335KB で、候補の人数ぶん読むと卡片が出るまで待たされる（性能体検 #3・2026-11-18）
    void idDocumentApi.getSideImage(candidate.customerId, 'FRONT', undefined, controller.signal, true).then(({ data }) => {
      if (alive && ['image/jpeg', 'image/png'].includes(data.mime) && /^[A-Za-z0-9+/=]+$/.test(data.imageBase64))
        setPhoto(`data:${data.mime};base64,${data.imageBase64}`);
    }).catch(() => {});
    return () => { alive = false; controller.abort(); };
  }, [candidate.customerId, candidate.hasStoredFront]);
  const size = large ? 'h-[76px] w-[120px]' : 'h-[46px] w-[72px]';
  return photo
    ? <img src={photo} alt={t('storedFront.photo.alt')} draggable={false} className={`${size} shrink-0 rounded-md border border-line object-cover`} />
    : <span className={`${size} flex shrink-0 items-center justify-center rounded-md border border-dashed border-line text-[11px] text-content-tertiary`}>{t('counterIdentity.noCopy')}</span>;
}

export default function CounterIdentityChoice({ sessionId, pcTabKey, variant, onDecided, onSearch, onMore, onCancel, forcePrint }: CounterIdentityChoiceProps) {
  const { t } = useI18n();
  const [context, setContext] = useState<CounterIdentityContext | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const firstPickRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLButtonElement | null>(null);
  const alive = useRef(true);
  const dialog = variant === 'dialog';
  const currentThumb = useCounterIdThumb(context?.intakeId ?? null);

  useEffect(() => {
    alive.current = true;
    getCounterIdentity(sessionId, pcTabKey)
      .then(next => { if (alive.current) setContext(next); })
      .catch(err => { if (alive.current) setError(getApiErrorMessage(err, t('counterIdentity.failed'))); });
    return () => { alive.current = false; };
    // 受付・タブが同じ間は 1 回だけ読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, pcTabKey]);

  /* 対話框の焦点: 最初の選べる「この方です」、無ければ検索。新規登録には置かない */
  useEffect(() => {
    if (!dialog || !context) return;
    (firstPickRef.current ?? searchRef.current)?.focus();
  }, [dialog, context]);

  const decide = async (choice: 'SAME' | 'NEW', customerId?: number) => {
    if (busy || !context) return;
    setBusy(true); setError(null);
    try {
      const out = await decideCounterIdentity(sessionId, { pcTabKey, version: context.version, choice, ...(customerId != null ? { customerId } : {}) });
      if (alive.current) onDecided({ customerId: out.customerId, created: out.created });
    } catch (err) {
      if (alive.current) setError(getApiErrorMessage(err, t('counterIdentity.failed')));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const candidates = context?.candidates ?? [];
  const shown = dialog || showAll ? candidates : candidates.slice(0, CARD_LIMIT);
  const hidden = candidates.length - shown.length;
  const expired = context?.status === 'EXPIRED';
  const firstSelectable = shown.find(c => !c.conflict)?.customerId;
  const title = expired ? t('counterIdentity.titleExpired') : t('counterIdentity.title');

  const pickButton = (c: CounterIdentityCandidate) => {
    const date = shortDate(c.lastVisit);
    return (
      <div key={c.customerId} className={`flex shrink-0 items-center gap-2 rounded-lg border-2 bg-surface-card px-2 py-1 ${c.conflict ? 'border-line opacity-80' : 'border-amber-400'}`}>
        <CandidatePhoto candidate={c} large={dialog} />
        <button type="button" disabled={busy || c.conflict} ref={c.customerId === firstSelectable ? firstPickRef : undefined}
          onClick={() => void decide('SAME', c.customerId)} data-identity-pick={c.customerId}
          className="flex flex-col items-start text-left disabled:cursor-not-allowed">
          <b className={`text-sm ${c.conflict ? 'text-content-tertiary' : 'text-blue-700 dark:text-blue-300'}`}>
            {c.conflict ? t('counterIdentity.notSelectable') : dialog ? t('counterIdentity.thisPersonPrint') : t('counterIdentity.thisPerson')}
          </b>
          <span className="text-sm text-content">{t('counterIdentity.candidateName', { name: c.name, id: c.customerId })}</span>
          <small className="text-xs text-content-secondary">
            {[c.plateNo ? t('counterIdentity.plate', { plate: c.plateNo }) : null, date ? t('counterIdentity.lastVisit', { date }) : null].filter(Boolean).join('・')}
          </small>
          {c.conflict && <small className="text-xs font-semibold text-red-600 dark:text-red-400">{t('counterIdentity.conflictReason')}</small>}
        </button>
      </div>
    );
  };

  // 卡片では縦に 2 段（高さを候補の数に依らず一定に・一屏契約）、対話框では横並び
  const exitHeight = dialog ? 'min-h-[44px]' : 'min-h-[34px]';
  const exits = (
    <>
      <button type="button" disabled={busy || !context} onClick={() => void decide('NEW')}
        className={`${exitHeight} shrink-0 whitespace-nowrap rounded-lg border border-blue-600 bg-surface-card px-3 text-sm font-bold text-blue-700 dark:text-blue-300`}>
        {t('counterIdentity.newCustomer')}
      </button>
      <button type="button" ref={searchRef} disabled={busy} onClick={onSearch}
        className={`${exitHeight} shrink-0 whitespace-nowrap rounded-lg border border-line bg-surface-card px-3 text-sm font-bold text-content`}>
        {t('counterIdentity.search')}
      </button>
    </>
  );

  const payFirst = <p className="text-sm font-bold text-amber-800 dark:text-amber-300">{t('counterIdentity.payFirst')}</p>;
  // 最高指示 111: 失敗の 1 行は席を常に取る（出た瞬間に出口の釦・候補が動かない）
  const errorLine = <ReservedSlot heightClass="h-5">{error && <p role="alert" data-no-jump="reserved" className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}</ReservedSlot>;
  const currentDocument = (
    <div className="flex shrink-0 items-center gap-2">
      {currentThumb
        ? <img src={currentThumb} alt={t('counterIdentity.currentDocument')} className={`${dialog ? 'h-24 w-[150px]' : 'h-[46px] w-[72px]'} rounded-md border border-line object-cover`} />
        : null}
      <div className="text-xs text-content-secondary"><b className="text-sm text-content">{t('counterIdentity.currentDocument')}</b>
        {context?.person?.name ? <><br />{context.person.name}</> : null}</div>
    </div>
  );

  if (dialog) {
    return createPortal(
      <Modal title={t('counterIdentity.dialogTitle')} maxWidth="max-w-4xl" onClose={() => onCancel?.()}>
        <div className="flex flex-col gap-3 p-5" data-testid="counter-identity-dialog">
          <p className="text-sm text-content">{expired ? t('counterIdentity.dialogSubExpired') : candidates.length ? t('counterIdentity.dialogSub') : t('counterIdentity.dialogSubNone')}</p>
          {payFirst}
          <div className="rounded-xl bg-surface-alt p-3">{currentDocument}</div>
          <div className="flex flex-col gap-2">{shown.map(pickButton)}</div>
          {errorLine}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => onCancel?.()}
              className="min-h-[44px] rounded-lg border border-line px-3 text-sm font-bold text-content-secondary">{t('counterIdentity.cancelPrint')}</button>
            {forcePrint}
            <span className="flex-1" />
            {exits}
          </div>
        </div>
      </Modal>, document.body);
  }

  return (
    /* 🔴 一屏契約（1920×945・明細 7 行で印刷釦が画面内・草稿 v1.2 で卡片 115px 以下）: 3 列に固定し折り返さない。
       候補は中央の 1 行に最大 3 人、それ以上は「ほか N 人」で全員の対話框を開く（横スクロールは後ろの人を見落とす・D 審）。
       出口 2 つは右に縦 2 段 —— 候補の数で卡片の高さが変わらない */
    <section aria-label={title} data-testid="counter-identity-card"
      className="mt-2 flex items-center gap-3 rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2 dark:bg-amber-950/30">
      <div className="flex w-[200px] shrink-0 flex-col gap-0.5">
        <b className="text-sm text-amber-800 dark:text-amber-300">{title}</b>
        <span className="text-xs text-content-secondary">{context && !candidates.length ? t('counterIdentity.subNone') : t('counterIdentity.sub')}</span>
        {payFirst}
        {errorLine}
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2" data-testid="counter-identity-candidates">
        {currentDocument}
        {shown.map(pickButton)}
        {hidden > 0 && <button type="button" onClick={() => (onMore ? onMore() : setShowAll(true))}
          className="min-h-[44px] shrink-0 whitespace-nowrap rounded-lg border border-line px-3 text-sm font-bold text-content">{t('counterIdentity.more', { count: hidden })}</button>}
      </div>
      <div className="flex shrink-0 flex-col gap-1">{exits}</div>
    </section>
  );
}
