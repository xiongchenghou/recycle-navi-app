import { useRef, useState } from 'react';
import type React from 'react';
import { useI18n } from '../../i18n/useI18n';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import type { PlateSlot } from '../../utils/plateFace';
import { plateSummaryCells, toggleSummaryOpen, type PlateSummaryKey } from '../../utils/plateSummary';
import { CUSTOMER_KINDS, type resolveCustomerKind } from '../../utils/customerKind';
import PlateDetailModal from '../PlateDetailModal';
import SelectField from '../ui/SelectField';

/**
 * 顧客の本人資料を直す欄の部品（大王 2026-10-25 客户页改版 ⑧「新規顧客と詳細の編集は同じ形」）。
 * 顧客詳細の編集（CustomerDetailModal）と顧客管理の新規／編集の窓（CustomerManagement）が同じものを使う ——
 * 片方だけ直して形がずれないよう、欄の見た目と振る舞いはここ 1 か所に置く。値の持ち方と保存はそれぞれの呼び手。
 */

export function CardRow({ label, htmlFor, tall, children }: { label: string; htmlFor?: string; tall?: boolean; children: React.ReactNode }) {
  return (
    <div className={`grid grid-cols-[76px_minmax(0,1fr)] items-start gap-2 py-1 ${tall ? 'min-h-[60px]' : 'min-h-[40px]'}`}>
      {htmlFor
        ? <label htmlFor={htmlFor} className="pt-2 text-xs text-content-secondary">{label}</label>
        : <span className="pt-2 text-xs text-content-secondary">{label}</span>}
      <div className="flex min-h-8 min-w-0 items-center">{children}</div>
    </div>
  );
}

/**
 * 顧客区分の欄。<b>推定は薄字で添える</b> —— 選択肢そのものを推定値で埋めると、
 * 人が選んだのか機械が当てたのか区別が付かなくなる（総窓口の要件 2026-09-05）。
 * 只読は文字、編集は選択。下の注記（推定・根拠・催促・不明）は両方で同じ。
 */
export function CustomerKindField({
  view,
  editing,
  value,
  disabled,
  selectId,
  onKeyDown,
  onChange,
}: {
  view: ReturnType<typeof resolveCustomerKind>;
  editing: boolean;
  /** 編集中の下書き（'' ＝ 推定に任せる） */
  value: string;
  disabled: boolean;
  selectId: string;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  // 🔴 人が選んだときだけ値を見せる。推定を選択肢へ焼き込むと、次に開いた人には「誰かが選んだ」ように見える
  const chosen = view.source === 'chosen' && view.value ? view.value : '';
  return (
    <div className="min-w-0 flex-1 py-1" data-testid="customer-kind-field">
      {editing ? (
        <SelectField
          id={selectId}
          value={value}
          disabled={disabled}
          onKeyDown={onKeyDown}
          onChange={(e) => onChange(e.target.value)}
          className="block h-8 w-full rounded-md border border-line bg-surface-input px-2 text-sm text-content"
          data-testid="customer-kind-select"
        >
          <option value="">{t('customerKind.auto')}</option>
          {CUSTOMER_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`customerKind.${kind}` as never)}
            </option>
          ))}
        </SelectField>
      ) : (
        <span className="text-sm text-content" data-testid="customer-kind-value">
          {chosen ? t(`customerKind.${chosen}` as never) : t('customerKind.auto')}
        </span>
      )}
      {view.source === 'inferred' && view.value && (
        <p className="text-3xs text-content-tertiary mt-0.5" data-testid="customer-kind-inferred">
          {t('customerKind.inferred', { kind: t(`customerKind.${view.value}` as never) })}
        </p>
      )}
      {/* 🔴 後端が書いた根拠をそのまま出す。日本語のまま出るのは承知のうえ ——
          文面の正本は後端 `CustomerCategoryResolver` 1 か所で、訳を前端に写すと
          2 つ目の文言が生えて、語を足したときに片方だけ古くなる */}
      {view.basis && (
        <p className="text-3xs text-content-tertiary mt-0.5" data-testid="customer-kind-basis">
          {view.basis}
        </p>
      )}
      {/* 消去法のときだけ、人に「分かるなら選んでほしい」と言う。
          ⚠️ これは催促の<b>条件</b>ではない（`confidence` の注記を見よ） */}
      {view.confidence === 'guess' && (
        <p className="text-3xs accent-amber mt-0.5" data-testid="customer-kind-guess">
          {t('customerKind.guessHint')}
        </p>
      )}
      {view.source === 'unknown' && (
        <p className="text-3xs text-content-tertiary mt-0.5" data-testid="customer-kind-unknown">
          {t('customerKind.unknown')}
        </p>
      )}
    </div>
  );
}

// ========== PlateEditGrid — 編集中の車牌（只読の面と同じ 240×120）==========

/**
 * 編集中の車牌。只読の面（PlateCard size="lg"）と<b>同じ 240×120</b> の 2×2 の格（地名・分類・かな・番号）。
 * 地名・分類・かなは押したときだけ下に選ぶ板を開く（利用者が押す展開＝裁定 111 の例外）。
 * 値は下書きへ入るだけで、保存は「保存」1 回（大王 2026-10-25 ⑥）。
 */
export function PlateEditGrid({
  value,
  disabled,
  numberId,
  autoFocus,
  onKeyDown,
  onChange,
}: {
  value: { region: string; plateClass: string; plateKana: string; plateNo: string };
  disabled?: boolean;
  numberId: string;
  /** 新規顧客の窓は開いたら番号へ（車番が最優先・従来どおり） */
  autoFocus?: boolean;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onChange: (field: PlateSlot, value: string) => void;
}) {
  const { t } = useI18n();
  const [openKey, setOpenKey] = useState<Exclude<PlateSummaryKey, 'plateNo'> | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const cells = plateSummaryCells(value);
  const plateLabel = (key: PlateSummaryKey) => {
    switch (key) {
      case 'region': return t('plateUi.region');
      case 'plateClass': return t('plateUi.classShort');
      case 'plateKana': return t('plateUi.kana');
      case 'plateNo': return t('plateUi.plateNumber');
    }
  };
  const cellBox = 'flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg border px-1 transition-colors';

  return (
    <div ref={gridRef} className="space-y-2" data-testid="plate-edit-grid">
      <div className="grid h-[120px] w-[240px] grid-cols-2 grid-rows-2 gap-1.5 rounded-2xl border border-line bg-surface-card p-1.5">
        {cells.map((c) => {
          if (c.key === 'plateNo') {
            return (
              <label key={c.key} htmlFor={numberId} className={`${cellBox} border-line bg-surface-input focus-within:border-[#0071e3] focus-within:ring-2 focus-within:ring-[#0071e3]/25`}>
                <span className="text-[9px] text-content-tertiary">{plateLabel(c.key)}</span>
                <input
                  id={numberId}
                  value={value.plateNo}
                  onChange={(e) => onChange('plateNo', toHalfWidthNum(e.target.value).replace(/[^0-9]/g, '').slice(0, 4))}
                  onKeyDown={onKeyDown}
                  disabled={disabled}
                  autoFocus={autoFocus}
                  placeholder="1234"
                  inputMode="numeric"
                  className="w-full bg-transparent text-center font-mono text-base font-bold text-content outline-none placeholder:font-normal placeholder:text-content-tertiary/70"
                />
              </label>
            );
          }
          const key = c.key;
          const active = openKey === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              aria-label={`${plateLabel(key)}${c.filled ? ` ${c.value}` : ` ${t('customerDetail.notEntered')}`}`}
              disabled={disabled}
              onClick={() => setOpenKey((prev) => toggleSummaryOpen(prev, key) as typeof openKey)}
              className={`${cellBox} ${active ? 'border-[#0071e3] bg-[#0071e3]/10' : 'border-line bg-surface-alt hover:bg-surface-hover'}`}
            >
              <span className={`text-[9px] ${active ? 'text-[#0071e3]' : 'text-content-tertiary'}`}>{plateLabel(key)}</span>
              {c.filled ? (
                <span className="max-w-full truncate text-sm font-bold leading-none text-content">{c.value}</span>
              ) : (
                /* 空欄は点線ゴーストで「押せる枠」として名乗る（2026-08-15 の形と揃える） */
                <span className="text-sm leading-none text-content-tertiary/70 border-b border-dashed border-content-tertiary/50">{c.ghost}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* 裁定 233: 小さい枠をやめ車牌詳細と同じ大きい窓。「完了」で格へ入れるだけで、送るのは今までどおり欄の「保存」 */}
      {openKey && (
        <PlateDetailModal
          title={t('customerDetail.choosePlateField', { label: plateLabel(openKey) })}
          initial={{ region: value.region, plateClass: value.plateClass, kana: value.plateKana, plateNo: value.plateNo }}
          focusField={openKey === 'plateKana' ? 'kana' : openKey}
          askOverwrite={false}
          saveLabel={t('plateQuick.done')}
          getAnchor={() => gridRef.current}
          onCancel={() => setOpenKey(null)}
          onSave={(draft) => {
            onChange('region', draft.region);
            onChange('plateClass', draft.plateClass);
            onChange('plateKana', draft.kana);
            setOpenKey(null);
          }}
        />
      )}
    </div>
  );
}
