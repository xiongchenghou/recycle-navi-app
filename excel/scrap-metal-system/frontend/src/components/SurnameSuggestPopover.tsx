import type { SurnameSuggestion } from '../utils/surnameSuggest';
import { useI18n } from '../i18n/useI18n';

interface Props {
  hits: readonly SurnameSuggestion[];
  onPick: (kanji: string, kana: string) => void;
}

/**
 * 拼音 → 姓氏候補の軽量ポップオーバー。
 *
 * <p>`CustomerSearchDropdown.tsx` の姓氏候補行(漢字・かな・拼音の3段)と同じ見た目を、
 * キーボードでも選べる単独部品として切り出したもの。伝票入力ページの下拉と違い、
 * ここは「顧客名」欄の下に単独で出す小さなポップだけでよい(候補の面積・操作頻度が違う)。</p>
 */
export default function SurnameSuggestPopover({ hits, onPick }: Props) {
  const { t } = useI18n();
  if (hits.length === 0) return null;
  return (
    <div className="absolute z-20 mt-1 w-full bg-surface-card border border-line rounded-xl shadow-2xl overflow-hidden">
      <div className="px-3 py-1 text-[10px] text-content-tertiary bg-surface-2">
        {t('surnameSuggest.hint')}
      </div>
      {hits.map((s) => (
        <button
          type="button"
          key={s.kanji}
          onMouseDown={(e) => {
            e.preventDefault();
          }}
          onClick={() => onPick(s.kanji, s.kana)}
          className="flex w-full items-baseline gap-2 px-3 py-2 text-left hover:bg-blue-500/10 cursor-pointer transition-colors"
        >
          <span className="text-base font-bold text-content">{s.kanji}</span>
          <span className="text-[11px] text-blue-600 dark:text-blue-400">{s.kana}</span>
          <span className="ml-auto text-[10px] text-content-tertiary font-mono">{s.pinyin}</span>
        </button>
      ))}
    </div>
  );
}
