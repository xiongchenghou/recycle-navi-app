import { Button } from './ui';
import { useI18n } from '../i18n/useI18n';
import { useFieldShiftControl } from '../hooks/useFieldShiftControl';
import type { FieldShiftApi } from '../api/fieldShifts';
import type { FieldMode } from '../utils/fieldSharedWorkSnapshot';
import ReservedSlot from './ui/ReservedSlot';

const MODES: FieldMode[] = ['LIVE', 'TEST'];

/**
 * 外場端末へ渡す 6 桁の連接コードを、内場 PC から出す（シフトを開く・コードを見直す・閉じる）。
 * 権限は後端と同じ ADMIN | OPERATOR（ルートの RequireRole が先に弾く）。
 * 閉じるのは取り返しがつかない（外場端末の接続が切れる）ので 2 段階。
 */
export default function FieldShiftPanel({ api, onChanged }: { api?: FieldShiftApi; onChanged?: () => void }) {
  const { t, locale } = useI18n();
  const ctl = useFieldShiftControl(api, onChanged);
  const busy = ctl.busy !== null;
  const modeKey = (m: FieldMode) => (m === 'LIVE' ? 'fieldShift.mode.live' : 'fieldShift.mode.test');
  const modeHint = (m: FieldMode) => (m === 'LIVE' ? 'fieldShift.mode.liveHint' : 'fieldShift.mode.testHint');
  const featureOff = ctl.error === 'disabled';
  const errorKey = ctl.error && ctl.error !== 'disabled' ? (`fieldShift.error.${ctl.error}` as const) : null;

  return (
    <section
      className="bg-surface-card border border-line rounded-lg p-4 space-y-3"
      aria-label={t('fieldShift.title')}
      data-field-shift-panel
    >
      <div>
        <h2 className="font-semibold">{t('fieldShift.title')}</h2>
        {!featureOff && <p className="text-sm text-content-secondary">{t('fieldShift.help')}</p>}
      </div>
      {featureOff && (
        <div data-no-jump="initial" role="status" data-field-disabled className="space-y-2">
          <p className="font-semibold">{t('fieldViewer.disabled.title')}</p>
          <p className="text-sm text-content-secondary">{t('fieldViewer.disabled.body')}</p>
          <Button variant="secondary" onClick={() => ctl.refresh()} disabled={busy}>
            {t('fieldViewer.disabled.recheck')}
          </Button>
        </div>
      )}
      <ReservedSlot heightClass="h-6">{errorKey && (
        <p data-no-jump="reserved" role="alert" className="text-sm accent-red">
          {t(errorKey)}
        </p>
      )}</ReservedSlot>
      {ctl.shifts === null && !errorKey && !featureOff && <p className="text-sm text-content-secondary">{t('fieldShift.loading')}</p>}
      {errorKey && (ctl.shifts === null || ctl.error === 'refreshFailed') && (
        <Button variant="secondary" onClick={() => ctl.refresh()} disabled={busy}>
          {t('fieldShift.retry')}
        </Button>
      )}
      {ctl.shifts !== null && !featureOff && (
        <ul className="space-y-2">
          {MODES.map((mode) => {
            const current = ctl.shifts!.find((s) => s.mode === mode && s.shiftState === 'OPEN');
            const closing = !!current && ctl.confirmingClose === current.shiftId;
            return (
              <li
                key={mode}
                data-field-shift-mode={mode}
                className="border border-line rounded-md p-3 flex flex-wrap items-center gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{t(modeKey(mode))}</div>
                  <div className="text-xs text-content-secondary">{t(modeHint(mode))}</div>
                  <div className="text-sm" role="status">
                    {current
                      ? `${t('fieldShift.state.open')} · ${new Date(current.openedAt).toLocaleString(locale)}`
                      : t('fieldShift.state.none')}
                  </div>
                </div>
                {!current && (
                  <Button onClick={() => ctl.open(mode)} disabled={busy}>
                    {t('fieldShift.open')}
                  </Button>
                )}
                {current && !closing && (
                  <>
                    <Button variant="secondary" onClick={() => ctl.open(mode)} disabled={busy}>
                      {t('fieldShift.showCode')}
                    </Button>
                    <Button variant="secondary" onClick={() => ctl.askClose(current.shiftId)} disabled={busy}>
                      {t('fieldShift.close')}
                    </Button>
                  </>
                )}
                {current && closing && (
                  <div className="w-full flex flex-wrap items-center gap-3" role="group" aria-label={t('fieldShift.closeConfirm')}>
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="text-sm accent-amber">{t('fieldShift.closeConfirmHelp')}</p>
                      {/* 鍵を持つ外場の端末は営業の回が開けば自動で戻る（Q #982）。閉じても止まらないことをここで言う */}
                      {mode === 'LIVE' && (
                        <p className="text-sm text-content-secondary" data-field-shift-close-registered>{t('fieldShift.closeRegisteredReturns')}</p>
                      )}
                    </div>
                    <Button variant="danger" onClick={() => ctl.close(current.shiftId)} disabled={busy}>
                      {t('fieldShift.closeConfirm')}
                    </Button>
                    <Button variant="secondary" onClick={() => ctl.askClose(null)} disabled={busy}>
                      {t('fieldShift.closeCancel')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {ctl.code && !featureOff && (
        <div data-no-jump="toggle" className="border-2 border-blue-600 rounded-lg p-4 text-center space-y-1" role="status" data-field-shift-code>
          <div className="text-sm text-content-secondary">
            {t('fieldShift.codeLabel')} · {t(modeKey(ctl.code.mode))}
          </div>
          {ctl.code.code !== null ? (
            <>
              <div
                className="text-5xl max-md:text-4xl font-bold tracking-[0.3em] tabular-nums"
                aria-label={ctl.code.code.split('').join(' ')}
              >
                {ctl.code.code}
              </div>
              <p className="text-sm text-content-secondary">{t('fieldShift.codeHelp')}</p>
            </>
          ) : (
            <p className="text-sm font-semibold" data-field-shift-code-registered>{t('fieldShift.codeRegisteredOnly')}</p>
          )}
          <Button variant="ghost" size="sm" onClick={ctl.hideCode}>
            {t('fieldShift.hideCode')}
          </Button>
        </div>
      )}
      {!featureOff && <p className="text-xs text-content-secondary">{t('fieldShift.autoClose')}</p>}
    </section>
  );
}
