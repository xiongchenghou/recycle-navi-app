import { useMemo, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  birthEras, daysInMonth, eraIndexOf, formatBirthDate, parseBirthDate, warekiOfDate,
  type BirthEraKey,
} from '../../utils/birthDatePicker';

const ERA_LABEL = {
  showa: 'counterTablet.birthDate.era.showa',
  heisei: 'counterTablet.birthDate.era.heisei',
} as const satisfies Record<BirthEraKey, string>;

/**
 * 生年月日を「年 → 月 → 日」で選ぶ（草稿 F・大王 2026-09-26 19:3x 問答卡「大字和暦、小字西暦」「照草稿做」）。
 *
 * <p>🔴 iPad の日付ホイールは今日（2026 年）から始まるので、1970 年生まれの客は 56 年ぶん回す必要があった。
 * 年を先に大きな釦で選ばせる。年号は「昭和」「平成」の 2 枚、開いたときは昭和（来店客の多い年代）。
 * 選んだ値は上の 3 つの枠に出て、押せばその段へ戻れる（最初からやり直さない）。</p>
 *
 * <p>判断（年号の範囲・和暦の数字・月の日数・保存の形）は {@code utils/birthDatePicker.ts}。
 * 3 つ揃ったときだけ {@code onChange(YYYY-MM-DD)}、欠けたら {@code onChange('')}。</p>
 */
export function BirthDatePicker({
  value, onChange, onSkip, today = new Date(),
}: {
  value: string;
  onChange: (value: string) => void;
  /** 「入れない」（任意欄・裁定 Q6: 空＝聞いていない）。枠の行の右端に置く —— 釦の柱に足すと横置きで画面から出る */
  onSkip?: () => void;
  /** 年号の上限（今年 18 歳）を決める日。試験で固定するため */
  today?: Date;
}) {
  const { t } = useI18n();
  const eras = useMemo(() => birthEras(today), [today]);
  const initial = parseBirthDate(value);
  const [y, setY] = useState<number | null>(initial?.y ?? null);
  const [m, setM] = useState<number | null>(initial?.m ?? null);
  const [d, setD] = useState<number | null>(initial?.d ?? null);
  const [era, setEra] = useState(() => Math.min(eraIndexOf(initial?.y ?? null), eras.length - 1));
  const [stage, setStage] = useState<'year' | 'month' | 'day'>('year');

  const emit = (ny: number | null, nm: number | null, nd: number | null) => {
    onChange(ny != null && nm != null && nd != null ? formatBirthDate(ny, nm, nd) : '');
  };
  const pickYear = (ny: number) => {
    const nd = d != null && m != null && d > daysInMonth(ny, m) ? null : d;
    setY(ny); setD(nd); setStage('month'); emit(ny, m, nd);
  };
  const pickMonth = (nm: number) => {
    const nd = d != null && y != null && d > daysInMonth(y, nm) ? null : d;
    setM(nm); setD(nd); setStage('day'); emit(y, nm, nd);
  };
  const pickDay = (nd: number) => { setD(nd); emit(y, m, nd); };

  // 月日まで見て名乗る（1989-01-01〜07 は昭和 64 年）
  const yearLabel = (year: number) => {
    const w = warekiOfDate(year, m, d);
    return w ? `${t(ERA_LABEL[w.key])}${w.n}${t('counterTablet.birthDate.yearSuffix')}（${year}）` : String(year);
  };
  const KEY = 'counter-press min-h-[56px] rounded-2xl border-2 font-bold';
  const on = 'border-blue-600 bg-blue-600 text-white';
  const off = 'border-neutral-300 bg-white text-neutral-900';
  const slot = (key: 'year' | 'month' | 'day', text: string | null, placeholder: string, enabled: boolean) => (
    <button
      type="button"
      disabled={!enabled}
      onClick={() => setStage(key)}
      aria-pressed={stage === key}
      className={`${KEY} px-5 text-2xl ${stage === key ? on
        : text ? off : 'border-dashed border-neutral-300 bg-white font-normal text-neutral-400'}`}
      data-testid={`birth-slot-${key}`}
    >
      {text ?? placeholder}
    </button>
  );
  const e = eras[era]!;

  return (
    <div className="flex flex-col gap-3" data-testid="birth-date-picker">
      {/* 🔴 枠・年号・「入れない」を 1 行に（1180×820 実測: 分けると決定と前へもどるが画面の外へ出た） */}
      <div className="flex flex-wrap items-center gap-2">
        {slot('year', y != null ? yearLabel(y) : null, t('counterTablet.birthDate.yearSlot'), true)}
        {slot('month', m != null ? `${m}${t('counterTablet.birthDate.monthSuffix')}` : null, t('counterTablet.birthDate.monthSlot'), y != null)}
        {slot('day', d != null ? `${d}${t('counterTablet.birthDate.daySuffix')}` : null, t('counterTablet.birthDate.daySlot'), m != null)}
        <span className="flex-1" />
        {stage === 'year' && eras.map((it, i) => (
          <button
            key={it.key} type="button" onClick={() => setEra(i)} aria-pressed={i === era}
            className={`${KEY} px-5 text-2xl ${i === era ? 'border-blue-600 bg-blue-50 text-neutral-900' : off}`}
            data-testid={`birth-era-${it.key}`}
          >{t(ERA_LABEL[it.key])}</button>
        ))}
        {onSkip && (
          <button
            type="button" onClick={onSkip}
            className="counter-press min-h-[56px] rounded-2xl px-4 text-xl text-neutral-500"
            data-testid="birth-skip"
          >{t('counterTablet.contact.birthDate.skip')}</button>
        )}
      </div>

      {stage === 'year' && (
        <>
          {/* 12 列: 昭和 63 年が 6 行に収まる（1180×820・1024×768 の横置きで面の中に入る） */}
          <div className="grid grid-cols-12 gap-1" data-testid="birth-years">
            {Array.from({ length: e.to - e.from + 1 }, (_, i) => e.from + i).map((n) => {
              const year = e.start + n - 1;
              return (
                <button
                  key={year} type="button" onClick={() => pickYear(year)} aria-pressed={y === year}
                  className={`${KEY} flex flex-col items-center justify-center px-0 leading-none ${y === year ? on : off}`}
                  data-testid={`birth-year-${year}`}
                >
                  <span className="text-2xl">{n === 1 ? '元' : n}</span>
                  <span className={`mt-1 text-xs font-normal ${y === year ? 'text-white' : 'text-neutral-500'}`}>{year}</span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {stage === 'month' && (
        <div className="grid max-w-2xl grid-cols-6 gap-2" data-testid="birth-months">
          {Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => (
            <button
              key={mm} type="button" onClick={() => pickMonth(mm)} aria-pressed={m === mm}
              className={`${KEY} min-h-[64px] text-3xl ${m === mm ? on : off}`}
              data-testid={`birth-month-${mm}`}
            >{mm}{t('counterTablet.birthDate.monthSuffix')}</button>
          ))}
        </div>
      )}

      {stage === 'day' && y != null && m != null && (
        <div className="grid max-w-3xl grid-cols-8 gap-2" data-testid="birth-days">
          {Array.from({ length: daysInMonth(y, m) }, (_, i) => i + 1).map((dd) => (
            <button
              key={dd} type="button" onClick={() => pickDay(dd)} aria-pressed={d === dd}
              className={`${KEY} text-2xl ${d === dd ? on : off}`}
              data-testid={`birth-day-${dd}`}
            >{dd}</button>
          ))}
        </div>
      )}
    </div>
  );
}
