import { useMemo, useState, type KeyboardEvent } from 'react';
import { useI18n } from '../i18n/useI18n';
import {
  PREFECTURES,
  PREFECTURE_GROUPS,
  areaLabel,
  municipalitiesOf,
  prefectureName,
  searchAreas,
  wardsOf,
  type AreaHit,
} from '../lib/area';
import { loadRecentAreas, rememberArea } from '../lib/recentAreas';
import type { TranslationKey } from '../i18n/types';

/**
 * 地域（都道府県・市区町村）を選ぶ。「特別に選びやすく」（大王 2026-09-16）。
 *
 * 3 つの入口を 1 つの部品に:
 *   1. 入力欄に「平塚」「ひらつか」→ 候補を押す
 *   2. よく使う地域の chips（端末に覚える。1 押し）
 *   3. 都道府県（地方ごと）→ 市区町村 → 政令指定都市は 市 全体 か 区 を辿る
 *
 * value は 2 桁 or 5 桁 or 空（すべて）。国税庁 Web-API の address にそのまま渡る。
 */
export interface AreaPickerProps {
  value: string;
  onChange: (code: string) => void;
  /**
   * 開いた直後に都道府県の釦を出しておくか。
   * 🔴 大王の裁定 2026-09-16「手で打たせるな・押させろ」—— この部品が出るのは
   * 候補が 50 件で切れたときだけなので、そのときは最初から押せる状態にする。
   */
  initialPanel?: 'closed' | 'prefectures';
}

export default function AreaPicker({ value, onChange, initialPanel = 'closed' }: AreaPickerProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [panel, setPanel] = useState<'closed' | 'prefectures' | 'municipalities'>(initialPanel);
  const [pref, setPref] = useState<string>('');
  const [expandedCity, setExpandedCity] = useState<string>('');
  const [recentTick, setRecentTick] = useState(0);

  const hits = useMemo(() => searchAreas(query), [query]);
  const recent = useMemo(() => loadRecentAreas(), [recentTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (code: string) => {
    rememberArea(code);
    setRecentTick((n) => n + 1);
    onChange(code);
    setQuery('');
    setPanel('closed');
    setExpandedCity('');
  };

  const optionKey = (e: KeyboardEvent, code: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      select(code);
    }
  };

  const hitLabel = (h: AreaHit) => (h.kind === 'prefecture' ? h.name : `${h.prefName} ${h.name}`);
  const chipLabel = (code: string) => (code.length === 2 ? prefectureName(code) : areaLabel(code).split(' ').slice(1).join(' ') || code);

  return (
    <div className="space-y-2" data-testid="area-picker">
      {/* いま選んでいるもの */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {value ? (
          <>
            <span className="font-bold text-content">{t('area.selected', { label: areaLabel(value) })}</span>
            <button
              type="button"
              onClick={() => select('')}
              className="max-md:min-h-touch px-2.5 py-1 rounded-lg border border-line text-content-secondary"
            >
              {t('area.clear')}
            </button>
          </>
        ) : (
          <span className="text-content-secondary">{t('area.all')}</span>
        )}
      </div>

      {/* 1. 打って探す */}
      <div className="relative">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('area.search.placeholder')}
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls="area-options"
          aria-autocomplete="list"
          className="w-full rounded-lg border border-line-strong bg-surface-card px-3 py-2.5 text-content"
        />
        {query.trim() !== '' && (
          <ul
            id="area-options"
            role="listbox"
            className="absolute z-10 mt-1 w-full max-h-72 overflow-auto rounded-lg border border-line bg-surface-card shadow-lg"
          >
            {hits.length === 0 ? (
              <li className="px-3 py-2 text-sm text-content-secondary">{t('area.noHit')}</li>
            ) : (
              hits.map((h) => (
                <li
                  key={h.code}
                  role="option"
                  aria-selected={h.code === value}
                  tabIndex={0}
                  onClick={() => select(h.code)}
                  onKeyDown={(e) => optionKey(e, h.code)}
                  className={`px-3 py-2.5 cursor-pointer hover:bg-surface-alt ${h.wardOf ? 'pl-7 text-sm' : ''}`}
                >
                  {hitLabel(h)}
                  {h.kana ? <span className="ml-2 text-xs text-content-muted">{h.kana}</span> : null}
                </li>
              ))
            )}
          </ul>
        )}
      </div>

      {/* 2. よく使う */}
      {recent.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-content-muted mr-1">{t('area.recent')}</span>
          {recent.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => select(code)}
              className={`max-md:min-h-touch px-3 py-1 rounded-full border text-sm ${
                code === value ? 'bg-accent-soft border-accent-line text-accent font-bold' : 'border-line text-content'
              }`}
            >
              {chipLabel(code)}
            </button>
          ))}
        </div>
      )}

      {/* 3. 辿る */}
      <div>
        <button
          type="button"
          onClick={() => {
            setPanel(panel === 'closed' ? 'prefectures' : 'closed');
            setPref('');
            setExpandedCity('');
          }}
          aria-expanded={panel !== 'closed'}
          className="max-md:min-h-touch text-sm text-accent underline-offset-2 hover:underline"
        >
          {t('area.prefectures')} {panel === 'closed' ? '▾' : '▴'}
        </button>

        {panel === 'prefectures' && (
          <div className="mt-2 grid gap-3 rounded-lg border border-line bg-surface-card p-3">
            {PREFECTURE_GROUPS.map((g) => (
              <div key={g.key}>
                <div className="text-xs text-content-muted mb-1">{t(`area.group.${g.key}` as TranslationKey)}</div>
                <div className="flex flex-wrap gap-1.5">
                  {g.codes.map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => {
                        setPref(code);
                        setPanel('municipalities');
                      }}
                      className="max-md:min-h-touch px-3 py-1 rounded-lg border border-line text-sm text-content hover:bg-surface-alt"
                    >
                      {prefectureName(code)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {panel === 'municipalities' && pref && (
          <div className="mt-2 rounded-lg border border-line bg-surface-card p-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPanel('prefectures');
                  setExpandedCity('');
                }}
                className="max-md:min-h-touch px-2 py-1 text-sm text-accent"
              >
                ‹ {t('area.prefectures')}
              </button>
              <span className="text-sm font-bold text-content">{t('area.municipalities', { pref: prefectureName(pref) })}</span>
              <button
                type="button"
                onClick={() => select(pref)}
                className="max-md:min-h-touch px-3 py-1 rounded-lg border border-accent-line bg-accent-soft text-accent text-sm font-bold"
              >
                {t('area.wholePref', { pref: prefectureName(pref) })}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {municipalitiesOf(pref)
                .filter((m) => !m.wardOf)
                .map((m) => {
                  const hasWards = wardsOf(m.code).length > 0;
                  return (
                    <button
                      key={m.code}
                      type="button"
                      onClick={() => (hasWards ? setExpandedCity(expandedCity === m.code ? '' : m.code) : select(m.code))}
                      aria-expanded={hasWards ? expandedCity === m.code : undefined}
                      className={`max-md:min-h-touch px-3 py-1 rounded-lg border text-sm text-content hover:bg-surface-alt ${
                        hasWards ? 'border-accent-line' : 'border-line'
                      }`}
                    >
                      {m.name}
                      {hasWards ? ' ▾' : ''}
                    </button>
                  );
                })}
            </div>
            {expandedCity && (
              <div className="rounded-lg bg-surface-alt p-2 space-y-1.5">
                <button
                  type="button"
                  onClick={() => select(expandedCity)}
                  className="max-md:min-h-touch px-3 py-1 rounded-lg border border-accent-line bg-surface-card text-accent text-sm font-bold"
                >
                  {t('area.wholeCity', { city: areaLabel(expandedCity).split(' ').slice(1).join(' ') })}
                </button>
                <div className="flex flex-wrap gap-1.5">
                  {wardsOf(expandedCity).map((w) => (
                    <button
                      key={w.code}
                      type="button"
                      onClick={() => select(w.code)}
                      className="max-md:min-h-touch px-3 py-1 rounded-lg border border-line bg-surface-card text-sm text-content hover:bg-surface-alt"
                    >
                      {w.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      {/* 都道府県の一覧は PREFECTURES の順（47）。ここでは触らないが、地方分けが全部を覆っていることを area.test が固定している */}
      {PREFECTURES.length !== 47 ? <span hidden /> : null}
    </div>
  );
}
