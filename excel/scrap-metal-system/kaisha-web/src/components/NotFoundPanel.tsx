import { useI18n } from '../i18n/useI18n';

/**
 * 0 件のときの面板。「見つかりません」の一言で終わらせない。
 *
 * 9/11 の全件照会（980 件）の分布: 個人事業主の屋号 29 / 番号の写し間違い 30 / 別会社の番号 4。
 * 「見つからない」の最多の理由は<b>個人事業主</b>で、それは国税庁の仕組み上こうなる（故障ではない）。
 * 次に多いのは表記ゆれ・地域の絞りすぎ。出口を「効きそうな順」に並べる。
 */
export interface NotFoundPanelProps {
  term: string;
  /** いま効いている地域（2 桁 / 5 桁 / 空） */
  area: string;
  onDropCity: () => void;
  onDropPrefecture: () => void;
  onCheckNumber: () => void;
}

export default function NotFoundPanel({ term, area, onDropCity, onDropPrefecture, onCheckNumber }: NotFoundPanelProps) {
  const { t } = useI18n();
  const button = 'max-md:min-h-touch px-3 py-2 rounded-lg border border-line-strong bg-surface-card text-sm font-bold text-content hover:bg-surface-alt';
  return (
    <div className="rounded-xl border border-dashed border-line-strong bg-surface-card p-4 space-y-3" data-testid="not-found">
      <h2 className="font-bold text-content">{t('notFound.title', { term })}</h2>
      <ul className="list-disc pl-5 space-y-1 text-sm text-content-secondary">
        <li className="font-bold text-content">{t('notFound.sole')}</li>
        <li>{t('notFound.number')}</li>
        <li>{t('notFound.spelling')}</li>
        {area ? <li>{t('notFound.areaTooNarrow')}</li> : null}
      </ul>
      <div className="flex flex-wrap gap-2">
        {area.length === 5 ? (
          <button type="button" className={button} onClick={onDropCity}>{t('notFound.dropCity')}</button>
        ) : null}
        {area ? (
          <button type="button" className={button} onClick={onDropPrefecture}>{t('notFound.dropPref')}</button>
        ) : null}
        <button type="button" className={button} onClick={onCheckNumber}>{t('notFound.checkNumber')}</button>
      </div>
    </div>
  );
}
