import { useEffect, useState } from 'react';
import { applyCounterAutofill, keepCounterAutofill, type CounterAutofillHeld, type CounterAutofillSide } from '../../api/counter';
import { customerApi } from '../../api/customers';
import { customerIdThumbSrc } from '../../hooks/useCustomerIdThumbs';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import {
  autofillBirthLabel, autofillDiffs, autofillHeldImageCount, autofillReadAt, autofillThumbIds, autofillVisitLabel,
} from '../../utils/idAutofillHeld';

/**
 * 証件の自動更新を<b>護欄で止めた</b>ときのカード（大王 2026-11-04「照这版做」・裁定 190〔仮番〕・
 * D 草稿 https://claude.ai/artifact/D7WEytMs3HNqniUWw8dpyU ）。
 *
 * <p>🔴 開単頁の浮き層 {@code counter-pc-float-cards} に出す（裁定 111: 明細を押し下げない）。客区 410px には入れない（10-08）。
 * 保存も印刷も止めない。押さなければ登録は変わらない（後端が履歴に 1 行残している）。
 * 押した結果はカードを閉じて toast（呼び手）。合わせられなかったときだけ、予約してある 1 行へ理由を出してカードを残す。
 * 他の候補は見るだけ（「切り替えて合わせる」はこの便では作らない・大王 11-04）。</p>
 */
export default function IdAutofillHeldCard({ sessionId, slipId, held, folded, onFoldedChange, onApplied, onKept }: {
  sessionId: string;
  slipId: number;
  held: CounterAutofillHeld;
  folded: boolean;
  onFoldedChange: (folded: boolean) => void;
  onApplied: () => void;
  onKept: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const many = held.reason === 'SAME_PLATE_SURNAME';
  const docName = held.document.name ?? '';
  const curName = held.current.name ?? '';

  /* 小図は既存の id-thumbs（閲覧監査つき）。カード 1 枚につき 1 回だけ聞く —— 依存を id の並びにし、たたんでも再保存でも聞き直さない。
     base64 はこの画面の state にだけ置く（store・localStorage へ入れない） */
  const thumbIds = autofillThumbIds(held).join(',');
  useEffect(() => {
    if (!thumbIds) return undefined;
    const controller = new AbortController();
    customerApi.idThumbs(thumbIds.split(',').map(Number), controller.signal).then((res) => {
      const next: Record<number, string> = {};
      for (const r of Array.isArray(res.data) ? res.data : []) {
        const src = customerIdThumbSrc(r);
        if (src) next[r.customerId] = src;
      }
      setThumbs(next);
    }).catch(() => { /* 取れなければ灰色の枠のまま。業務は止めない */ });
    return () => controller.abort();
  }, [thumbIds]);

  const apply = async () => {
    setBusy(true); setFailed(false);
    try {
      await applyCounterAutofill(sessionId, { slipId, customerId: held.customerId, expected: held.current, expectedDocument: held.document });
      onApplied();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const keep = async () => {
    setBusy(true);
    try {
      await keepCounterAutofill(sessionId, { slipId, customerId: held.customerId });
    } catch {
      /* 登録は変わっていないので「変えていません」は本当のまま。覚えられなかった分は次の保存でもう一度出るだけ */
    } finally {
      setBusy(false);
    }
    onKept();
  };

  if (folded) {
    return (
      <button type="button" onClick={() => onFoldedChange(false)} data-testid="autofill-held-folded"
        className="pointer-events-auto inline-flex h-[30px] items-center gap-1.5 self-end rounded-full border-2 border-amber-400 bg-amber-50 px-3 text-xs font-extrabold text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300">
        {t('counterAutofill.title')} <span aria-hidden="true">▾</span>
      </button>
    );
  }

  const diffs = autofillDiffs(held);
  const readAt = autofillReadAt(held.documentReadAt);
  const differsTag = (
    <span className="ml-1 flex-none rounded bg-red-50 px-1 text-[10px] font-extrabold text-red-700 dark:bg-red-950 dark:text-red-300">
      {t('counterAutofill.differs')}
    </span>
  );
  const redIf = (on: boolean) => (on ? 'font-extrabold text-red-700 dark:text-red-300' : '');
  // 🔴 長い氏名・住所でも「違う」札を切らない（札は flex-none・字だけ省略）
  const sideLine = (cls: string, on: boolean, text: string, title?: string) => (
    <div className={`flex items-center ${cls} ${redIf(on)}`} title={title}>
      <span className="min-w-0 truncate">{text}</span>
      {on ? differsTag : null}
    </div>
  );
  const side = (s: CounterAutofillSide) => (
    <>
      {sideLine('text-base font-extrabold', diffs.name, s.name || '—', s.name ?? undefined)}
      {sideLine('text-xs tabular-nums', diffs.birth, `${t('counterAutofill.birth')} ${autofillBirthLabel(s.birthDate)}`)}
      {sideLine('text-xs', diffs.address, s.address || '—', s.address ?? undefined)}
    </>
  );
  const sideLabel = 'block text-[11px] font-bold text-content-secondary';
  const sideBox = 'min-w-0 rounded-lg border border-line bg-surface-card px-2.5 py-1.5';
  const docBox = 'min-w-0 rounded-lg border border-blue-600 bg-blue-50 px-2.5 py-1.5 dark:bg-blue-950';
  const button = 'flex w-full flex-col items-center justify-center rounded-lg border px-2 py-0.5 text-center font-extrabold leading-tight disabled:opacity-50';
  const primary = 'border-blue-600 bg-blue-600 text-white';
  const plain = 'border-line bg-surface-card text-content';
  const subLine = 'max-w-full truncate text-[11px] font-semibold opacity-85';
  const foldButton = (
    <button type="button" onClick={() => onFoldedChange(true)} data-testid="autofill-held-fold"
      className="absolute right-1.5 top-0.5 h-5 px-1 text-[11px] font-bold text-content-secondary">
      {t('counterAutofill.fold')} <span aria-hidden="true">▴</span>
    </button>
  );
  const failedLine = (
    <div className="mt-0.5 h-[18px] truncate text-xs font-bold text-red-700 dark:text-red-300" data-testid="autofill-held-error">
      {failed ? t('counterAutofill.failed') : ''}
    </div>
  );
  const cardClass = 'pointer-events-auto relative rounded-xl border-2 border-amber-400 bg-amber-50 px-3 py-2.5 text-[13px] leading-snug text-content dark:border-amber-700 dark:bg-amber-950';
  const heading = 'pr-1 text-[15px] font-extrabold text-amber-800 dark:text-amber-300';
  const reason = (
    <div className="font-bold text-amber-800 dark:text-amber-300" data-testid="autofill-held-reason">
      {t(`counterAutofill.reason.${held.reason}` as TranslationKey)}
    </div>
  );

  if (many) {
    const columns = held.candidates.length >= 3
      ? 'lg:grid-cols-[230px_170px_repeat(3,minmax(0,1fr))_128px]'
      : 'lg:grid-cols-[230px_170px_repeat(2,minmax(0,1fr))_128px]';
    return (
      <div className={cardClass} data-testid="autofill-held">
        {foldButton}
        <div className={`grid grid-cols-1 items-stretch gap-2 sm:grid-cols-2 ${columns}`}>
          <div className="min-w-0">
            <div className={heading}>{t('counterAutofill.titleMany', { count: autofillHeldImageCount(held) })}</div>
            {reason}
            <div className="mt-0.5 text-xs text-content-secondary">{t('counterAutofill.safeMany')}</div>
            {failedLine}
          </div>
          <div className={docBox} data-testid="autofill-held-document">
            <small className={sideLabel}>{t('counterAutofill.document')}</small>
            <div className="truncate text-[15px] font-extrabold" title={docName}>{docName || '—'}</div>
            <div className="truncate text-xs tabular-nums">{t('counterAutofill.birth')} {autofillBirthLabel(held.document.birthDate)}</div>
            <div className="truncate text-xs" title={held.document.address ?? undefined}>{held.document.address || '—'}</div>
          </div>
          {held.candidates.map((c) => {
            const isCurrent = c.customerId === held.customerId;
            return (
              <div key={c.customerId} data-testid={`autofill-held-candidate-${c.customerId}`}
                className={`flex min-w-0 flex-col gap-0.5 rounded-lg bg-surface-card ${isCurrent ? 'border-2 border-blue-600 px-[7px] py-[5px]' : 'border border-line px-2 py-1.5'}`}>
                <div className="flex min-w-0 items-center gap-[7px]">
                  {thumbs[c.customerId]
                    ? <img src={thumbs[c.customerId]} alt="" data-testid={`autofill-held-thumb-${c.customerId}`} className="h-[30px] w-11 flex-none rounded border border-line object-cover" />
                    : <div className="h-[30px] w-11 flex-none rounded border border-line bg-surface-alt" aria-hidden="true" />}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-extrabold" title={c.name}>{t('counterAutofill.candidate', { name: c.name || '—' })}</div>
                    <div className="flex flex-wrap items-center gap-1 text-[11px] text-content-secondary">
                      {isCurrent ? <span className="rounded bg-blue-50 px-1 text-[10px] font-extrabold text-blue-700 dark:bg-blue-950 dark:text-blue-300">{t('counterAutofill.thisSlip')}</span> : null}
                      {c.hasIdImage ? null : <span className="rounded bg-surface-alt px-1 text-[10px] font-extrabold" data-testid="autofill-held-no-image">{t('counterAutofill.noImage')}</span>}
                      <span>No.{c.customerId}</span>
                    </div>
                  </div>
                </div>
                <div className="truncate text-xs tabular-nums">{t('counterAutofill.birth')} {autofillBirthLabel(c.birthDate)}</div>
                <div className="truncate text-xs tabular-nums">{t('counterAutofill.candidateSub', { plate: c.plateNo ?? '—', last: autofillVisitLabel(c.lastVisit) })}</div>
                <div className="mt-auto pt-1">
                  {isCurrent
                    ? <button type="button" disabled={busy} onClick={() => void apply()} data-testid="autofill-held-apply"
                        className={`${button} ${primary} min-h-[36px] text-[13px]`}>{t('counterAutofill.applyThis')}</button>
                    : <div className="flex min-h-[36px] items-center justify-center text-[11px] text-content-secondary">{t('counterAutofill.viewOnly')}</div>}
                </div>
              </div>
            );
          })}
          <div className="flex flex-col justify-center gap-1.5">
            {held.moreCandidates > 0
              ? <div className="text-center text-xs font-bold text-content-secondary" data-testid="autofill-held-more">{t('counterAutofill.more', { count: held.moreCandidates })}</div>
              : null}
            <button type="button" disabled={busy} onClick={() => void keep()} data-testid="autofill-held-keep"
              className={`${button} ${plain} min-h-[44px] text-sm`}>{t('counterAutofill.keepAll')}</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={cardClass} data-testid="autofill-held">
      {foldButton}
      <div className="grid grid-cols-1 items-stretch gap-2.5 sm:grid-cols-2 lg:grid-cols-[350px_minmax(0,1fr)_minmax(0,1fr)_216px]">
        <div className="min-w-0">
          <div className={heading}>{t('counterAutofill.title')}</div>
          {reason}
          <div className="mt-0.5">{t('counterAutofill.guide')}</div>
          <div className="mt-0.5 text-xs text-content-secondary">{t('counterAutofill.safe')}</div>
          {failedLine}
        </div>
        <div className={sideBox} data-testid="autofill-held-current">
          <small className={sideLabel}>{t('counterAutofill.current', { no: held.customerId })}</small>
          {side(held.current)}
        </div>
        <div className={docBox} data-testid="autofill-held-document">
          <small className={sideLabel}>{readAt
            ? t(readAt.today ? 'counterAutofill.documentReadToday' : 'counterAutofill.documentReadOn', { date: readAt.date, time: readAt.time })
            : t('counterAutofill.document')}</small>
          {side(held.document)}
        </div>
        {/* 上の 12px は右上の「たたむ」の場所（釦に重ねない） */}
        <div className="flex min-w-0 flex-col justify-end gap-1.5 pt-3">
          <button type="button" disabled={busy} onClick={() => void apply()} data-testid="autofill-held-apply"
            className={`${button} ${primary} min-h-[40px] text-sm`} title={docName}>
            {t('counterAutofill.apply')}<small className={subLine}>{t('counterAutofill.applyTo', { name: docName || '—' })}</small>
          </button>
          <button type="button" disabled={busy} onClick={() => void keep()} data-testid="autofill-held-keep"
            className={`${button} ${plain} min-h-[40px] text-sm`} title={curName}>
            {t('counterAutofill.keep')}<small className={subLine}>{t('counterAutofill.keepAs', { name: curName || '—' })}</small>
          </button>
        </div>
      </div>
    </div>
  );
}
