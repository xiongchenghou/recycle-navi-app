import { useRef, useState } from 'react';
import AnchoredOverlay from '../common/AnchoredOverlay';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { dismissFieldBanner } from '../../api/counterTerminals';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { applyFieldTerminalStatus, useFieldTerminalBannerStore } from '../../stores/useFieldTerminalBannerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { useFieldFeatureStore } from '../../stores/useFieldFeatureStore';
import { useFieldOrderLinkStore } from '../../stores/useFieldOrderLinkStore';
import { COUNTER_TODAY_PATH } from '../../utils/counterStrip';
import { formatJoinCode } from '../../utils/counterShift';
import { fieldBannerState, ORDER_STATUS_POP } from '../../utils/counterTerminals';
import { OfflineLine, SharedCodeBox } from './CounterOpenBanner';

/**
 * 開単頁の交易条（緑の行）の ☰ の一覧のいちばん上の外場の格（2026-11-07 大王問答卡で ☰ の左から ☰ の中へ。🔴 大王 2026-10-20 点頭・D 窓 草稿 v1 ①〜④。以前は頁の上の帯・2.0 11-03 で胶囊へ・
 * 同日 大王問答卡 A で標籤行の固定の格へ・2026-11-05 問答卡で標籤行から交易条へ）。OCR の格（{@code CounterOpenBanner}）のすぐ右。
 * 外場を使う店では格は常にあり、平常「✓ 外場」・営業前／テスト中は灰・同期切れは橙と、格の中だけが替わる。
 *
 * <ul>
 *   <li>① 黄「営業中です。使える外場端末がありません（登録 0 台）」＋外場の今日のコード。ADMIN は［端末を登録する］、操作員は［登録済み端末を見る］</li>
 *   <li>② 黄「営業中です。外場端末がつながっていません」＋最後の接続＋コード＋［登録済み端末を見る］</li>
 *   <li>どちらも<b>手で閉じられない</b>。浮き層の点線［今日は外場を使わない］だけが今日の胶囊を畳む（誰が・いつを後端が班に残す・次の営業開始でまた出る）</li>
 *   <li>④ 緑「外場 DT3 がつながりました。外場の単が届きます」を 5 秒。畳んだ後につながっても出す</li>
 *   <li>テストの回・営業前・判らない間は灰の格（黄にしない）。外場の開関が閉じている店は格も取らない</li>
 * </ul>
 * 判断は {@code fieldBannerState}（utils）が持つ。ここは描くだけ。
 */
export default function FieldTerminalBanner() {
  const { t } = useI18n();
  const liveOpen = useCounterDeviceStore((s) => s.liveOpen);
  const testOpen = useCounterDeviceStore((s) => s.testOpen);
  const fieldStatus = useFieldTerminalBannerStore((s) => s.fieldStatus);
  const justConnected = useFieldTerminalBannerStore((s) => s.justConnected);
  const isAdmin = useAuthStore((s) => s.role === 'ADMIN');
  const featureStatus = useFieldFeatureStore((s) => s.status);
  const linkError = useFieldOrderLinkStore((s) => s.status === 'error');
  const retryLink = useFieldOrderLinkStore((s) => s.retry);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const pillRef = useRef<HTMLDivElement>(null);
  const state = fieldBannerState({ liveOpen, testOpen, fieldStatus });

  const dismiss = async () => {
    setBusy(true);
    try {
      const next = await dismissFieldBanner();
      const live = useCounterDeviceStore.getState();
      applyFieldTerminalStatus(next, live.liveOpen, live.testOpen);
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('counterToday.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  // 🔴 帯ではなく<b>交易条の固定の格</b>（裁定 111・大王 2026-11-05 問答卡）。以前は頁のいちばん上の帯で、
  // 出入りのたびに開単頁全体が押し下げられ、緑の 5 秒が消えるとまた跳ね戻っていた。格の外寸は窓の幅だけで決まり、常にある。
  // 状態は格の中で色と字だけ替わる（平常「✓ 外場」・黄・緑の 5 秒・営業前の灰）。題・説明・大きいコード・
  // 端末の釦・［今日は外場を使わない］は字を押すと浮き層で開く（利用者が押す「展开」・裁定 111 の例外）—— 情報は減らさない。
  // 開関が閉じていても同期切れだけは今までどおり知らせる（以前の胶囊は開関を見ていなかった）
  if (!linkError && (featureStatus !== 'on' || fieldStatus?.enabled === false)) return null;

  if (state === 'none' || state === 'off') {
    const register = state === 'none' && isAdmin;
    const title = t(state === 'none' ? 'fieldBanner.noneTitle' : 'fieldBanner.offTitle');
    return (
      <div className={`${SLOT} border-[#b25000] bg-amber-50 text-amber-950 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100`}
        ref={pillRef} role="status" aria-label={title} data-testid="pc-field-banner" data-state={state}>
        <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-1 rounded-full pl-1.5 pr-1 font-bold hover:bg-amber-100 dark:hover:bg-amber-900"
          aria-expanded={detailOpen} onClick={() => setDetailOpen((v) => !v)} data-testid="pc-field-banner-detail-toggle" title={title}>
          <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-amber-500 text-sm font-black text-white">！</span>
          <span className="order-status-cell__label truncate" data-short={t('fieldBanner.pillOk')}>{t(state === 'none' ? 'fieldBanner.pillNone' : 'fieldBanner.pillOff')}</span>
          {fieldStatus?.code && (
            <span className="order-status-cell__code ml-auto shrink-0 rounded-md border border-amber-400 bg-white px-1 text-[15px] font-extrabold tabular-nums text-content-primary dark:bg-gray-900"
              title={`${t('fieldBanner.codeLabel')} — ${t('ocrBanner.codeNote')}`} aria-label={t('fieldBanner.codeLabel')}
              data-testid="pc-field-code" data-kind={fieldStatus.code.kind}>
              {formatJoinCode(fieldStatus.code.code)}
            </span>
          )}
          <span aria-hidden="true" className="order-status-cell__chevron shrink-0 text-xs">▾</span>
        </button>
        {detailOpen && (
          <AnchoredOverlay getAnchor={() => pillRef.current} width={440} maxHeight={420} align="end"
            onDismiss={() => setDetailOpen(false)} label={title}
            className={`${ORDER_STATUS_POP} rounded-xl border border-amber-400 bg-surface-card p-4 text-sm text-content shadow-xl`}>
            <p className="font-bold">{title}{state === 'none' && t('fieldBanner.noneCount')}</p>
            <p className="mt-1 leading-relaxed text-content-secondary" data-testid="pc-field-banner-body">
              {state === 'none' ? t('fieldBanner.noneBody') : <OfflineLine status={fieldStatus} hintKey="fieldBanner.offHint" yesterday />}
            </p>
            {fieldStatus?.code && (
              <div className="mt-3">
                <SharedCodeBox code={fieldStatus.code} large labelKey="fieldBanner.codeLabel" testId="pc-field-code-detail" />
              </div>
            )}
            <button type="button" onClick={() => navigate(COUNTER_TODAY_PATH)} data-testid="pc-field-banner-terminals"
              className={`mt-3 h-10 w-full whitespace-nowrap rounded-lg px-4 font-bold ${register
                ? 'bg-[#0071e3] text-white hover:bg-[#0062c4]'
                : 'border border-amber-600 bg-white text-amber-950 hover:bg-amber-100 dark:bg-transparent dark:text-amber-100'}`}>
              {t(register ? 'ocrBanner.register' : 'ocrBanner.viewTerminals')}
            </button>
            {linkError && (
              <button type="button" data-field-link-hint onClick={retryLink}
                className="mt-2 h-10 w-full whitespace-nowrap rounded-lg border border-[#b25000] bg-white px-4 font-bold text-[#b25000] hover:bg-orange-50 dark:border-orange-300 dark:bg-orange-950 dark:text-orange-200">
                {t('ui.tab.fieldLinkHint')}
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => void dismiss()} data-testid="pc-field-banner-dismiss"
              className="mt-2 w-full whitespace-nowrap rounded-lg border border-dashed border-amber-700 px-4 py-2 font-semibold text-amber-950 disabled:opacity-60 dark:border-amber-400 dark:text-amber-100">
              {t('fieldBanner.dismiss')}
            </button>
          </AnchoredOverlay>
        )}
      </div>
    );
  }

  // 外場の同期（開単の受け渡し）が切れた —— 以前は格の右に別の胶囊を足して標籤を縮めていた（1920 幅で 360→328px 実測）。
  // 同じ外場の格の中で橙に替える。押せば再試行（字は以前の胶囊と同じ・全文は aria-label）
  if (linkError && state !== 'none' && state !== 'off') {
    const full = t('ui.tab.fieldLinkHint');
    return (
      <button type="button" data-field-link-hint onClick={retryLink} aria-label={full} title={full}
        className={`${SLOT} border-[#b25000] bg-white px-1.5 font-bold text-[#b25000] hover:bg-orange-50 dark:border-orange-300 dark:bg-orange-950 dark:text-orange-200`}>
        <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#b25000] text-sm font-black text-white">↻</span>
        <span className="order-status-cell__label truncate" data-short={t('fieldBanner.pillOk')}>{t('fieldBanner.pillLinkError')}</span>
      </button>
    );
  }

  if (state == null && justConnected && liveOpen && !testOpen) {
    const full = `${t('fieldBanner.connected', { name: justConnected })}${t('fieldBanner.connectedBody')}（${t('fieldBanner.connectedNote')}）`;
    return (
      <div className={`${SLOT} border-emerald-500 bg-emerald-50 px-1.5 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950 dark:text-emerald-100`}
        role="status" aria-label={full} title={full} data-testid="pc-field-banner-connected">
        <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-600 text-sm font-black text-white">✓</span>
        <b className="order-status-cell__label truncate" data-short={t('fieldBanner.pillOk')}>{t('fieldBanner.pillJust', { name: justConnected })}</b>
      </div>
    );
  }

  // 平常（つながっている）と、営業前・テスト中・今日は使わない・まだ読めていない間 —— 格だけは同じ幅で残す
  const connected = liveOpen === true && !testOpen && (fieldStatus?.connected.length ?? 0) > 0;
  const dismissed = liveOpen === true && !testOpen && !!fieldStatus?.dismissed;
  const names = fieldStatus?.connected.map((c) => c.name).join('・') ?? '';
  const label = t(connected ? 'fieldBanner.pillOk' : dismissed ? 'fieldBanner.pillDismissed' : 'fieldBanner.pillIdle');
  return (
    <div className={`${SLOT} border-line bg-surface-card px-1.5 text-content-secondary`}
      title={connected ? names : label} data-testid="pc-field-slot" data-state={connected ? 'ok' : dismissed ? 'dismissed' : 'idle'}>
      <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-sm font-black ${connected
        ? 'bg-emerald-600 text-white' : 'bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-300'}`}>{connected ? '✓' : '–'}</span>
      <span className="order-status-cell__label truncate font-semibold" data-short={t('fieldBanner.pillOk')}>{label}</span>
    </div>
  );
}

/** 格の外形 —— 幅は席の変数（窓の幅だけで決まる）・高さ 40px 固定（OCR の格と同じ字列）。状態で外寸を変えない（裁定 111） */
const SLOT = 'flex h-10 w-[var(--order-status-cell-w,220px)] shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-full border text-[13px]';
