import { useEffect, useState } from 'react';
import type { FieldWorkRef, SlipStatus } from '../types';
import { fieldBandFaceOf } from '../utils/fieldLaunch';
import { useFieldReturnStuck } from '../hooks/useFieldReturnStuck';
import { useI18n } from '../i18n/useI18n';
import FieldCallNo from './FieldCallNo';

const FLASH_MS = 6000;

/**
 * 外場から来たタブの印（大王 2026-10-12 問答卡「照这个做」・D 草稿 field-tab-marker-v1）。
 * タイトルの最前に置く黄色い「🚚 外場」札。外場色 #FFD60A は外場の印だけに使う（既存色との色差 29 以上）。
 * 選択中（青／橙の実底）は外周に白い縁を付けて、底色と糊づけにならないようにする（CSS: .field-tab-chip）。
 */
export function FieldTabChip({ callNumber }: { callNumber?: number }) {
  const { t } = useI18n();
  // 番号があれば札の右端に赤丸（D 草稿 UF5xw3）。タブが 240px 未満なら「外場」の字と絵を畳んで丸だけ残す（CSS の @container）
  return (
    <span data-field-chip title={t('ui.tab.fieldTitle')}
      className={`field-tab-chip shrink-0 inline-flex items-center gap-0.5 rounded-[5px] px-1.5 text-[11px] font-extrabold leading-[17px] ${callNumber != null ? 'field-tab-chip--numbered' : ''}`}>
      <svg aria-hidden="true" className="field-tab-chip__icon h-[13px] w-[13px]" viewBox="0 0 16 16" fill="currentColor">
        <path d="M1 4h8v6H1zM9 6h3l3 3v1H9z" /><circle cx="4" cy="11.5" r="1.5" /><circle cx="12" cy="11.5" r="1.5" />
      </svg>
      <span className="field-tab-chip__word">{t('ui.tab.field')}</span>
      <FieldCallNo n={callNumber} />
    </span>
  );
}

/**
 * PC から「外場へ回した」伝票の印（大王 2026-10-30 問答卡・D 草稿 Q9BCWmEwi3PQXxzqjzNcHQ 案 1）。
 * 「買取」札（SlipTypeBadge）の席にそのまま入る蓝框の「⇢外場」札 —— 回せるのは仕入だけなので「買取」は省いてよい。
 * 外場から来た来場の黄色い札（FieldTabChip）とは、黄の実底か蓝の框かで見分ける。色は CSS の .field-handover-chip。
 */
export function FieldHandoverChip() {
  const { t } = useI18n();
  return (
    <span data-testid="tab-field-handover" className="field-handover-chip">
      <svg aria-hidden="true" className="field-handover-chip__icon" viewBox="0 0 16 16" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 8h9M8 4.5 11.5 8 8 11.5" />
      </svg>
      {t('fieldHandover.tabBadge')}
    </span>
  );
}

/**
 * 外場から来たタブの印。「外場」だけが常に出て、外場から更新した直後の数秒は「外場から更新」へ変わる
 * （光るのは札だけ。フォーカス・入力・アクティブなタブは動かさない）。
 * 手直しした欄を上書きしなかったときは conflicts を title に出す。
 */
export default function FieldTabBadge({ field, slipStatus }: { field: FieldWorkRef; slipStatus?: SlipStatus }) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const flashing = field.flashAt !== undefined && now - field.flashAt < FLASH_MS;
  useEffect(() => {
    if (field.flashAt === undefined) return undefined;
    const left = FLASH_MS - (Date.now() - field.flashAt);
    setNow(Date.now());
    if (left <= 0) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), left + 50);
    return () => clearTimeout(timer);
  }, [field.flashAt]);
  const stuck = useFieldReturnStuck({ fieldWork: field, slipStatus });
  const conflicts = field.conflicts ?? 0;
  const unseen = field.unseen === true;
  // 内場が戻した（外場で再計量中・橙）／外場が直して送り直した（再受信・緑）—— D 草稿 v1 のタブ 2 行目。
  // 戻し中に取り消しが届かない・戻し中に強制印刷して外場へまだ伝わっていない（赤）—— D 草稿 v2 b／d
  const band = fieldBandFaceOf({ fieldWork: field, slipStatus }, stuck);
  const launch = band === 'returned' || band === 'resent' || band === 'stuck' || band === 'forcedPending' ? band : null;
  // 平常時の「外場」は FieldTabChip が持つ。ここは状態（食い違い・新着・更新・削除・戻し）があるときだけ
  if (field.discardedAt === undefined && conflicts === 0 && !flashing && !unseen && !launch) return null;
  if (field.discardedAt !== undefined) {
    // 外場が来場を削除した。このタブは普通の PC タブとして残り、入力した内容は消えない
    return (
      <span data-field-badge data-field-discarded title={t('ui.tab.fieldDiscardedTitle')}
        className="shrink-0 inline-flex items-center rounded px-1 text-[10px] font-bold leading-4 border border-current opacity-70">
        {t('ui.tab.fieldDiscarded')}
      </span>
    );
  }
  const base = 'field-tab-status shrink-0 inline-flex items-center rounded-[5px] px-1.5 text-[11px] font-extrabold leading-[17px]';
  // 並び（D 草稿）: 「外場!」→「新着」→「更新」。状態文字の前に置き、第一行（名前）は圧迫しない
  return (
    <>
      {launch === 'returned' && (
        <span data-field-badge data-field-returned className={`${base} bg-[#e8620c] text-white`}>{t('ui.tab.fieldReweighing')}</span>
      )}
      {launch === 'stuck' && (
        <span data-field-badge data-field-stuck className={`${base} bg-[#d70015] text-white`}>
          {t(stuck === 'ended' ? 'ui.tab.fieldEnded' : 'ui.tab.fieldUnreachable')}
        </span>
      )}
      {launch === 'forcedPending' && (
        <span data-field-badge data-field-forced-pending className={`${base} bg-[#d70015] text-white`}>{t('ui.tab.fieldForcedPending')}</span>
      )}
      {launch === 'resent' && (
        <span data-field-badge data-field-resent className={`${base} bg-[#248a3d] text-white`}>{t('ui.tab.fieldResent')}</span>
      )}
      {conflicts > 0 && (
        <span data-field-badge data-field-conflict title={t('ui.tab.fieldConflict', { count: conflicts })}
          className={`${base} bg-[#dc2626] text-white`}>{t('ui.tab.fieldMismatch')}</span>
      )}
      {unseen && (
        <span data-field-badge data-field-unseen title={t('ui.tab.fieldTitle')}
          className={`${base} bg-emerald-600 text-white animate-pulse`}>{t('ui.tab.fieldNew')}</span>
      )}
      {flashing && (
        <span data-field-badge data-field-flash title={t('ui.tab.fieldTitle')}
          className={`${base} border border-current animate-pulse`}>{t('ui.tab.fieldUpdated')}</span>
      )}
    </>
  );
}
