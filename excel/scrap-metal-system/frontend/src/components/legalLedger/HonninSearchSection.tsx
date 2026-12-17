import { useCallback, useEffect, useRef, useState } from 'react';
import { honninSearchApi } from '../../api/honninSearch';
import { bulkErrorMessage } from '../../api/honninBulk';
import { getApiErrorMessage } from '../../api/client';
import { useBackClosesLayer } from '../../hooks/useBackClosesLayer';
import { useHonninTotals } from '../../hooks/useHonninTotals';
import { useI18n } from '../../i18n/useI18n';
import { downloadProgressLabel } from '../../utils/downloadProgress';
import { downloadBlob } from '../../utils/downloadBlob';
import { createEpochGuard } from '../../utils/epochGuard';
import { printPdfBlob } from '../../utils/printPdf';
import { mimeOf, newBatchId, parseCount, parseSkipped, type BulkFormat } from '../../utils/honninBulk';
import {
  actionBlock, autoOpen, buildCriteria, detailCount, EMPTY_DETAIL, fileParts, isSelectable, needsPersonFetch, newestFirst, personRows,
  queryKinds, rowTime, searchExcludedParts, selectableIds, selectFileName, selectionHint, splitPeople, toggleOne, warekiShort, withPrinted,
  type DetailFilters, type QueryKind, type SearchCriteria, type SearchPerson, type SearchResult, type SearchRow,
} from '../../utils/honninSearch';
import { excludedOf, qtyText, selectedTotal } from '../../utils/honninTotals';
import HonninMoreConditions from './HonninMoreConditions';
import HonninPaperViewer from './HonninPaperViewer';
import HonninTotalsBar from './HonninTotalsBar';
import HonninTotalsDialog from './HonninTotalsDialog';

/** 最初の画面の 6 つの例。全部架空 —— 押しても探さない（箱に例として出すだけ・探した記録を残さない） */
const SAMPLES = [
  { kind: 'name', value: '架空 太郎' }, { kind: 'slipNo', value: '900398' }, { kind: 'phone', value: '080-0000-0001' },
  { kind: 'birth', value: 'S45.3.2' }, { kind: 'plate', value: '4753' }, { kind: 'docNo', value: '900000000001' },
] as const;

type Base = { result: SearchResult; criteria: SearchCriteria; by: QueryKind | null };

/**
 * 法定台帳 →「本人確認書を探す」（大王 2026-12-17 問答卡・草稿 YT1VQy1aPB11ETV31sKNZc）。<b>ADMIN のみ</b>
 * （この頁そのものが管理者だけ・後端の口も `@RequireRole("ADMIN")`）。
 *
 * <p>大きな箱 1 つに何か打って探す → 左で人を選ぶ → 右がその人の伝票だけになる → 見る・落とす・刷る。
 * 判断は全部 `utils/honninSearch.ts`、並びは `styles/honnin-search.css`。ここは並べるだけ。</p>
 *
 * <p>🔴 別人を混ぜない: 1 人に決まったときだけ自動でその人を開く（`autoOpen`）。2 人以上なら何も選ばずに待つ。
 * その人の伝票は後端が束ねた `slipIds` だけが根拠で、名前では選ばない。</p>
 * <p>🔴 裁定 111: 理由・読み方・進み具合は<b>最初から高さを取ってある枠</b>の中で差し替える。どの幅でも横には送らない。</p>
 *
 * @param entry 取引履歴・顧客管理の入口から来たとき（`?honninSlip=` / `?honninCustomer=`）。
 *              開いたら一度だけその人で探し、出せる物を全部選んでおく
 */
export default function HonninSearchSection({ entry }: { entry?: { slipNo: number } | { customerId: number } | null }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [sample, setSample] = useState<string | null>(null);
  const [kindPick, setKindPick] = useState<QueryKind | null>(null);
  const [detail, setDetail] = useState<DetailFilters>(EMPTY_DETAIL);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 探した結果。人を選んでも入れ替えない（次の人をそのまま選べるように） */
  const [base, setBase] = useState<Base | null>(null);
  /** 左で選んだ人。null = 全部の伝票 */
  const [person, setPerson] = useState<SearchPerson | null>(null);
  /** 探した条件に当たらなかった分まで取り寄せた人の伝票（人の札の key ごと） */
  const [fetched, setFetched] = useState<Map<string, SearchRow[]>>(new Map());
  const [opening, setOpening] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [format, setFormat] = useState<BulkFormat>('PDF');
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<{ tone: 'ok' | 'ng' | 'run'; text: string } | null>(null);
  const [viewing, setViewing] = useState<(SearchRow & { slipId: number }) | null>(null);
  const [totalsOpen, setTotalsOpen] = useState(false);
  // 戻るで閉じる。弾窗の中に置かない —— 閉じると部品ごと消え、積んだ履歴を回収できずに次の戻るが空振りする
  useBackClosesLayer({ isOpen: moreOpen, onClose: () => setMoreOpen(false), token: 'legalLedger:honninMore' });
  useBackClosesLayer({ isOpen: viewing !== null, onClose: () => setViewing(null), token: 'legalLedger:honninPaper' });
  useBackClosesLayer({ isOpen: totalsOpen, onClose: () => setTotalsOpen(false), token: 'legalLedger:honninTotals' });
  const [guard] = useState(() => createEpochGuard());
  const aliveRef = useRef(true);
  const entryDone = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const kinds = queryKinds(query);
  const kind: QueryKind | null = kindPick && kinds.includes(kindPick) ? kindPick : (kinds[0] ?? null);

  /** その人を開く。手元に全部在ればその場で、足りなければ取り寄せる。失敗したら元の一覧へ戻して理由を言う */
  const open = useCallback((b: Base, p: SearchPerson, ids: number[], cached: boolean, back: { person: SearchPerson | null; selected: Set<number> }) => {
    const mine = guard.next();
    setPerson(p);
    setSelected(new Set(ids));
    setError(null);
    if (cached || !needsPersonFetch(b.result.rows, p)) { setOpening(false); return; }
    setOpening(true);
    honninSearchApi.search({ slipIds: p.slipIds })
      .then(res => {
        if (!guard.isCurrent(mine)) return;
        setFetched(f => new Map(f).set(p.key, res.data.rows));
        setOpening(false);
      })
      .catch(err => {
        if (!guard.isCurrent(mine)) return;
        setPerson(back.person);
        setSelected(back.selected);
        setOpening(false);
        setError(getApiErrorMessage(err, t('honninSearch.failed')));
      });
  }, [guard, t]);

  const run = useCallback((criteria: SearchCriteria, by: QueryKind | null, fromEntry = false) => {
    const mine = guard.next();
    setSearching(true);
    setOpening(false);
    setError(null);
    setBase(null);
    setPerson(null);
    setFetched(new Map());
    setSelected(new Set());
    honninSearchApi.search(criteria)
      .then(res => {
        if (!guard.isCurrent(mine)) return;
        const b: Base = { result: { ...res.data, rows: newestFirst(res.data.rows) }, criteria, by };
        setBase(b);
        setSearching(false);
        const auto = autoOpen(criteria, b.result);
        // 入口から来たときは「この人の分を全部」を頼まれている
        if (auto) open(b, auto.person, fromEntry ? auto.person.slipIds : auto.selected, false, { person: null, selected: new Set() });
        else if (fromEntry) setSelected(new Set(selectableIds(b.result.rows)));
      })
      .catch(err => {
        if (!guard.isCurrent(mine)) return;
        setSearching(false);
        setError(getApiErrorMessage(err, t('honninSearch.failed')));
      });
  }, [guard, open, t]);

  /** 探す。読めない条件があれば探さずに、その文を返す */
  const submit = (as: QueryKind | null = kind): string | null => {
    const built = buildCriteria(query, as, detail);
    if ('problem' in built) return t(`honninSearch.problem.${built.problem}`);
    if (!running) setStatus(null);
    run(built.criteria, query.trim() !== '' && detailCount(detail) === 0 ? as : null);
    return null;
  };

  const reset = () => {
    setQuery('');
    setSample(null);
    setKindPick(null);
    setDetail(EMPTY_DETAIL);
    setError(null);
    inputRef.current?.focus();
    if (running) return;   // 落としている途中の進み具合を消さない
    guard.next();
    setSearching(false);
    setOpening(false);
    setBase(null);
    setPerson(null);
    setSelected(new Set());
    setStatus(null);
  };

  const pick = (p: SearchPerson | null) => {
    if (!base) return;
    // 1 列の幅では伝票が人の一覧の下に在る。押した人の伝票が見える所まで送る（2 列なら動かさない）
    const right = rightRef.current, left = right?.previousElementSibling;
    if (right && left && right.getBoundingClientRect().top >= left.getBoundingClientRect().bottom - 1) right.scrollIntoView?.({ block: 'start' });
    if (person?.key === p?.key) return;
    if (!running) setStatus(null);
    if (p) { open(base, p, p.slipIds, fetched.has(p.key), { person, selected }); return; }
    guard.next();
    setOpening(false);
    setPerson(null);
    setSelected(new Set());
    setError(null);
  };

  // 入口（取引履歴・顧客管理）から来たら、一度だけその人で探して出せる物を全部選んでおく
  useEffect(() => {
    if (!entry || entryDone.current) return;
    entryDone.current = true;
    if ('slipNo' in entry) {
      setQuery(String(entry.slipNo));
      setKindPick('slipNo');
      run({ noFrom: entry.slipNo, noTo: entry.slipNo }, 'slipNo', true);
    } else {
      run({ customerId: entry.customerId }, null, true);
    }
  }, [entry, run]);

  const rows = !base || opening ? [] : person ? personRows(base.result.rows, person, fetched.get(person.key)) : base.result.rows;
  // 見えている出せる行だけを数える（画面に無い物を「選択済み」に数えない）
  const nSelected = rows.filter(r => isSelectable(r) && selected.has(r.slipId)).length;
  // 合計は見ている人（または全部）の出せる伝票ぜんぶ。伝票の取り寄せを待たずに同時に頼む
  const { totals, failed: totalsFailed, retry: retryTotals } = useHonninTotals(!base ? [] : person ? person.slipIds : selectableIds(base.result.rows));
  const chosen = totals && nSelected > 0 ? selectedTotal(totals, rows, selected) : null;
  const dlBlock = actionBlock({ selected: nSelected, running, print: false });
  const hint = selectionHint({ selected: nSelected, parts: fileParts(rows, selected).length, running });
  const printBlock = actionBlock({ selected: nSelected, running, print: true });

  const download = async () => {
    if (dlBlock) return;
    const parts = fileParts(rows, selected);
    const byId = new Map(rows.map(r => [r.slipId, r.slipNo]));
    const batchId = newBatchId();
    const criteriaAtStart = person ? { slipIds: person.slipIds } : base?.criteria;
    setRunning(true);
    const skipped: number[] = [];
    let made = 0;
    let failed: string | null = null;
    try {
      for (let i = 0; i < parts.length; i++) {
        setStatus({ tone: 'run', text: t('honninSearch.status.making', { part: String(i + 1), parts: String(parts.length) }) });
        try {
          const res = await honninSearchApi.file({ slipIds: parts[i], format, batchId, part: i + 1, parts: parts.length },
            e => { if (aliveRef.current) setStatus({ tone: 'run', text: t('honninSearch.status.receiving', { part: String(i + 1), parts: String(parts.length), progress: downloadProgressLabel(e) }) }); });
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
        // 「落とした記録」の列だけを新しくする（勾も並びもそのまま）。行の id で当てるので、落としている間に別の人を開いていても混ざらない
        if (made > 0 && criteriaAtStart) {
          honninSearchApi.search(criteriaAtStart).then(res => {
            if (!aliveRef.current) return;
            const fresh = res.data.rows;
            setBase(b => b && { ...b, result: { ...b.result, rows: withPrinted(b.result.rows, fresh) } });
            setFetched(f => new Map([...f].map(([k, rs]) => [k, withPrinted(rs, fresh)])));
          }).catch(() => {});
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
      const res = await honninSearchApi.file({ slipIds: ids, format: 'PDF', batchId: newBatchId(), part: 1, parts: 1 },
        e => { if (aliveRef.current) setStatus({ tone: 'run', text: t('honninSearch.status.printReceiving', { progress: downloadProgressLabel(e) }) }); });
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

  const num = (n: number) => n.toLocaleString('en-US');
  const result = base?.result ?? null;
  const people = splitPeople(result?.people ?? [], base?.criteria.name);
  const lastText = (p: SearchPerson) => (p.lastOn ? t('honninSearch.person.last', { date: p.lastOn.replace(/-/g, '/') }) : '');
  const othersText = (p: SearchPerson) => (p.otherPlates > 0 ? t('honninSearch.person.otherPlates', { n: num(p.otherPlates) }) : '');
  const dots = (...parts: (string | undefined)[]) => parts.filter(Boolean).join('・');
  const excludedText = searchExcludedParts(result?.excluded).map(x => `${t(`honninSearch.excluded.${x.kind}`)} ${num(x.count)}`).join('・');
  /** 選んだ人の、下に灰色で出ている＝合計に入れていない伝票 */
  const leftOut = person && result
    ? searchExcludedParts(excludedOf(result.rows.filter(r => r.personKey === person.key))).map(x => `${t(`honninSearch.excluded.${x.kind}`)} ${num(x.count)}`).join('・') : '';
  const nDetail = detailCount(detail);
  const started = searching || result !== null || running;
  const isVague = person !== null && people.nameOnly.some(p => p.key === person.key);
  /** 選んだ人の証明書（手元の行から。種類が混ざっていれば全部言う） */
  const personDocs = person && result
    ? [...new Set(result.rows.filter(r => r.personKey === person.key && r.docType).map(r => r.docType))].join('・') : '';

  const btn = 'system-action rounded-xl border border-line-strong bg-surface-card px-4 text-base font-semibold text-content hover:bg-surface-hover disabled:opacity-40';
  const primary = 'system-action rounded-xl bg-blue-600 px-6 text-base font-bold text-white hover:bg-blue-700 disabled:opacity-40';

  const personButton = (p: SearchPerson, vague: boolean) => {
    const name = p.name || t('honninSearch.person.noName');
    return (
      <PersonButton key={p.key} pressed={person?.key === p.key} onClick={() => pick(p)} count={num(p.count)}
        title={vague ? (p.plate ?? t('honninSearch.person.noPlate')) : name} corporate={p.corporate}
        lines={vague
          ? [dots(name, othersText(p)), dots(p.phone, lastText(p))]
          : [dots(p.birth && t('honninSearch.person.birth', { birth: warekiShort(p.birth) }), p.phone), dots(p.plate, othersText(p)), lastText(p)]} />
    );
  };

  return (
    <div className="hs" data-testid="honnin-search">
      <div className="hs-body">
        <div className="hs-in">
          {/* 出す範囲（大王 2026-12-17）。最初から在る —— 無い理由を、探す前に読めるように */}
          <p data-testid="honnin-search-scope" className="mb-2 text-sm text-content-secondary">{t('honninSearch.scope')}</p>
          {/* ── 検索箱 ── */}
          <form className="hs-form" onSubmit={e => {
            e.preventDefault();
            setError(submit());
            // 触る端末では打つための鍵盤が結果を隠したままになる
            if (window.matchMedia?.('(pointer: coarse)').matches) inputRef.current?.blur();
          }}>
            <div className="hs-q">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="text-content-secondary">
                <circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" />
              </svg>
              <input ref={inputRef} type="search" value={query} data-testid="honnin-search-query" aria-label={t('honninSearch.query.aria')}
                placeholder={sample ?? t('honninSearch.query.placeholder')} autoComplete="off" enterKeyHint="search"
                onChange={e => { setQuery(e.target.value); setKindPick(null); }}
                className="border border-line-strong bg-surface-card text-content placeholder:text-content-tertiary" />
              <button type="button" data-testid="honnin-search-reset" aria-label={t('honninSearch.query.reset')} onClick={reset}
                className={`system-action flex items-center justify-center text-content-secondary hover:text-content ${query || started || nDetail > 0 ? '' : 'invisible'}`}>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
              </button>
            </div>
            <button type="submit" data-testid="honnin-search-run" disabled={searching} className={`${primary} min-w-[124px]`}>
              {t('honninSearch.run')}
            </button>
            <button type="button" aria-haspopup="dialog" data-testid="honnin-search-more" onClick={() => setMoreOpen(true)}
              className={`${btn} ${nDetail > 0 ? 'border-blue-600 bg-blue-600/10' : ''}`}>
              {t('honninSearch.detail.open')}{nDetail > 0 && `（${nDetail}）`}
            </button>
          </form>

          {/* ── 理由／ほかの読み方（高さを取ってある 1 行）── */}
          <div data-testid="honnin-search-kinds" aria-live="polite"
            className="my-1 flex h-9 items-center gap-2 overflow-hidden text-sm text-content-secondary max-md:h-12 max-md:gap-1.5">
            {error ? <span data-no-jump="reserved" data-testid="honnin-search-error" className="line-clamp-2 font-semibold leading-5 text-red-600 dark:text-red-400">{error}</span>
              : kinds.length === 1 ? <span className="px-1">{`${t('honninSearch.kind.as')}${t('common.colon')}${t(`honninSearch.kind.${kinds[0]}`)}`}</span>
              : kinds.length > 1 && (
                <>
                  <span className="shrink-0 px-1 max-md:hidden">{t('honninSearch.kind.as')}</span>
                  {kinds.map(k => (
                    <button key={k} type="button" aria-pressed={k === kind} disabled={searching}
                      onClick={() => { setKindPick(k); setError(submit(k)); }}
                      className={`system-action h-8 rounded-full border px-3 font-semibold max-md:min-h-touch max-md:px-2.5 max-md:text-xs ${k === kind
                        ? 'border-blue-600 bg-blue-600/10 text-content' : 'border-line-strong bg-surface-card text-content-secondary hover:bg-surface-hover'}`}>
                      {t(`honninSearch.kind.${k}`)}
                    </button>
                  ))}
                </>
              )}
          </div>

          <section className="hs-box border border-line bg-surface-card" aria-busy={searching || opening}>
            {!started ? (
              <div className="hs-idle" data-testid="honnin-search-idle">
                <h2 className="mb-4 text-center text-[22px] font-bold leading-snug text-content-heading">{t('honninSearch.idle.title')}</h2>
                <ul>
                  {SAMPLES.map(x => (
                    <li key={x.kind}>
                      <button type="button" className="system-action border border-transparent bg-surface-alt hover:border-blue-600"
                        onClick={() => { setSample(t('honninSearch.idle.example', { value: x.value })); inputRef.current?.focus(); }}>
                        <b className="block text-[17px] text-content">{t(`honninSearch.kind.${x.kind}`)}</b>
                        <span className="break-words text-sm text-content-secondary">{t('honninSearch.idle.example', { value: x.value })}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-5 text-center text-sm text-content-secondary">{t('honninSearch.idle.note')}</p>
              </div>
            ) : (
              <>
                <div className="hs-two flex-1">
                  {/* ── 左: 人 ── */}
                  <div data-testid="honnin-search-people" role="group" aria-label={t('honninSearch.person.label')}
                    className="hs-people border-line bg-surface-alt [border-right-width:1px]">
                    {result && (
                      <h2 className="mx-2 mb-2 mt-1.5 text-[13px] font-semibold text-content-secondary">
                        {base?.by ? t('honninSearch.person.foundBy', { kind: t(`honninSearch.kind.${base.by}`), n: num(result.people.length) })
                          : t('honninSearch.person.found', { n: num(result.people.length) })}
                      </h2>
                    )}
                    {people.named.map(p => personButton(p, false))}
                    {people.nameOnly.length > 0 && (
                      <p className="mx-2 my-2 text-[13px] text-content-secondary">{t('honninSearch.person.nameOnly')}</p>
                    )}
                    {people.nameOnly.map(p => personButton(p, true))}
                    {result && result.people.length > 1 && (
                      <PersonButton pressed={person === null} onClick={() => pick(null)} count={num(result.eligible)}
                        title={t('honninSearch.person.all')} lines={[]} />
                    )}
                    {result?.peopleOmitted && <p className="mx-2 my-2 text-[13px] text-content-secondary">{t('honninSearch.person.omitted')}</p>}
                  </div>

                  {/* ── 右: 伝票 ── */}
                  <div ref={rightRef} className="hs-right">
                    <div className="hs-who border-b border-line" data-testid="honnin-search-summary">
                      {person ? (
                        <>
                          <h2 className="break-words text-[22px] font-bold leading-[1.3] text-content-heading">
                            {person.name || t('honninSearch.person.noName')}
                            {person.corporate && <span className="ml-2 text-sm font-normal text-content-secondary">{t('honninSearch.party.CORPORATE')}</span>}
                          </h2>
                          <dl className="mt-1 flex flex-wrap gap-x-5 gap-y-0.5 text-sm text-content-secondary">
                            {([['birth', warekiShort(person.birth)], ['phone', person.phone], ['plate', person.plate], ['doc', personDocs]] as const)
                              .map(([k, v]) => v && (
                                <div key={k} className="flex gap-1.5"><dt>{t(`honninSearch.col.${k}`)}</dt><dd className="font-semibold text-content">{v}</dd>
                                  {k === 'plate' && person.otherPlates > 0 && <dd>{othersText(person)}</dd>}</div>
                              ))}
                            {isVague && <div data-no-jump="initial" className="text-red-600 dark:text-red-400">{t('honninSearch.person.vague')}</div>}
                            {leftOut !== '' && <div data-no-jump="initial" data-testid="honnin-search-left-out">{t('honninSearch.totals.leftOut', { parts: leftOut })}</div>}
                          </dl>
                        </>
                      ) : result && (
                        <>
                          <h2 className="text-[22px] font-bold leading-[1.3] text-content-heading">{t('honninSearch.person.all')}</h2>
                          <p className="mt-1 text-sm text-content-secondary">
                            {t('honninSearch.summary.count', { eligible: num(result.eligible) })}
                            {excludedText !== '' && t('honninSearch.summary.excluded', { parts: excludedText })}
                            {result.people.length > 1 && <span className="ml-3">{t('honninSearch.summary.mixed', { n: num(result.people.length) })}</span>}
                            {result.truncated && <span data-no-jump="reserved" className="font-semibold text-red-600 dark:text-red-400">{t('honninSearch.summary.truncated', { n: num(result.rows.length) })}</span>}
                          </p>
                        </>
                      )}
                      {result && (person ? person.slipIds.length : result.eligible) > 0 && (
                        <HonninTotalsBar totals={totals} failed={totalsFailed} people={person ? null : result.people.length}
                          onMore={() => setTotalsOpen(true)} onRetry={retryTotals} />
                      )}
                    </div>
                    {rows.length > 0 ? (
                      <ul className="hs-rows" data-testid="honnin-search-list">
                        {rows.map(r => (
                          <ResultRow key={r.rowId} row={r} person={person} checked={r.slipId != null && selected.has(r.slipId)} num={num}
                            onToggle={() => setSelected(s => toggleOne(s, r))} onView={() => { if (isSelectable(r)) setViewing(r); }} />
                        ))}
                      </ul>
                    ) : (
                      <div className="hs-rows flex flex-col items-center justify-center gap-1 px-4 py-10 text-center" data-testid="honnin-search-list">
                        {searching || opening ? <p className="text-base text-content-secondary">{t('honninSearch.summary.loading')}</p>
                          : (
                            <>
                              <p className="text-lg font-bold text-content">{t('honninSearch.empty.none')}</p>
                              <p className="text-sm text-content-secondary">{t(kinds.length > 1 ? 'honninSearch.empty.noneKinds' : 'honninSearch.empty.noneNote')}</p>
                            </>
                          )}
                      </div>
                    )}
                  </div>
                </div>

                {/* ── 落とす・刷る ── */}
                <div className="hs-foot border-t border-line bg-surface-card">
                  <div className="hs-bar">
                    <strong data-testid="honnin-search-selected" className="hs-n text-[17px] leading-6 tabular-nums text-content">
                      {t('honninSearch.selected', { n: num(nSelected) })}
                      {/* 勾を入れた分の小計（場所は最初から取ってある） */}
                      <span data-testid="honnin-search-selected-sum" className="text-[13px] font-semibold leading-[18px] text-content-secondary">
                        <span>{chosen && qtyText(chosen.qty)}</span> <span>{chosen && `¥${num(chosen.amount)}`}</span>
                      </span>
                    </strong>
                    <button type="button" className={btn} onClick={() => setSelected(new Set(selectableIds(rows)))}
                      disabled={running || selectableIds(rows).length === 0}>
                      {t('honninSearch.selectAllFound')}
                    </button>
                    <button type="button" className={btn} onClick={() => setSelected(new Set())} disabled={running || nSelected === 0}>
                      {t('honninSearch.clear')}
                    </button>
                    <div className="hs-seg border border-line-strong" role="group" aria-label={t('honninSearch.format')}>
                      {(['PDF', 'ZIP'] as BulkFormat[]).map(f => (
                        <button key={f} type="button" aria-pressed={format === f} disabled={running} onClick={() => setFormat(f)}
                          className={`system-action px-3.5 text-sm font-semibold max-md:px-1.5 ${format === f
                            ? 'bg-blue-600/10 text-content' : 'text-content-secondary hover:bg-surface-hover'}`}>
                          {t(`honninSearch.format.${f}`)}
                        </button>
                      ))}
                    </div>
                    <button type="button" data-testid="honnin-search-print" onClick={() => void print()} disabled={printBlock !== null}
                      className={`${btn} hs-go min-w-[88px]`}>
                      {t('honninSearch.print')}
                    </button>
                    <button type="button" data-testid="honnin-search-download" onClick={() => void download()} disabled={dlBlock !== null}
                      className={`${primary} hs-go`}>
                      {t('honninSearch.download')}
                    </button>
                  </div>
                  {/* 進み具合・理由（高さを取ってある） */}
                  <p data-testid="honnin-search-status" aria-live="polite"
                    className={`mt-1 h-5 overflow-hidden text-[13px] leading-5 max-md:h-10 ${status?.tone === 'ng' ? 'font-semibold text-red-600 dark:text-red-400' : status?.tone === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-content-secondary'}`}>
                    {status ? status.text
                      : hint?.kind === 'split' ? t('honninSearch.why.split', { parts: String(hint.parts) })
                        : hint?.kind === 'tooManyParts' ? t('honninSearch.why.tooManyParts')
                          : t('honninSearch.note.snapshot')}
                  </p>
                </div>
              </>
            )}
          </section>
        </div>
      </div>

      {moreOpen && (
        <HonninMoreConditions detail={detail} onChange={setDetail} query={query} onClose={() => setMoreOpen(false)}
          onRun={() => { const bad = submit(); if (bad === null) setMoreOpen(false); return bad; }} />
      )}
      {totalsOpen && totals && <HonninTotalsDialog totals={totals} person={person} onClose={() => setTotalsOpen(false)} />}
      {viewing && <HonninPaperViewer row={viewing} rows={rows} onMove={setViewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

/** 左の一覧の 1 人。同じ苗字でも見分けられるよう、生年月日・電話・車牌・最後の取引日を字で出す */
function PersonButton({ pressed, onClick, title, count, lines, corporate = false }: {
  pressed: boolean;
  onClick: () => void;
  title: string;
  count: string;
  lines: string[];
  corporate?: boolean;
}) {
  const { t } = useI18n();
  const faint = pressed ? 'text-white' : 'text-content-secondary';
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick}
      className={`hs-person system-action ${pressed ? 'bg-blue-600 text-white' : 'text-content hover:bg-surface-hover'}`}>
      <span className="min-w-0 break-words text-base font-bold">
        {title}
        {corporate && <span className={`ml-1.5 text-xs font-normal ${faint}`}>{t('honninSearch.party.CORPORATE')}</span>}
      </span>
      <span className="text-[15px] font-bold tabular-nums">{t('honninSearch.person.count', { n: count })}</span>
      {lines.filter(Boolean).map((l, i) => <small key={i} className={`text-[13px] leading-5 ${faint}`}>{l}</small>)}
    </button>
  );
}

/**
 * 1 伝票 1 行。行のどこを押しても紙が開く（勾の欄だけは勾）。出せない行は灰色で、勾も「見る」も無く理由を出す。
 * 1 人に絞ってあれば名前は見出しに在るので品目だけ、混ざっているときは誰の伝票かを先に出す。
 */
function ResultRow({ row, person, checked, num, onToggle, onView }: {
  row: SearchRow;
  person: SearchPerson | null;
  checked: boolean;
  num: (n: number) => string;
  onToggle: () => void;
  onView: () => void;
}) {
  const { t } = useI18n();
  const off = !isSelectable(row);
  const name = row.name || t('honninSearch.person.noName');
  const showName = person === null || name !== person.name;
  const facts = [row.plate, ...(person ? [] : [row.birth && warekiShort(row.birth), row.phone]), row.docType].filter(Boolean).join('・');
  return (
    // 行のどこでも開くのは鼠標・指の近道。鍵盤と読み上げには右端の「見る」釦が在る
    <li data-testid={`honnin-search-row-${row.slipNo}`}
      onClick={off ? undefined : e => { if (!(e.target as Element).closest('label, button')) onView(); }}
      className={`hs-row border-b border-line last:border-b-0 ${off ? 'text-content-secondary' : 'cursor-pointer text-content hover:bg-surface-hover'} ${checked ? 'bg-blue-600/10' : ''}`}>
      <label className={off ? '' : 'cursor-pointer'}>
        <input type="checkbox" checked={checked} disabled={off} onChange={onToggle}
          aria-label={t('honninSearch.selectRow', { no: String(row.slipNo) })} className="accent-blue-600" />
      </label>
      <span className="tabular-nums">
        <b className="hs-no block text-[17px] leading-snug">{row.slipNo}</b>
        <span className="text-[13px] text-content-secondary">{rowTime(row)}</span>
      </span>
      <span className="hs-it min-w-0 break-words text-sm leading-[1.55]">
        {showName && (
          <b className="block text-[15px]">
            {name}
            {row.kind === 'CORPORATE' && <span className="ml-1.5 text-xs font-normal text-content-secondary">{t('honninSearch.party.CORPORATE')}</span>}
          </b>
        )}
        {/* 会社名義の伝票でも「誰が来たか」で探せるので、当たった理由が読めるように添える */}
        {row.visitor && <span data-testid={`honnin-search-visitor-${row.slipNo}`} className="block text-[13px]">{t('honninSearch.cell.visitor', { name: row.visitor })}</span>}
        <span className="block">{row.items ?? ''}</span>
        <span className="block text-[13px] text-content-secondary" data-testid={`honnin-search-plate-${row.slipNo}`}>
          {facts}
          {!off && !row.phone && <em className="ml-2 font-semibold not-italic text-red-600 dark:text-red-400">{t('honninSearch.cell.noPhone')}</em>}
          {!off && !row.hasImage && <em className="ml-2 font-semibold not-italic text-red-600 dark:text-red-400">{t('honninSearch.cell.noImage')}</em>}
        </span>
      </span>
      <b className="hs-yen text-right text-base tabular-nums">¥{num(row.amount)}</b>
      <span className="hs-dl text-[13px] leading-[1.45] tabular-nums text-content-secondary">
        {row.reason ? t(`honninSearch.reason.${row.reason}`)
          : row.lastPrintedAt ? (
            <>
              {t('honninSearch.cell.done')} <br />{rowTime({ transactedAt: row.lastPrintedAt }).slice(5)} <br />
              <span className="break-words">{row.lastPrintedBy ?? ''}</span>
            </>
          ) : t('honninSearch.cell.never')}
      </span>
      {!off && (
        <button type="button" onClick={onView}
          aria-label={t('honninSearch.viewRow', { no: String(row.slipNo) })}
          className="system-action whitespace-nowrap border border-blue-600 dark:border-blue-400 bg-surface-card text-[15px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-600/10">
          {t('honninSearch.view')}
        </button>
      )}
    </li>
  );
}
