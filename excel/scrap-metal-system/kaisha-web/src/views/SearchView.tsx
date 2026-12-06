import { useState, type FormEvent } from 'react';
import {
  lookupApi,
  lookupErrorFace,
  type CorporationHit,
  type LookupErrorKind,
  type RegistrationStatus,
  type SearchMode,
} from '../api/lookup';
import AreaPicker from '../components/AreaPicker';
import CandidateList from '../components/CandidateList';
import NotFoundPanel from '../components/NotFoundPanel';
import NumberCheck from '../components/NumberCheck';
import ResultAreaFilter from '../components/ResultAreaFilter';
import { useI18n } from '../i18n/useI18n';
import { apiArea, areaLabel } from '../lib/area';
import { copyText } from '../lib/clipboard';
import { toTsv } from '../lib/exportRows';
import { corporationSearchQuery, isSearchableName } from '../lib/invoiceRegistration';
import { AUTO_CHECK_MAX, chunkNumbers, pendingNumbers } from '../lib/registrationBatch';
import { filterByArea } from '../lib/resultAreas';

/**
 * しらべる（名前を貼る → 1 画面で全部わかる）。大王の裁定 2026-09-16（草図を承認）:
 *
 * 1. 既定の画面は<b>名前の欄と釦だけ</b>。場所は 1 行に畳み、押すと<b>釦だけで</b>選べる（甲）
 * 2. 調べたら候補が出て、<b>押す前から全部に「登録あり／登録されていません／失効」</b>が付く
 *    （登録状況は 10 件まとめて 1 回で聞ける。自動は 30 件まで＝通信 3 回）
 * 3. 候補の上に<b>実際にある地域の釦</b>（乙）。押しても国税庁へは行かない（手元で絞るだけ）
 * 4. 番号はその場でコピー。1 画面ぶんは「まとめてコピー」で Excel の表の形に
 *
 * 複数行が貼られたら、いまは 1 行目だけ調べてそう言う（一括は便2）。
 */
type SearchResult = { term: string; prefecture: string; hits: CorporationHit[]; truncated: boolean; narrowedBy: string | null };

export default function SearchView() {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const [area, setArea] = useState('');
  const [showArea, setShowArea] = useState(false);
  const [mode, setMode] = useState<SearchMode>('partial');
  const [notice, setNotice] = useState<'unsearchable' | null>(null);
  const [multilineCount, setMultilineCount] = useState(0);
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [resultPref, setResultPref] = useState('');
  const [resultCity, setResultCity] = useState('');
  const [statuses, setStatuses] = useState<Map<string, RegistrationStatus>>(new Map());
  const [checkedNumbers, setCheckedNumbers] = useState<Set<string>>(new Set());
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<{ kind: LookupErrorKind; hint?: string } | null>(null);
  const [copiedAll, setCopiedAll] = useState(0);
  const [showNumber, setShowNumber] = useState(false);

  /** 登録状況を 10 件ずつ聞く。聞いた番号は「未登録」でも checked に入れる（同じものを二度聞かない） */
  const check = async (numbers: string[]) => {
    if (numbers.length === 0) return;
    setChecking(true);
    try {
      for (const chunk of chunkNumbers(numbers)) {
        const res = await lookupApi.getRegistrations(chunk);
        setStatuses((prev) => {
          const next = new Map(prev);
          for (const r of res.data.results ?? []) next.set(r.registrationNumber, r);
          return next;
        });
        setCheckedNumbers((prev) => new Set([...prev, ...chunk]));
      }
    } catch {
      // 聞けなかった番号は checked に入れない（札は「確認する」のまま＝もう一度押せる）
    } finally {
      setChecking(false);
    }
  };

  const run = async (term: string, prefecture: string, searchMode: SearchMode) => {
    setSearching(true);
    setError(null);
    setResultPref('');
    setResultCity('');
    setStatuses(new Map());
    setCheckedNumbers(new Set());
    try {
      // 政令指定都市は市のコードでは 1 件も当たらない（国税庁は区のコードで持つ）ので、県で聞いて市名で絞る
      const { prefecture: apiPrefecture, cityPrefix } = apiArea(prefecture);
      const res = await lookupApi.searchCorporations({ name: term, prefecture: apiPrefecture, mode: searchMode });
      const all = res.data.hits ?? [];
      const hits = cityPrefix ? all.filter((h) => (h.cityName ?? '').startsWith(cityPrefix)) : all;
      setResult({ term, prefecture, hits, truncated: !!res.data.truncated, narrowedBy: cityPrefix });
      void check(pendingNumbers(hits, new Set()));
    } catch (err) {
      const f = lookupErrorFace(err);
      setError({ kind: f.kind, hint: f.hint });
      setResult(null);
    } finally {
      setSearching(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const lines = text.split(/\r?\n/).map((s) => s.trim()).filter((s) => s !== '');
    setNotice(null);
    setShowArea(false);
    setMultilineCount(lines.length > 1 ? lines.length : 0);
    if (lines.length === 0) return;
    const first = lines[0];
    if (!isSearchableName(first)) {
      setNotice('unsearchable');
      return;
    }
    void run(corporationSearchQuery(first), area, mode);
  };

  const researchWith = (prefecture: string) => {
    setArea(prefecture);
    setShowArea(false);
    if (result) void run(result.term, prefecture, mode);
  };

  const shown = result ? filterByArea(result.hits, resultPref, resultCity) : [];
  const rest = pendingNumbers(shown, checkedNumbers, 1000);

  const copyAll = () => {
    const tsv = toTsv(
      shown.map((hit) => ({ hit, status: statuses.get(hit.registrationNumber) })),
      (k) => t(k as Parameters<typeof t>[0]),
    );
    void copyText(tsv).then((ok) => {
      if (!ok) return;
      setCopiedAll(shown.length);
      window.setTimeout(() => setCopiedAll(0), 2200);
    });
  };

  const modeButton = (m: SearchMode, label: string) => (
    <button
      type="button"
      onClick={() => setMode(m)}
      aria-pressed={mode === m}
      className={`max-md:min-h-touch px-3 py-1.5 text-sm ${
        mode === m ? 'bg-accent-soft text-accent font-bold' : 'text-content-secondary'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-4 md:py-6 space-y-4">
      <form onSubmit={submit} className="rounded-2xl border border-line bg-surface-card p-4 md:p-5 space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="company-name" className="block text-sm font-bold text-content-secondary">
            {t('search.label')}
          </label>
          <textarea
            id="company-name"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('search.placeholder')}
            rows={2}
            className="w-full rounded-lg border border-line-strong bg-surface-card px-3 py-2.5 text-lg text-content"
            onKeyDown={(e) => {
              // Enter で検索（Shift+Enter は改行 = 一括の貼り付け）。IME の確定 Enter は無視
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
              }
            }}
          />
        </div>

        {/* 甲: 場所は 1 行。押すと釦だけで選べる（打ち込み欄は AreaPicker の中の最後の手段） */}
        <div className="rounded-lg border border-line-strong">
          <button
            type="button"
            onClick={() => setShowArea((v) => !v)}
            aria-expanded={showArea}
            className="max-md:min-h-touch flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
          >
            <span className="min-w-0 truncate text-sm">
              <span className="text-content-muted">{t('search.area.row')}</span>{' '}
              <span className="font-bold text-content">{area ? areaLabel(area) : t('area.all')}</span>
            </span>
            <span className="shrink-0 text-sm font-bold text-accent">
              {showArea ? t('search.area.close') : `${t('search.area.choose')} ▾`}
            </span>
          </button>
          {showArea ? (
            <div className="border-t border-line p-3">
              <AreaPicker value={area} onChange={researchWith} initialPanel="prefectures" />
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-line overflow-hidden" role="group">
            {modeButton('partial', t('search.mode.partial'))}
            {modeButton('prefix', t('search.mode.prefix'))}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowNumber((v) => !v)}
              aria-expanded={showNumber}
              className="max-md:min-h-touch text-sm text-accent hover:underline"
            >
              {t('search.byNumber')}
            </button>
            <button
              type="submit"
              disabled={searching}
              className="min-h-touch px-6 rounded-lg bg-accent text-accent-ink font-bold text-lg disabled:opacity-60"
            >
              {t('search.button')}
            </button>
          </div>
        </div>

        <p className="rounded-lg border-l-4 border-accent-line bg-accent-soft/60 px-3 py-2 text-sm text-content-secondary">
          {t('search.note.sole')}
        </p>
        {multilineCount > 0 ? (
          <p className="text-sm text-note bg-note-soft border border-note-line rounded-lg px-3 py-2">
            {t('search.multiline', { count: multilineCount })}
          </p>
        ) : null}
        {notice === 'unsearchable' ? (
          <p className="text-sm text-warn bg-warn-soft rounded-lg px-3 py-2" role="alert">{t('search.unsearchable')}</p>
        ) : null}
      </form>

      {showNumber ? <NumberCheck /> : null}

      {error ? (
        <div className="rounded-xl border border-line bg-surface-card p-4 text-sm text-content" role="status">
          <p>{t(`error.${error.kind}`)}</p>
          {error.hint ? <p className="text-content-muted mt-1">{error.hint}</p> : null}
        </div>
      ) : null}

      {searching ? <p className="text-sm text-content-secondary px-1">{t('common.loading')}</p> : null}

      {result && result.truncated ? (
        <p className="rounded-xl border border-warn-line bg-warn-soft px-4 py-3 text-sm text-warn" role="status">
          {result.narrowedBy
            ? t('result.truncatedInCity', { pref: areaLabel(result.prefecture.slice(0, 2)), city: result.narrowedBy })
            : t('result.truncated')}
        </p>
      ) : null}

      {result && result.hits.length === 0 ? (
        <NotFoundPanel
          term={result.term}
          area={result.prefecture}
          onDropCity={() => researchWith(result.prefecture.slice(0, 2))}
          onDropPrefecture={() => researchWith('')}
          onCheckNumber={() => setShowNumber(true)}
        />
      ) : null}

      {result && result.hits.length > 0 ? (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <h2 className="font-bold text-content">
              {t('result.hits', { term: result.term, count: result.hits.length })}
            </h2>
            <button
              type="button"
              onClick={copyAll}
              className="max-md:min-h-touch rounded-lg border border-accent-line bg-accent-soft px-3 py-1.5 text-sm font-bold text-accent"
            >
              {copiedAll > 0 ? t('result.copiedAll', { count: copiedAll }) : t('result.copyAll')}
            </button>
          </div>
          <ResultAreaFilter
            hits={result.hits}
            pref={resultPref}
            city={resultCity}
            onChange={(p, c) => {
              setResultPref(p);
              setResultCity(c);
              void check(pendingNumbers(filterByArea(result.hits, p, c), checkedNumbers, AUTO_CHECK_MAX));
            }}
          />
          <CandidateList
            hits={shown}
            statuses={statuses}
            checked={checkedNumbers}
            checking={checking}
            onCheck={(nums) => void check(nums)}
          />
          {rest.length > 0 && !checking ? (
            <button
              type="button"
              onClick={() => void check(rest.slice(0, AUTO_CHECK_MAX))}
              className="max-md:min-h-touch w-full rounded-lg border border-line-strong px-3 py-2 text-sm font-bold text-content"
            >
              {t('result.checkRest', { count: rest.length })}
            </button>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
