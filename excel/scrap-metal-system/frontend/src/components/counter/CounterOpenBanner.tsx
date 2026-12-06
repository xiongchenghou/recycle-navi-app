import { useRef, useState } from 'react';
import AnchoredOverlay from '../common/AnchoredOverlay';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { openCounterShift } from '../../api/counter';
import type { OcrSharedCode, OcrTerminalStatus } from '../../api/counterTerminals';
import { refreshCounterDispatch, useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { COUNTER_TODAY_PATH } from '../../utils/counterStrip';
import { formatJoinCode } from '../../utils/counterShift';
import { isYesterday, ocrSlotState, ORDER_STATUS_POP, terminalWhen } from '../../utils/counterTerminals';

/**
 * 開単頁の交易条（緑の行）の ☰ の一覧のいちばん上の OCR の格（2026-11-07 大王問答卡で ☰ の左から ☰ の中へ・閉じた ☰ は角の点で知らせる。以前は頁のいちばん上の帯 → /evolve OCR 受付 v1 B1 で中身の幅の胶囊 →
 * 大王 2026-11-03 問答卡 A で標籤行の固定の格 → 2026-11-05 問答卡で標籤行から交易条へ）。外場の格（{@code FieldTerminalBanner}・2.2）のすぐ左。
 * 幅は窓の幅だけで決まる 3 段（220 / 146 / 74px・entry-compact.css）。高さは 40px 固定。
 *
 * <ul>
 *   <li>青「OCR 未開始 ［営業開始］」（🔴 大王 2026-10-19 草稿 v2 ③）。押すのは 1 回だけ・確認は出さない</li>
 *   <li>🔴 黄「OCR 端末なし／未接続」＋今日のコード（大王 2026-10-20 問答卡・D 窓 草稿 v2 ②③）。
 *       <b>手で閉じられない</b> —— 端末がつながると自分で替わる。説明・大きいコード・端末の釦は字を押すと浮き層で開く</li>
 *   <li>緑「○○ 接続」を 5 秒（⑤）。その後は平常「✓ OCR」。また切れたら黄色に戻る</li>
 *   <li>判らない間は灰「OCR —」・テストの回を開いている間は灰「OCR テスト中」（黄にしない）。メニュー「今日の受付」の入口はそのまま</li>
 * </ul>
 * 判断は {@code ocrSlotState}（utils）が持つ。ここは描くだけ。
 */
export default function CounterOpenBanner() {
  const { t } = useI18n();
  const liveOpen = useCounterDeviceStore((s) => s.liveOpen);
  const testOpen = useCounterDeviceStore((s) => s.testOpen);
  const terminalStatus = useCounterDeviceStore((s) => s.terminalStatus);
  const justConnected = useCounterDeviceStore((s) => s.justConnected);
  const isAdmin = useAuthStore((s) => s.role === 'ADMIN');
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const pillRef = useRef<HTMLDivElement>(null);
  const state = ocrSlotState({ liveOpen, testOpen, terminalStatus, justConnected });

  // 🔴 格の外寸は<b>どの状態でも同じ</b>（幅は窓の幅だけで決まる・高さ 40px・裁定 111）。状態は格の中で色と字だけ替わる。
  if (state === 'none' || state === 'off') {
    const register = state === 'none' && isAdmin;
    const title = t(state === 'none' ? 'ocrBanner.noneTitle' : 'ocrBanner.offTitle');
    return (
      <div className={`${SLOT} border-[#b25000] bg-amber-50 text-amber-950 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100`}
        ref={pillRef} role="status" aria-label={title}
        data-testid="pc-ocr-banner" data-state={state}>
        <button type="button" className="flex h-full min-w-0 flex-1 items-center gap-1 rounded-full pl-1.5 pr-1 font-bold hover:bg-amber-100 dark:hover:bg-amber-900"
          aria-expanded={detailOpen} onClick={() => setDetailOpen((v) => !v)} data-testid="pc-ocr-banner-detail-toggle" title={title}>
          <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-amber-500 text-sm font-black text-white">！</span>
          <span className="order-status-cell__label truncate" data-short={t('ocrBanner.pillOk')}>{t(state === 'none' ? 'ocrBanner.pillNone' : 'ocrBanner.pillOff')}</span>
          {terminalStatus?.code && (
            <span className="order-status-cell__code ml-auto shrink-0 rounded-md border border-amber-400 bg-white px-1 text-[15px] font-extrabold tabular-nums text-content-primary dark:bg-gray-900"
              title={t('ocrBanner.codeNote')} aria-label={t('ocrBanner.codeLabel')}
              data-testid="pc-ocr-code" data-kind={terminalStatus.code.kind}>
              {formatJoinCode(terminalStatus.code.code)}
            </span>
          )}
          <span aria-hidden="true" className="order-status-cell__chevron shrink-0 text-xs">▾</span>
        </button>
        {detailOpen && (
          <AnchoredOverlay getAnchor={() => pillRef.current} width={440} maxHeight={380} align="end"
            onDismiss={() => setDetailOpen(false)} label={title}
            className={`${ORDER_STATUS_POP} rounded-xl border border-amber-400 bg-surface-card p-4 text-sm text-content shadow-xl`}>
            <p className="font-bold">{title}{state === 'none' && t('ocrBanner.noneCount')}</p>
            <p className="mt-1 leading-relaxed text-content-secondary" data-testid="pc-ocr-banner-body">
              {state === 'none' ? t('ocrBanner.noneBody') : <OfflineLine status={terminalStatus} />}
            </p>
            {terminalStatus?.code && <div className="mt-3"><SharedCodeBox code={terminalStatus.code} large testId="pc-ocr-code-detail" /></div>}
            {/* 端末の釦は格から浮き層へ（格に字・コード・釦の 3 つは入らない） */}
            <button type="button" onClick={() => navigate(COUNTER_TODAY_PATH)} data-testid="pc-ocr-banner-terminals"
              className={`mt-3 h-10 w-full whitespace-nowrap rounded-lg px-4 font-bold ${register
                ? 'bg-[#0071e3] text-white hover:bg-[#0062c4]'
                : 'border border-amber-600 bg-white text-amber-950 hover:bg-amber-100 dark:bg-transparent dark:text-amber-100'}`}>
              {t(register ? 'ocrBanner.register' : 'ocrBanner.viewTerminals')}
            </button>
          </AnchoredOverlay>
        )}
      </div>
    );
  }

  if (state === 'just') {
    const full = `${t('ocrBanner.connected', { name: justConnected ?? '' })}${t('ocrBanner.connectedBody')}`;
    return (
      <div className={`${SLOT} border-emerald-500 bg-emerald-50 px-1.5 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950 dark:text-emerald-100`}
        role="status" aria-label={full} title={full} data-testid="pc-ocr-banner-connected">
        <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-600 text-sm font-black text-white">✓</span>
        <b className="order-status-cell__label truncate" data-short={t('ocrBanner.pillOk')}>{t('ocrBanner.pillJust', { name: justConnected ?? '' })}</b>
      </div>
    );
  }

  if (state === 'pre') {
    const start = async () => {
      setBusy(true);
      try {
        await openCounterShift('LIVE');
        useCounterDeviceStore.setState({ liveOpen: true });
        void refreshCounterDispatch();
      } catch (e) {
        toast.error(getApiErrorMessage(e, t('counterToday.actionFailed')));
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className={`${SLOT} order-status-cell--pre border-[#0071e3] bg-blue-50 pl-2.5 pr-1 text-blue-950 dark:border-blue-400 dark:bg-blue-950 dark:text-blue-100`}
        role="region" aria-label={t('counterOpenBanner.title')} title={t('counterOpenBanner.body')} data-testid="pc-open-banner">
        <span className="order-status-cell__pre min-w-0 flex-1 truncate font-bold" data-short={t('ocrBanner.pillOk')}>{t('ocrBanner.pillPre')}</span>
        <button type="button" disabled={busy} onClick={() => void start()}
          className="order-status-cell__start h-8 shrink-0 whitespace-nowrap rounded-full bg-[#0071e3] px-3 text-[13px] font-bold text-white hover:bg-[#0062c4] disabled:opacity-60"
          data-testid="pc-open-banner-start">
          {t('counterToday.startLive')}
        </button>
      </div>
    );
  }

  // 平常（つながっている）・テスト中・判らない間 —— 格だけは同じ幅で残す（外場の格と同じ灰の地）
  const names = terminalStatus?.connected.map((c) => c.name).join('・') ?? '';
  const label = t(state === 'ok' ? 'ocrBanner.pillOk' : state === 'test' ? 'ocrBanner.pillTest' : 'ocrBanner.pillIdle');
  return (
    <div className={`${SLOT} border-line bg-surface-card px-1.5 text-content-secondary`}
      title={state === 'ok' ? names : label} data-testid="pc-ocr-slot" data-state={state}>
      <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-sm font-black ${state === 'ok'
        ? 'bg-emerald-600 text-white' : 'bg-gray-200 text-gray-500 dark:bg-gray-700 dark:text-gray-300'}`}>{state === 'ok' ? '✓' : '–'}</span>
      <span className="order-status-cell__label truncate font-semibold" data-short={t('ocrBanner.pillOk')}>{label}</span>
    </div>
  );
}

/** 格の外形 —— 幅は席の変数（窓の幅だけで決まる）・高さ 40px 固定（外場の格 {@code FieldTerminalBanner} と同じ字列）。状態で外寸を変えない（裁定 111） */
const SLOT = 'flex h-10 w-[var(--order-status-cell-w,220px)] shrink-0 items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-full border text-[13px]';

/** 「今日のコード 482 915 / 10 分ごとに新しくなります」。帯と案内の枠で同じ物 */
export function SharedCodeBox({ code, large = false, labelKey = 'ocrBanner.codeLabel', testId = 'pc-ocr-code' }:
  { code: OcrSharedCode; large?: boolean; labelKey?: 'ocrBanner.codeLabel' | 'fieldBanner.codeLabel'; testId?: string }) {
  const { t } = useI18n();
  return (
    <span className={`flex items-center gap-3 whitespace-nowrap rounded-lg border border-amber-400 bg-white px-3 py-1 text-amber-950 dark:bg-gray-900 dark:text-amber-100 ${large ? 'justify-center py-2' : ''}`}
      data-testid={testId} data-kind={code.kind}>
      <span className="text-xs font-bold leading-tight">
        {t(labelKey)}
        <small className="block font-semibold opacity-80">{t('ocrBanner.codeNote')}</small>
      </span>
      <span className={`font-extrabold tabular-nums tracking-widest text-content-primary ${large ? 'text-5xl' : 'text-3xl'}`}>
        {formatJoinCode(code.code)}
      </span>
    </span>
  );
}

/**
 * 「OCR iPad（受付）・最後の接続 10/19 18:02 — 電源と Wi-Fi を確かめ、OCR の画面を開き直してください。」。
 * 外場の帯は案内の文と「昨日 17:40」（草稿 v1 ②）だけ違う。
 */
export function OfflineLine({ status, hintKey = 'ocrBanner.offHint', yesterday = false }:
  { status: OcrTerminalStatus | null; hintKey?: 'ocrBanner.offHint' | 'fieldBanner.offHint'; yesterday?: boolean }) {
  const { t } = useI18n();
  const first = status?.offline[0];
  if (!first) return <>{t(hintKey)}</>;
  const more = (status?.offline.length ?? 1) - 1;
  const who = more > 0 ? t('ocrBanner.offWhoMore', { name: first.name, n: more }) : first.name;
  const now = new Date();
  const w = terminalWhen(first.lastSeenAt, now);
  const time = !w ? null : w.today ? t('counterTerminals.todayAt', { time: w.clock })
    : yesterday && isYesterday(first.lastSeenAt, now) ? t('fieldBanner.yesterdayAt', { time: w.clock }) : `${w.date} ${w.clock}`;
  const seen = time == null ? t('ocrBanner.offNever') : t('ocrBanner.offLastSeen', { time });
  return <>{t('ocrBanner.offBody', { who, seen, hint: t(hintKey) })}</>;
}
