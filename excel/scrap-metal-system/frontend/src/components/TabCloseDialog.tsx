import { useEffect, useRef } from 'react';
import type { SlipTabState } from '../types';
import { canSaveTab, getTabLabelT } from '../utils/slipTabState';
import { canDraftTab } from '../utils/slipDraftSave';
import { useI18n } from '../i18n/useI18n';

type Translate = ReturnType<typeof useI18n>['t'];

type CloseAction =
  | { type: 'single'; tabId: string }
  | { type: 'others'; tabId: string }
  | { type: 'all' };

interface Props {
  open: boolean;
  action: CloseAction | null;
  unsavedTabs: SlipTabState[];
  onConfirmClose: () => void;
  onCancel: () => void;
  /** 保存可能なタブがある場合に表示される「保存して閉じる」ボタン */
  onSaveAndClose?: () => void;
  /** 下書きにできるタブがある場合に表示される「下書きにして閉じる」ボタン */
  onDraftAndClose?: () => void;
  saving?: boolean;
}

/**
 * タブの状態 → 票根（伝票の控え）の見た目。左端の色軌が状態を語る:
 * 琥珀=下書きに残せる / 薔薇=閉じると消える / 空=伝票にできる / 橙=保存済みへの未保存修正。
 * 警告アイコンは置かない — このダイアログの大半は「下書きに逃がす」という
 * 平静な日常操作で、警報を鳴らす場面ではない。
 */
interface StubState {
  text: string;
  textColor: string;
  rail: string;
  /** 下書きに残せる票根に付く小さな印 */
  draftable: boolean;
}

/** React の外なので t は描画側から渡す（純関数は字面を持たない） */
function getTabStubState(tab: SlipTabState, t: Translate): StubState {
  // 保存可否は canSaveTab に一本化する。ここだけ operatorName を見て plateNo を
  // 見ていなかったため、車号が空のタブに「保存可能（未保存）」と表示したまま
  //「保存して閉じる」でそのタブだけ黙って捨てていた。
  // 不足の表示を最優先に置くのは、この行が青いボタンの結果と矛盾してはならないため。
  const { ok, missing } = canSaveTab(tab);
  if (!ok) {
    const draftable = canDraftTab(tab);
    return {
      text: t('ui.tabClose.missing', { fields: missing.join('・') }),
      textColor: draftable
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-rose-600 dark:text-rose-400',
      rail: draftable ? 'bg-amber-400' : 'bg-rose-400',
      draftable,
    };
  }
  if (tab.slipStatus === 'SAVED' && tab.isDirty)
    return {
      text: t('ui.tabClose.stub.dirtySaved'),
      textColor: 'text-orange-600 dark:text-orange-400',
      rail: 'bg-orange-400',
      draftable: false,
    };
  return {
    text: t('ui.tabClose.stub.ready'),
    textColor: 'text-sky-700 dark:text-sky-400',
    rail: 'bg-sky-400',
    draftable: false,
  };
}

function DraftableBadge({ small }: { small?: boolean }) {
  const { t } = useI18n();
  return (
    <span
      className={`inline-flex items-center rounded font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 ${
        small ? 'ml-1.5 px-1 py-px text-[9px]' : 'ml-2 px-1.5 py-px text-[10px]'
      }`}
    >
      {t('ui.tabClose.draftableBadge')}
    </span>
  );
}

const fmtYen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

export default function TabCloseDialog({ open, action, unsavedTabs, onConfirmClose, onCancel, onSaveAndClose, onDraftAndClose, saving }: Props) {
  const { t } = useI18n();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) setTimeout(() => cancelRef.current?.focus(), 50);
  }, [open]);

  // Escape key
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      // The pending save owns this dialog until its result is known, just like the disabled buttons.
      if (!saving) onCancel();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onCancel, saving]);

  if (!open || !action) return null;

  const isSingle = unsavedTabs.length === 1;
  const hasKeepOption = Boolean(onDraftAndClose || onSaveAndClose);

  // 閉じる対象のうち未保存のものだけがこのダイアログの主題（保存済みは黙って閉じる）
  const title = isSingle
    ? t('ui.tabClose.titleSingle')
    : t('ui.tabClose.titleMany', { count: unsavedTabs.length });

  const draftableCount = unsavedTabs.filter(canDraftTab).length;

  // 下書きに逃がせるなら「失われます」で終わらせない — 相手先が決まる前に
  // 閉じる場面は日常的にあり、そのとき残す道が有ることの方が重要な情報。
  // 保存できるタブに「伝票にはまだできません」と言わないこと（ボタンと矛盾する）。
  const description = isSingle
    ? canSaveTab(unsavedTabs[0]).ok
      ? draftableCount > 0
        ? t('ui.tabClose.desc.saveOrDraft')
        : t('ui.tabClose.desc.loseEdits')
      : draftableCount > 0
        ? t('ui.tabClose.desc.draftKeeps')
        : t('ui.tabClose.desc.loseInput')
    : draftableCount > 0
      ? t('ui.tabClose.desc.someDraftable', { count: draftableCount })
      : t('ui.tabClose.desc.loseInput');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Overlay */}
      <div role="presentation" className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => { if (!saving) onCancel(); }} />

      {/* Dialog */}
      <div
        role="dialog"
        aria-modal="true"
        aria-busy={saving || undefined}
        aria-labelledby="tab-close-dialog-title"
        className="relative bg-surface-card rounded-2xl shadow-2xl max-w-lg w-full mx-4 overflow-hidden dialog-enter"
      >
        <div className="px-6 pt-5 pb-5">
          {/* 見出し — 警告アイコンも色帯も置かず、訊かれていることだけを静かに言う */}
          <p className="text-[11px] font-semibold tracking-[0.2em] text-content-tertiary">{t('ui.tabClose.eyebrow')}</p>
          <h3 id="tab-close-dialog-title" className="mt-1 text-lg font-bold text-content leading-tight">
            {title}
          </h3>
          <p className="mt-1.5 text-sm text-content-secondary leading-relaxed">{description}</p>

          {/* 票根 — 閉じようとしている伝票の控え。操作員は車号で伝票を見分けるので、
              1枚のときは車号（タブ名）を主役の大きさで出す */}
          {isSingle ? (
            (() => {
              const tab = unsavedTabs[0];
              const stub = getTabStubState(tab, t);
              return (
                <div className="mt-4 rounded-xl border border-line overflow-hidden flex items-stretch">
                  <div className={`w-1.5 shrink-0 ${stub.rail}`} aria-hidden />
                  <div
                    className="flex-1 min-w-0 px-4 py-3.5 flex items-center justify-between gap-4"
                    style={{ backgroundColor: 'rgb(var(--card-alt) / 0.4)' }}
                  >
                    <div className="min-w-0">
                      <div className="text-xl font-bold text-content tabular-nums truncate leading-tight">
                        {getTabLabelT(tab, t)}
                      </div>
                      <div className={`mt-0.5 text-xs ${stub.textColor}`}>
                        {stub.text}
                        {stub.draftable && <DraftableBadge />}
                      </div>
                    </div>
                    {tab.totalAmount > 0 && (
                      <div className="shrink-0 text-right">
                        <div className="text-[10px] text-content-tertiary">{t('ui.tabClose.total')}</div>
                        <div className="text-base font-mono font-semibold text-content tabular-nums">
                          {fmtYen(tab.totalAmount)}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          ) : (
            <div className="mt-4 rounded-xl border border-line overflow-hidden">
              <div className="max-h-[200px] overflow-y-auto divide-y divide-line">
                {unsavedTabs.map((tab) => {
                  const stub = getTabStubState(tab, t);
                  return (
                    <div key={tab.id} className="flex items-stretch">
                      <div className={`w-1 shrink-0 ${stub.rail}`} aria-hidden />
                      <div
                        className="flex-1 min-w-0 px-3.5 py-2.5 flex items-center gap-3"
                        style={{ backgroundColor: 'rgb(var(--card-alt) / 0.4)' }}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold text-content tabular-nums truncate">
                            {getTabLabelT(tab, t)}
                          </div>
                          <div className={`text-[11px] ${stub.textColor}`}>
                            {stub.text}
                            {stub.draftable && <DraftableBadge small />}
                          </div>
                        </div>
                        {tab.totalAmount > 0 && (
                          <div className="shrink-0 text-sm font-mono font-semibold text-content-secondary tabular-nums">
                            {fmtYen(tab.totalAmount)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 残す側の選択肢だけを1行に。主役は1つ:
              保存があれば保存（青・実心）、無ければ下書き（琥珀・実心）。
              残す道が一つも無いときだけ、破棄がこの行の主役（赤・実心）に昇格する。 */}
          <div className="mt-5 flex items-center justify-end gap-2.5">
            <button
              ref={cancelRef}
              onClick={onCancel}
              disabled={saving}
              className="px-4 py-2.5 text-sm font-medium whitespace-nowrap text-content bg-surface-alt border border-line rounded-lg hover:bg-surface-hover focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-gray-300 transition-colors disabled:opacity-50"
            >
              {t('ui.dialog.cancel')}
            </button>
            {!hasKeepOption && (
              <button
                onClick={onConfirmClose}
                disabled={saving}
                className="px-4 py-2.5 text-sm font-semibold whitespace-nowrap rounded-lg text-white bg-red-500 hover:bg-red-600 focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-red-400 transition-colors disabled:opacity-50"
              >
                {isSingle
                  ? t('ui.tabClose.closeWithoutSaving')
                  : t('ui.tabClose.closeCount', { count: unsavedTabs.length })}
              </button>
            )}
            {onDraftAndClose && (
              <button
                onClick={onDraftAndClose}
                disabled={saving}
                title={t('ui.tabClose.draftTooltip')}
                className={`px-4 py-2.5 text-sm font-semibold whitespace-nowrap rounded-lg focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-amber-400 transition-colors disabled:opacity-50 ${
                  onSaveAndClose
                    ? 'text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/40 hover:bg-amber-500/25'
                    : 'text-white bg-amber-500 hover:bg-amber-600'
                }`}
              >
                {saving ? t('ui.dialog.saving') : t('ui.tabClose.draftAndClose')}
              </button>
            )}
            {onSaveAndClose && (
              <button
                onClick={onSaveAndClose}
                disabled={saving}
                className="px-4 py-2.5 text-sm font-semibold whitespace-nowrap text-white bg-blue-600 hover:bg-blue-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-blue-400 transition-colors disabled:opacity-50"
              >
                {saving ? t('ui.dialog.saving') : t('ui.tabClose.saveAndClose')}
              </button>
            )}
          </div>
        </div>

        {/* 切り取り線 — 伝票綴りのミシン目。この線から下が「破って捨てる」部分。
            破棄は残す選択肢と同じ列に並べない（かつて flex-wrap の折返しで
            赤い破棄が主役の真上に積み重なり、押し間違いを誘っていた）。 */}
        {hasKeepOption && (
          <div
            className="px-6 py-3 text-center border-t border-dashed border-line"
            style={{ backgroundColor: 'rgb(var(--card-alt) / 0.55)' }}
          >
            <button
              onClick={onConfirmClose}
              disabled={saving}
              className="text-xs text-content-tertiary hover:text-red-500 underline underline-offset-4 decoration-dotted transition-colors disabled:opacity-50"
            >
              {isSingle
                ? t('ui.tabClose.discardSingle')
                : t('ui.tabClose.discardMany', { count: unsavedTabs.length })}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export type { CloseAction };
