import { useCallback, useEffect, useRef, useState } from 'react';
import { honninSearchApi } from '../../api/honninSearch';
import { honninKakuninApi } from '../../api/honninKakunin';
import { bulkErrorMessage } from '../../api/honninBulk';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import { downloadBlob } from '../../utils/downloadBlob';
import { createEpochGuard } from '../../utils/epochGuard';
import { printPdfBlob } from '../../utils/printPdf';
import { mimeOf, newBatchId, parseCount, parseSkipped, type BulkFormat } from '../../utils/honninBulk';
import {
  actionBlock, buildCriteria, detailCount, DOC_KINDS, EMPTY_DETAIL, fileParts, headerCheck, keepVisible, queryKinds,
  refreshEpochAfterFile, rowTime, searchExcludedParts, selectableIds, selectFileName, selectionHint, toggleOne, warekiShort,
  type CriteriaProblem, type DetailFilters, type QueryKind, type SearchCriteria, type SearchPerson, type SearchResult,
  type SearchRow,
} from '../../utils/honninSearch';
import { DateField } from '../ui';
import SelectField from '../ui/SelectField';

/**
 * 法定台帳 → 本人確認書 →「探して選ぶ」（大王 2026-11-21 問答卡・D 稿 MgrHVjdQsfAcT9xKsnFztZ）。<b>ADMIN のみ</b>
 * （この頁そのものが管理者だけ・後端の口も `@RequireRole("ADMIN")`）。
 *
 * <p>検索箱 1 つで 伝票番号／番号の範囲／電話／生年月日／証明書の番号／氏名 を見分けて探し、
 * 見つかった人を「○○ N 件」の札で並べ、行ごとに選んで 1 つの PDF か ZIP にする。60 件を超えると自動で分ける。
 * 判断は全部 `utils/honninSearch.ts`。ここは並べるだけ。</p>
 *
 * <p>🔴 裁定 111: 理由・件数・人の札・一覧・進み具合は<b>最初から高さを取ってある枠</b>の中で差し替える。
 * 開閉で高さが変わるのは利用者が押す「＋ 詳しい条件」だけ。</p>
 *
 * @param entry 取引履歴・顧客管理の入口から来たとき（`?honninSlip=` / `?honninCustomer=`）。
 *              開いたら一度だけその人で探し、出せる物を全部選んでおく
 */
export default function HonninSearchSection({ entry }: { entry?: { slipNo: number } | { customerId: number } | null }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [kindPick, setKindPick] = useState<QueryKind | null>(null);
  const [detail, setDetail] = useState<DetailFilters>(EMPTY_DETAIL);
  const [detailOpen, setDetailOpen] = useState(false);
  /** undefined = まだ探していない */
  const [result, setResult] = useState<SearchResult | 'loading' | undefined>(undefined);
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  /** 人の札を押して「この人だけ」を見ているとき、その人と戻り先の条件 */
  const [person, setPerson] = useState<{ p: SearchPerson; back: SearchCriteria } | null>(null);
  const [lastCriteria, setLastCriteria] = useState<SearchCriteria | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [format, setFormat] = useState<BulkFormat>('PDF');
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<{ tone: 'ok' | 'ng' | 'run'; text: string } | null>(null);
  const [guard] = useState(() => createEpochGuard());
  const aliveRef = useRef(true);
  const entryDone = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const kinds = queryKinds(query);
  const kind: QueryKind | null = kindPick && kinds.includes(kindPick) ? kindPick : (kinds[0] ?? null);
  const live = result && result !== 'loading' ? result : null;
  const rows = live?.rows ?? [];

  const problemText = (p: CriteriaProblem) => t(`honninSearch.problem.${p}`);

  const run = useCallback((criteria: SearchCriteria, opts: { selectAll?: boolean; person?: { p: SearchPerson; back: SearchCriteria } | null } = {}) => {
    const mine = guard.next();
    setResult('loading');
    setNotice(null);
    setStatus(null);
    setLastCriteria(criteria);
    setPerson(opts.person ?? null);
    honninSearchApi.search(criteria)
      .then(res => {
        if (!guard.isCurrent(mine)) return;
        const r = res.data;
        setResult(r);
        setSelected(prev => (opts.selectAll ? new Set(selectableIds(r.rows)) : keepVisible(prev, r.rows)));
      })
      .catch(err => {
        if (!guard.isCurrent(mine)) return;
        setResult(undefined);
        setNotice({ tone: 'error', text: getApiErrorMessage(err, t('honninSearch.failed')) });
      });
  }, [guard, t]);

  const submit = () => {
    const built = buildCriteria(query, kind, detail);
    if ('problem' in built) { setNotice({ tone: 'error', text: problemText(built.problem) }); return; }
    run(built.criteria);
  };

  const openPerson = (p: SearchPerson) => {
    if (!lastCriteria) return;
    // 人の札を押したら、その人の出せる物を全部選んでおく（D 稿: 人ごと → 全部勾）
    run({ slipIds: p.slipIds }, { selectAll: true, person: { p, back: person?.back ?? lastCriteria } });
  };
  const closePerson = () => { if (person) run(person.back); };

  // 入口（取引履歴・顧客管理）から来たら、一度だけその人で探して出せる物を全部選んでおく
  useEffect(() => {
    if (!entry || entryDone.current) return;
    entryDone.current = true;
    if ('slipNo' in entry) {
      setQuery(String(entry.slipNo));
      const first = { noFrom: entry.slipNo, noTo: entry.slipNo };
      const mine = guard.next();
      setResult('loading');
      honninSearchApi.search(first)
        .then(res => {
          if (!guard.isCurrent(mine)) return;
          const only = res.data.people.length === 1 ? res.data.people[0] : null;
          if (only) run({ slipIds: only.slipIds }, { selectAll: true, person: { p: only, back: first } });
          else { setResult(res.data); setLastCriteria(first); setSelected(new Set(selectableIds(res.data.rows))); }
        })
        .catch(err => {
          if (!guard.isCurrent(mine)) return;
          setResult(undefined);
          setNotice({ tone: 'error', text: getApiErrorMessage(err, t('honninSearch.failed')) });
        });
    } else {
      run({ customerId: entry.customerId }, { selectAll: true });
    }
  }, [entry, guard, run, t]);

  const head = headerCheck(rows, selected);
  const selectAll = () => setSelected(head === 'all' ? new Set() : new Set(selectableIds(rows)));
  const nSelected = selected.size;
  const dlBlock = actionBlock({ selected: nSelected, running, print: false });
  const hint = selectionHint({ selected: nSelected, parts: fileParts(rows, selected).length, running });
  const printBlock = actionBlock({ selected: nSelected, running, print: true });

  const download = async () => {
    if (dlBlock) return;
    const parts = fileParts(rows, selected);
    const byId = new Map(rows.map(r => [r.slipId, r.slipNo]));
    const batchId = newBatchId();
    const startedAt = guard.current();
    const criteriaAtStart = lastCriteria;
    setRunning(true);
    const skipped: number[] = [];
    let made = 0;
    let failed: string | null = null;
    try {
      for (let i = 0; i < parts.length; i++) {
        setStatus({ tone: 'run', text: t('honninSearch.status.making', { part: String(i + 1), parts: String(parts.length) }) });
        try {
          const res = await honninSearchApi.file({ slipIds: parts[i], format, batchId, part: i + 1, parts: parts.length });
          const count = parseCount(res.headers?.['x-honnin-count'], parts[i].length);
          downloadBlob(res.data, mimeOf(format),
            selectFileName(parts[i].map(id => byId.get(id) ?? 0), i + 1, parts.length, format),
            res.headers?.['content-disposition'] as string | undefined);
          made += count;
          skipped.push(...parseSkipped(res.headers?.['x-honnin-skipped']));
        } catch (err) {
          failed = await bulkErrorMessage(err, t('honninSearch.status.failedFallback'));
          break;
        }
      }
    } finally {
      if (aliveRef.current) {
        setRunning(false);
        if (failed) setStatus({ tone: 'ng', text: t('honninSearch.status.failed', { made: String(made), reason: failed }) });
        else if (skipped.length > 0) setStatus({ tone: 'ng', text: t('honninSearch.status.skipped', { made: String(made), nos: skipped.join('・') }) });
        else setStatus({ tone: 'ok', text: t('honninSearch.status.done', { made: String(made), files: String(parts.length) }) });
        // 「落とした記録」の列を新しくする（勾は残す）。落としている間に探し直していたら触らない
        const mine = criteriaAtStart ? refreshEpochAfterFile(guard, startedAt) : null;
        if (criteriaAtStart && mine != null) {
          honninSearchApi.search(criteriaAtStart).then(res => { if (guard.isCurrent(mine)) setResult(res.data); }).catch(() => {});
        }
      }
    }
  };

  const print = async () => {
    if (printBlock) return;
    const [ids] = fileParts(rows, selected);
    setRunning(true);
    setStatus({ tone: 'run', text: t('honninSearch.status.printing') });
    try {
      const res = await honninSearchApi.file({ slipIds: ids, format: 'PDF', batchId: newBatchId(), part: 1, parts: 1 });
      const nos = ids.map(id => rows.find(r => r.slipId === id)?.slipNo ?? 0);
      await printPdfBlob(res.data, selectFileName(nos, 1, 1, 'PDF').replace(/\.pdf$/, ''));
      if (aliveRef.current) setStatus({ tone: 'ok', text: t('honninSearch.status.printed', { made: String(parseCount(res.headers?.['x-honnin-count'], ids.length)) }) });
    } catch (err) {
      const reason = await bulkErrorMessage(err, t('honninSearch.status.failedFallback'));
      if (aliveRef.current) setStatus({ tone: 'ng', text: t('honninSearch.status.failed', { made: '0', reason }) });
    } finally {
      if (aliveRef.current) setRunning(false);
    }
  };

  const view = async (r: SearchRow) => {
    if (r.slipId == null) return;   // 伝票を消した行（見るの釦も出ない）
    const slipId = r.slipId;
    // 先に窓を開けておく（応答を待ってから開くとポップアップとして止められる）
    const w = window.open('', '_blank');
    try {
      const res = await honninKakuninApi.pdf(slipId);
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      if (w) w.location.href = url;
      else downloadBlob(res.data, 'application/pdf', `本人確認書_${r.slipNo}.pdf`);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      w?.close();
      const reason = await bulkErrorMessage(err, t('honninSearch.status.failedFallback'));
      if (aliveRef.current) setStatus({ tone: 'ng', text: reason });
    }
  };

  const num = (n: number) => n.toLocaleString('en-US');
  const excluded = live ? searchExcludedParts(live.excluded) : [];
  const excludedText = excluded.map(x => `${t(`honninSearch.excluded.${x.kind}`)} ${num(x.count)}`).join('・');
  const setD = <K extends keyof DetailFilters>(k: K, v: DetailFilters[K]) => setDetail(d => ({ ...d, [k]: v }));
  const nDetail = detailCount(detail);

  const inputClass = 'h-11 max-md:h-touch w-full rounded-lg border border-line bg-surface-card px-3 text-sm text-content';
  const labelClass = 'flex flex-col gap-1 text-xs text-content-secondary';
  const btn = 'system-action min-h-11 max-md:min-h-touch rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-hover disabled:opacity-40';
  const formatClass = (on: boolean) => `system-action min-h-11 max-md:min-h-touch rounded-lg border px-3 text-sm font-semibold disabled:opacity-40 ${
    on ? 'border-blue-600 bg-blue-600/10 text-content ring-1 ring-inset ring-blue-600' : 'border-line bg-surface-card text-content hover:bg-surface-hover'}`;

  return (
    <div data-testid="honnin-search">
      {/* ── 検索箱 ── */}
      <form className="flex flex-wrap items-stretch gap-2" onSubmit={e => { e.preventDefault(); submit(); }}>
        <input type="search" value={query} data-testid="honnin-search-query" aria-label={t('honninSearch.query.aria')}
          placeholder={t('honninSearch.query.placeholder')}
          onChange={e => { setQuery(e.target.value); setKindPick(null); }}
          className="h-12 min-w-0 flex-1 basis-[280px] rounded-lg border border-line bg-surface-card px-3 text-base text-content" />
        <button type="submit" data-testid="honnin-search-run" disabled={result === 'loading'}
          className="system-action min-h-12 w-28 rounded-lg bg-blue-600 px-4 text-base font-bold text-white hover:bg-blue-700 disabled:opacity-40">
          {t('honninSearch.run')}
        </button>
        <button type="button" aria-expanded={detailOpen} onClick={() => setDetailOpen(o => !o)}
          className={`${btn} min-h-12`}>
          {detailOpen ? t('honninSearch.detail.close') : t('honninSearch.detail.open')}
          {nDetail > 0 && ` (${nDetail})`}
        </button>
      </form>

      {/* ── 読み方の小札（高さを取ってある 1 行）── */}
      <div className="mt-2 flex h-9 items-center gap-2 overflow-x-auto text-xs text-content-secondary" data-testid="honnin-search-kinds">
        {kinds.length > 0 && (
          <>
            <span className="shrink-0">{t('honninSearch.kind.as')}</span>
            {kinds.map(k => (
              <button key={k} type="button" aria-pressed={k === kind} onClick={() => setKindPick(k)}
                className={`system-action h-8 shrink-0 rounded-full border px-3 font-semibold ${k === kind
                  ? 'border-blue-600 bg-blue-600/10 text-content' : 'border-line bg-surface-card text-content-secondary hover:bg-surface-hover'}`}>
                {t(`honninSearch.kind.${k}`)}
              </button>
            ))}
          </>
        )}
        {kinds.length === 0 && <span>{t('honninSearch.query.hint')}</span>}
      </div>

      {/* ── 詳しい条件（利用者が開閉する）── */}
      {detailOpen && (
        <div className="mt-2 grid grid-cols-1 gap-3 rounded-lg border border-line bg-surface-alt p-3 md:grid-cols-3" data-testid="honnin-search-detail">
          <div className={labelClass}>
            <span>{t('honninSearch.detail.date')}</span>
            <DateField kind="range" from={detail.from} to={detail.to} className="h-11 max-md:h-auto"
              ariaLabelFrom={t('honninSearch.detail.dateFrom')} ariaLabelTo={t('honninSearch.detail.dateTo')}
              onChange={r => setDetail(d => ({ ...d, from: r.from ?? '', to: r.to ?? '' }))} />
          </div>
          <div className={labelClass}>
            <span>{t('honninSearch.detail.slipNo')}</span>
            <div className="flex items-center gap-2">
              <input inputMode="numeric" value={detail.noFrom} onChange={e => setD('noFrom', e.target.value)}
                aria-label={t('honninSearch.detail.slipNoFrom')} className={inputClass} />
              <span>〜</span>
              <input inputMode="numeric" value={detail.noTo} onChange={e => setD('noTo', e.target.value)}
                aria-label={t('honninSearch.detail.slipNoTo')} className={inputClass} />
            </div>
          </div>
          <label className={labelClass}>
            {t('honninSearch.detail.name')}
            <input value={detail.name} onChange={e => setD('name', e.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.phone')}
            <input inputMode="tel" value={detail.phone} onChange={e => setD('phone', e.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.birth')}
            <input value={detail.birth} onChange={e => setD('birth', e.target.value)} placeholder="S45.3.2" className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.docNo')}
            <input value={detail.docNo} onChange={e => setD('docNo', e.target.value)} autoComplete="off" className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.plateNo')}
            <input inputMode="numeric" value={detail.plateNo} onChange={e => setD('plateNo', e.target.value)}
              placeholder="4753" autoComplete="off" className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.plate')}
            <input value={detail.plate} onChange={e => setD('plate', e.target.value)}
              placeholder={t('honninSearch.detail.platePlaceholder')} autoComplete="off" className={inputClass} />
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.docKind')}
            <SelectField value={detail.docKind} onChange={e => setD('docKind', e.target.value)} className={inputClass}>
              <option value="">{t('honninSearch.detail.all')}</option>
              {DOC_KINDS.map(k => <option key={k.key} value={k.value}>{t(`honninSearch.docKind.${k.key}`)}</option>)}
            </SelectField>
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.party')}
            <SelectField value={detail.party} onChange={e => setD('party', e.target.value as DetailFilters['party'])} className={inputClass}>
              <option value="">{t('honninSearch.detail.all')}</option>
              <option value="INDIVIDUAL">{t('honninSearch.party.INDIVIDUAL')}</option>
              <option value="CORPORATE">{t('honninSearch.party.CORPORATE')}</option>
            </SelectField>
          </label>
          <label className={labelClass}>
            {t('honninSearch.detail.printed')}
            <SelectField value={detail.printed} onChange={e => setD('printed', e.target.value as DetailFilters['printed'])} className={inputClass}>
              <option value="">{t('honninSearch.detail.all')}</option>
              <option value="NEVER">{t('honninSearch.printed.NEVER')}</option>
              <option value="DONE">{t('honninSearch.printed.DONE')}</option>
            </SelectField>
          </label>
          <label className="flex min-h-11 max-md:min-h-touch items-center gap-2 text-sm text-content md:col-span-2">
            <input type="checkbox" checked={detail.noImage} onChange={e => setD('noImage', e.target.checked)} className="h-4 w-4" />
            {t('honninSearch.detail.noImage')}
          </label>
          <div className="flex items-center justify-end gap-2">
            <button type="button" className={btn} onClick={() => setDetail(EMPTY_DETAIL)}>{t('honninSearch.detail.clear')}</button>
            <button type="button" onClick={submit}
              className="system-action min-h-11 max-md:min-h-touch rounded-lg bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700">
              {t('honninSearch.run')}
            </button>
          </div>
        </div>
      )}

      {/* ── 件数と出さない内訳（高さを取ってある 1 行）── */}
      <p data-testid="honnin-search-summary" aria-live="polite"
        className="mt-2 h-7 max-md:h-11 overflow-hidden text-sm leading-7 max-md:leading-[22px] text-content">
        {notice && <span data-no-jump="reserved" className={notice.tone === 'error' ? 'text-red-600' : 'text-content-secondary'}>{notice.text}</span>}
        {!notice && result === undefined && <span className="text-content-secondary">{t('honninSearch.summary.idle')}</span>}
        {!notice && result === 'loading' && <span className="text-content-secondary">{t('honninSearch.summary.loading')}</span>}
        {!notice && live && (
          <>
            {t('honninSearch.summary.count', { eligible: num(live.eligible) })}
            {excludedText !== '' && <span className="text-content-secondary">{t('honninSearch.summary.excluded', { parts: excludedText })}</span>}
            {live.truncated && <span data-no-jump="reserved" className="text-red-600">{t('honninSearch.summary.truncated', { n: num(live.rows.length) })}</span>}
          </>
        )}
      </p>

      {/* ── 人の札（高さを取ってある 1 行・横に送る）── */}
      <div data-testid="honnin-search-people" className="flex h-11 items-center gap-2 overflow-x-auto overflow-y-hidden">
        {person ? (
          <>
            <span className="shrink-0 rounded-full border border-blue-600 bg-blue-600/10 px-3 py-1.5 text-sm font-semibold text-content">
              {t('honninSearch.person.only', { name: person.p.name ?? '', n: num(person.p.count) })}
            </span>
            <button type="button" onClick={closePerson} className={`${btn} h-9 min-h-9 shrink-0`}>{t('honninSearch.person.back')}</button>
          </>
        ) : live && live.people.length > 0 ? (
          <>
            <span className="shrink-0 text-xs text-content-secondary">{t('honninSearch.person.label')}</span>
            {live.people.map(p => (
              <button key={p.key} type="button" onClick={() => openPerson(p)}
                title={[p.birth ? warekiShort(p.birth) : '', p.phone ?? ''].filter(Boolean).join(' ')}
                className="system-action h-9 shrink-0 rounded-full border border-line bg-surface-card px-3 text-sm text-content hover:bg-surface-hover">
                <span className="font-semibold">{p.name || t('honninSearch.person.noName')}</span>
                <span className="ml-1.5 tabular-nums text-content-secondary">{t('honninSearch.person.count', { n: num(p.count) })}</span>
              </button>
            ))}
          </>
        ) : live && live.peopleOmitted ? (
          <span className="text-xs text-content-secondary">{t('honninSearch.person.omitted')}</span>
        ) : null}
      </div>

      {/* ── 一覧（高さ固定・中だけ送る）── */}
      <div data-testid="honnin-search-list" className="mt-1 h-[440px] overflow-auto overscroll-contain rounded-lg border border-line">
        {rows.length > 0 ? (
          <table className="w-full min-w-[1240px] text-left text-xs">
            <thead className="sticky top-0 z-[1] bg-surface-alt text-content-secondary">
              <tr>
                <th className="h-9 w-12 px-3">
                  <label className="-m-2 flex h-10 w-10 items-center justify-center">
                    <input type="checkbox" aria-label={t('honninSearch.selectAll')} checked={head === 'all'}
                      ref={el => { if (el) el.indeterminate = head === 'some'; }}
                      onChange={selectAll} disabled={selectableIds(rows).length === 0} className="h-4 w-4" />
                  </label>
                </th>
                {(['no', 'at', 'name', 'plate', 'phone', 'birth', 'doc', 'amount', 'items', 'printed', 'view'] as const).map(c => (
                  <th key={c} className={`whitespace-nowrap px-2 font-semibold ${c === 'amount' ? 'text-right' : ''}`}>
                    {t(`honninSearch.col.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <ResultRow key={r.rowId} row={r} checked={r.slipId != null && selected.has(r.slipId)} num={num}
                  onToggle={() => setSelected(s => toggleOne(s, r))} onView={() => void view(r)} />
              ))}
            </tbody>
          </table>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center">
            {result === undefined && (
              <>
                <p className="text-sm font-semibold text-content">{t('honninSearch.empty.idle')}</p>
                <p className="text-xs text-content-secondary">{t('honninSearch.empty.idleNote')}</p>
              </>
            )}
            {result === 'loading' && <p className="text-sm text-content-secondary">{t('honninSearch.summary.loading')}</p>}
            {live && <p className="text-sm font-semibold text-content">{t('honninSearch.empty.none')}</p>}
          </div>
        )}
      </div>

      {/* ── 落とす・刷る ── */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span data-testid="honnin-search-selected" className="min-w-[96px] text-sm font-semibold tabular-nums text-content">
          {t('honninSearch.selected', { n: num(nSelected) })}
        </span>
        <button type="button" className={btn} onClick={() => setSelected(new Set(selectableIds(rows)))}
          disabled={running || selectableIds(rows).length === 0}>
          {t('honninSearch.selectAllFound')}
        </button>
        <button type="button" className={btn} onClick={() => setSelected(new Set())} disabled={running || nSelected === 0}>
          {t('honninSearch.clear')}
        </button>
        <div className="flex gap-2" role="group" aria-label={t('honninSearch.format')}>
          {(['PDF', 'ZIP'] as BulkFormat[]).map(f => (
            <button key={f} type="button" aria-pressed={format === f} disabled={running}
              className={formatClass(format === f)} onClick={() => setFormat(f)}>
              {t(`honninSearch.format.${f}`)}
            </button>
          ))}
        </div>
        <div className="ml-auto flex gap-2 max-md:w-full">
          <button type="button" data-testid="honnin-search-download" onClick={() => void download()} disabled={dlBlock !== null}
            className="system-action min-h-[52px] w-40 rounded-lg bg-blue-600 px-4 text-base font-bold text-white hover:bg-blue-700 disabled:opacity-40 max-md:flex-1">
            {t('honninSearch.download')}
          </button>
          <button type="button" data-testid="honnin-search-print" onClick={() => void print()} disabled={printBlock !== null}
            className="system-action min-h-[52px] w-28 rounded-lg border border-line bg-surface-card px-3 text-base font-semibold text-content hover:bg-surface-hover disabled:opacity-40 max-md:flex-1">
            {t('honninSearch.print')}
          </button>
        </div>
      </div>
      {/* ── 進み具合・理由（高さを取ってある 1 行）── */}
      <p data-testid="honnin-search-status" aria-live="polite"
        className={`mt-1 h-5 max-md:h-10 overflow-hidden text-xs leading-5 ${status?.tone === 'ng' ? 'text-red-600' : status?.tone === 'ok' ? 'text-emerald-600' : 'text-content-secondary'}`}>
        {status ? status.text : (
          <>
            {hint?.kind === 'split' && t('honninSearch.why.split', { parts: String(hint.parts) })}
            {hint?.kind === 'tooManyParts' && t('honninSearch.why.tooManyParts')}
          </>
        )}
      </p>
      <p className="mt-1 text-xs text-content-secondary">{t('honninSearch.note.snapshot')}</p>
    </div>
  );
}

const REASON_TONE = 'text-content-tertiary';

/** 1 伝票 1 行。出せない行は灰色で勾が入らず、理由を出す */
function ResultRow({ row, checked, num, onToggle, onView }: {
  row: SearchRow;
  checked: boolean;
  num: (n: number) => string;
  onToggle: () => void;
  onView: () => void;
}) {
  const { t } = useI18n();
  const off = Boolean(row.reason);
  const name = row.name ?? '';
  return (
    <tr data-testid={`honnin-search-row-${row.slipNo}`} className={`border-t border-line ${off ? REASON_TONE : 'text-content'} ${checked ? 'bg-blue-600/5' : ''}`}>
      <td className="h-10 px-3">
        <label className="-m-2 flex h-10 w-10 items-center justify-center">
          <input type="checkbox" checked={checked} disabled={off} onChange={onToggle}
            aria-label={t('honninSearch.selectRow', { no: String(row.slipNo) })} className="h-4 w-4" />
        </label>
      </td>
      <td className="whitespace-nowrap px-2 font-semibold tabular-nums">{row.slipNo}</td>
      <td className="whitespace-nowrap px-2 tabular-nums">{rowTime(row)}</td>
      <td className="max-w-[200px] truncate px-2" title={name}>
        {name}
        {row.kind === 'CORPORATE' && <span className="ml-1 text-[11px] text-content-secondary">{t('honninSearch.party.CORPORATE')}</span>}
      </td>
      <td className="whitespace-nowrap px-2" data-testid={`honnin-search-plate-${row.slipNo}`}>{row.plate ?? '—'}</td>
      <td className="whitespace-nowrap px-2 tabular-nums">
        {row.phone ? row.phone : <span className={off ? '' : 'text-red-600'}>{t('honninSearch.cell.noPhone')}</span>}
      </td>
      <td className="whitespace-nowrap px-2 tabular-nums">{warekiShort(row.birth)}</td>
      <td className="whitespace-nowrap px-2">
        {row.docType ?? '—'}
        {!row.hasImage && <span data-no-jump="initial" className={`ml-1 ${off ? '' : 'text-red-600'}`}>{t('honninSearch.cell.noImage')}</span>}
      </td>
      <td className="whitespace-nowrap px-2 text-right tabular-nums">¥{num(row.amount)}</td>
      <td className="max-w-[180px] truncate px-2" title={row.items ?? ''}>{row.items ?? ''}</td>
      <td className="whitespace-nowrap px-2">
        {off && row.reason ? t(`honninSearch.reason.${row.reason}`)
          : row.lastPrintedAt ? t('honninSearch.cell.printed', { at: rowTime({ transactedAt: row.lastPrintedAt }).slice(5), by: row.lastPrintedBy ?? '' })
            : <span className="text-content-secondary">{t('honninSearch.cell.never')}</span>}
      </td>
      <td className="px-2">
        {!off && (
          <button type="button" onClick={onView}
            className="system-action min-h-8 max-md:min-h-touch rounded-lg border border-line bg-surface-card px-2 text-xs font-semibold text-content hover:bg-surface-hover">
            {t('honninSearch.view')}
          </button>
        )}
      </td>
    </tr>
  );
}
