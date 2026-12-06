import type { ReactNode } from 'react';
import type { FieldSharedWorkApi } from '../api/fieldSharedWork';
import type { FieldShiftApi } from '../api/fieldShifts';
import FieldShiftPanel from '../components/FieldShiftPanel';
import { useFieldSharedWorkViewer } from '../hooks/useFieldSharedWorkViewer';
import { useI18n } from '../i18n/useI18n';
import { Button } from '../components/ui';
import PageHeader from '../components/PageHeader';
import { fieldViewerDisplayFlags, type FieldReading } from '../utils/fieldSharedWorkSnapshot';
import { useProductNameIndex, type ProductLoader } from '../hooks/useProductNameIndex';
import { resolveProductLabel } from '../utils/fieldProductNames';
import SelectField from '../components/ui/SelectField';

function Data({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(6rem,1fr)_minmax(0,2fr)] gap-2 py-1">
      <dt className="text-content-secondary text-sm">{label}</dt>
      <dd className="min-w-0 break-all whitespace-pre-wrap tabular-nums">{children}</dd>
    </div>
  );
}
export default function FieldWorkViewerPage({ api, shiftApi, loadProducts }: { api?: FieldSharedWorkApi; shiftApi?: FieldShiftApi; loadProducts?: ProductLoader }) {
  const viewer = useFieldSharedWorkViewer(api);
  const products = useProductNameIndex(loadProducts);
  const { t, locale } = useI18n();
  const cut = viewer.snapshot;
  const display = fieldViewerDisplayFlags(viewer.status, !!viewer.selectedShift, viewer.paused, !!cut);
  const lines = cut ? Object.entries(cut.kernel.result.state.lines) : [];
  return (
    <main className="text-content min-w-0">
      <PageHeader
        title={t('fieldViewer.title')}
        subtitle={t('fieldViewer.help')}
        actions={
          <Button variant="secondary" onClick={viewer.refresh}>
            {t('fieldViewer.refresh')}
          </Button>
        }
      />
      <div className="p-4 md:px-6 space-y-4">
        {viewer.status === 'disabled' ? (
          <section
            role="status"
            data-field-disabled
            className="bg-surface-card border border-line rounded-lg p-4 space-y-2"
            aria-label={t('fieldViewer.disabled.title')}
          >
            <h2 className="font-semibold">{t('fieldViewer.disabled.title')}</h2>
            <p className="text-sm text-content-secondary">{t('fieldViewer.disabled.body')}</p>
            <Button variant="secondary" onClick={viewer.refreshShifts}>
              {t('fieldViewer.disabled.recheck')}
            </Button>
          </section>
        ) : (
          <FieldShiftPanel api={shiftApi} onChanged={viewer.refreshShifts} />
        )}
        {viewer.status !== 'disabled' && (
        <section
          className="bg-surface-card border border-line rounded-lg p-4 space-y-3"
          aria-label={t('fieldViewer.shift')}
        >
          <div className="flex flex-wrap gap-3 items-end">
            <label className="flex flex-col gap-1 text-sm min-w-0 flex-1" htmlFor="field-shift">
              {t('fieldViewer.shift')}
              <SelectField
                id="field-shift"
                className="bg-surface-card border border-line rounded-md p-2 max-md:min-h-touch min-w-0"
                value={viewer.selectedShift?.shiftId ?? ''}
                onChange={(e) => viewer.selectShift(e.target.value)}
              >
                <option value="" disabled>
                  {t('fieldViewer.chooseShift')}
                </option>
                {viewer.shifts.map((s) => (
                  <option key={s.shiftId} value={s.shiftId}>
                    {s.mode} · {s.shiftState} · {s.openedAt} · {s.shiftId}
                  </option>
                ))}
              </SelectField>
            </label>
            <Button variant="secondary" onClick={viewer.refreshShifts}>
              {t('fieldViewer.refreshShifts')}
            </Button>
            {!viewer.selectedShift && viewer.nextShiftCursor && (
              <Button variant="secondary" onClick={viewer.moreShifts}>
                {t('fieldViewer.more')}
              </Button>
            )}
          </div>
          <div role="status" className="text-sm flex flex-wrap gap-3">
            {viewer.selectedShift && (
              <span className="font-semibold">
                {viewer.selectedShift.mode} · {viewer.selectedShift.shiftState}
              </span>
            )}
            <span className={display.stale || viewer.status === 'contextUnknown' ? 'accent-amber' : ''}>
              {t(`fieldViewer.state.${display.status}`)}
            </span>
            {viewer.lastSuccessAt !== null && (
              <span className="text-content-secondary">
                {t('fieldViewer.lastSuccess')} · {new Date(viewer.lastSuccessAt).toLocaleString(locale)}
              </span>
            )}
          </div>
          {viewer.paused && <p className="text-sm accent-amber">{t('fieldViewer.paused')}</p>}
          {viewer.selectedShift && (
            <p className="text-xs text-content-secondary">{t('fieldViewer.shiftStateHint')}</p>
          )}
          {display.stale && <p className="text-sm accent-amber">{t('fieldViewer.staleHelp')}</p>}
          {viewer.status === 'contextRequired' && (
            <div className="space-y-2">
              <p className="text-sm text-content-secondary">{t('fieldViewer.contextHelp')}</p>
              <Button onClick={viewer.connect}>{t('fieldViewer.connect')}</Button>
            </div>
          )}
          {viewer.status === 'contextUnknown' && (
            <p className="text-sm accent-amber">{t('fieldViewer.contextUnknownHelp')}</p>
          )}
          {display.canShowEmptyShifts && viewer.shifts.length === 0 && <p>{t('fieldViewer.noShifts')}</p>}
        </section>
        )}
        {display.showWorkbench && (
          <div className="grid md:grid-cols-[minmax(14rem,19rem)_minmax(0,1fr)] gap-4">
            <aside
              className="bg-surface-card border border-line rounded-lg p-3 space-y-2 min-w-0"
              aria-label={t('fieldViewer.workList')}
            >
              <h2 className="font-semibold">{t('fieldViewer.workList')}</h2>
              {viewer.works.map((w) => (
                <Button
                  key={w.workId}
                  variant="ghost"
                  className={`w-full justify-start text-left whitespace-normal break-all border ${viewer.selectedWorkId === w.workId ? 'accent-blue-border accent-blue-bg' : 'border-line'}`}
                  aria-pressed={viewer.selectedWorkId === w.workId}
                  onClick={() => viewer.selectWork(w.workId)}
                >
                  <span>
                    <span className="block tabular-nums">
                      {w.callDate} · {w.callNumber} · {w.plate.number}
                    </span>
                    <span className="block text-xs text-content-secondary">
                      {w.lifecycle} · {w.workId}
                    </span>
                  </span>
                </Button>
              ))}
              {display.canShowEmptyWorks && viewer.works.length === 0 && (
                <p className="text-sm text-content-secondary">{t('fieldViewer.noWorks')}</p>
              )}
              {viewer.nextWorkToken && (
                <Button variant="secondary" onClick={viewer.moreWorks}>
                  {t('fieldViewer.more')}
                </Button>
              )}
            </aside>
            <div className="space-y-4 min-w-0">
              {!cut && (
                <p className="text-content-secondary">
                  {viewer.selectedWorkId
                    ? t(`fieldViewer.state.${viewer.status}`)
                    : t('fieldViewer.chooseWork')}
                </p>
              )}
              {cut && (
                <>
                  <section className="bg-surface-card border border-line rounded-lg p-4">
                    <h2 className="font-semibold tabular-nums">
                      {cut.kernel.result.summary.callDate} · {cut.kernel.result.summary.callNumber} ·{' '}
                      {cut.kernel.result.summary.plate.number}
                    </h2>
                    <dl className="text-sm">
                      <Data label="workId">{cut.workId}</Data>
                      <Data label={t('fieldViewer.cursor')}>
                        {cut.atCursor.epoch} / {cut.atCursor.seq}
                      </Data>
                      <Data label={t('fieldViewer.fieldPart')}>
                        {t(`fieldViewer.part.${cut.fieldState.fieldPart.status}`)} ·{' '}
                        {t('fieldViewer.version')} {cut.fieldState.fieldPart.version}
                      </Data>
                    </dl>
                  </section>
                  {lines.length === 0 && <p>{t('fieldViewer.emptyWork')}</p>}
                  {lines.map(([lineId, line]) => {
                    const state = cut.fieldState.sourceStates.find((s) => s.lineId === lineId)!;
                    const lease = cut.kernel.result.leases.find((s) => s.lineId === lineId)!;
                    return (
                      <section
                        key={lineId}
                        className="bg-surface-card border border-line rounded-lg p-4 space-y-3"
                      >
                        <h3 className="font-semibold break-all">
                          {t('fieldViewer.line')} · {lineId} · {t('fieldViewer.version')} {line.version}
                        </h3>
                        <div className="text-sm flex flex-wrap gap-3">
                          <span className={state.rawDirty ? 'accent-amber' : ''}>
                            {t(state.rawDirty ? 'fieldViewer.dirty' : 'fieldViewer.notDirty')}
                          </span>
                          <span>{t(`fieldViewer.gate.${state.coreGate}`)}</span>
                          <span>
                            {t('fieldViewer.lease')} ·{' '}
                            {t(lease.held ? 'fieldViewer.leaseHeld' : 'fieldViewer.leaseFree')}
                          </span>
                        </div>
                        <dl className="text-xs">
                          <Data label="latestSourceVersion">{state.latestSourceVersion ?? '—'}</Data>
                          <Data label="leaseAsOfMs">{cut.kernel.result.leaseAsOfMs}</Data>
                          {lease.held && (
                            <>
                              <Data label="holderRef">{lease.holderRef}</Data>
                              <Data label="expiresAtMs">{lease.expiresAtMs}</Data>
                            </>
                          )}
                        </dl>
                        {state.pendingContext && (
                          <details>
                            <summary className="cursor-pointer max-md:min-h-touch">
                              {t('fieldViewer.pending')}
                            </summary>
                            <dl className="text-xs">
                              {Object.entries(state.pendingContext).map(([key, value]) => (
                                <Data key={key} label={key}>
                                  {value}
                                </Data>
                              ))}
                            </dl>
                          </details>
                        )}
                        {Object.entries(line.readings).map(([readingId, reading]) => {
                          const source = cut.readingSources.find((s) => s.readingId === readingId)!;
                          return (
                            <article key={readingId} className="border-t border-line pt-3 space-y-2">
                              <h4 className="text-sm font-semibold break-all">
                                {t('fieldViewer.reading')} · {readingId}
                              </h4>
                              <div className="grid lg:grid-cols-2 gap-3">
                                <section
                                  aria-label={t('fieldViewer.raw')}
                                  className="bg-surface-alt rounded-md p-3 min-w-0"
                                >
                                  <h5 className="font-semibold text-sm">{t('fieldViewer.raw')}</h5>
                                  <dl>
                                    {Object.entries(reading.inputs).map(([key, value]) => (
                                      <Data
                                        key={key}
                                        label={t(`fieldViewer.input.${key as keyof FieldReading['inputs']}`)}
                                      >
                                        {value === '' ? (
                                          <span className="text-content-tertiary">
                                            {t('fieldViewer.emptyString')}
                                          </span>
                                        ) : (
                                          value
                                        )}
                                      </Data>
                                    ))}
                                  </dl>
                                </section>
                                <section
                                  aria-label={t('fieldViewer.recorded')}
                                  className="border border-line rounded-md p-3 min-w-0"
                                >
                                  <h5 className="font-semibold text-sm">{t('fieldViewer.recorded')}</h5>
                                  <p className="text-sm mt-1">
                                    {t(`fieldViewer.source.${source.sourceStatus}`)}
                                  </p>
                                  <dl>
                                    {reading.recorded && (
                                      <>
                                        <Data label={t('fieldViewer.recordedNet')}>
                                          {reading.recorded.value}
                                        </Data>
                                        <Data label="unitCode / source">
                                          {reading.recorded.unitCode} / {reading.recorded.source}
                                        </Data>
                                      </>
                                    )}
                                    {source.recordedSource && (
                                      <>
                                        <Data label={t('fieldViewer.product')}>
                                          {(() => {
                                            const label = resolveProductLabel(
                                              source.recordedSource.productId,
                                              products.index,
                                              products.status,
                                            );
                                            return label.kind === 'name' ? (
                                              <span data-product-name>
                                                {label.name}
                                                <span className="block text-xs text-content-secondary">
                                                  {t('fieldViewer.productId')} {label.id}
                                                </span>
                                              </span>
                                            ) : (
                                              <span data-product-id-only={label.reason}>
                                                {label.id}
                                                <span className="block text-xs text-content-secondary">
                                                  {t(`fieldViewer.product.${label.reason}`)}
                                                </span>
                                              </span>
                                            );
                                          })()}
                                        </Data>
                                        <Data label={t('fieldViewer.gross')}>
                                          {source.recordedSource.grossDecimal}
                                        </Data>
                                        <Data label={t('fieldViewer.deduction')}>
                                          {source.recordedSource.deductionDecimal}
                                        </Data>
                                        <Data label="sourceVersion / sourceEpoch">
                                          {source.recordedSource.sourceVersion} /{' '}
                                          {source.recordedSource.sourceEpoch}
                                        </Data>
                                        <Data label="sourceLineId / sourceLineVersion">
                                          {source.recordedSource.sourceLineId} /{' '}
                                          {source.recordedSource.sourceLineVersion}
                                        </Data>
                                        <Data label={t('fieldViewer.masterRevision')}>
                                          {source.recordedSource.masterRevision}
                                        </Data>
                                      </>
                                    )}
                                  </dl>
                                </section>
                              </div>
                            </article>
                          );
                        })}
                      </section>
                    );
                  })}
                  {cut.fieldState.sourceStates
                    .filter((s) => cut.kernel.result.state.deletedLineIds.includes(s.lineId))
                    .map((s) => (
                      <section key={s.lineId} className="text-sm bg-surface-alt rounded-lg p-3">
                        <h3>
                          {t('fieldViewer.deletedMetadata')} · {s.lineId}
                        </h3>
                        <p>
                          {t(`fieldViewer.gate.${s.coreGate}`)} ·{' '}
                          {t(s.rawDirty ? 'fieldViewer.dirty' : 'fieldViewer.notDirty')}
                        </p>
                      </section>
                    ))}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
