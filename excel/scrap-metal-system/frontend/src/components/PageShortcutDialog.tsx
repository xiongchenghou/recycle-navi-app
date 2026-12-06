import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useI18n } from '../i18n/useI18n';
import { comboFromEvent, rejectionOf } from '../utils/orderShortcuts';
import { assignPageCombo, pageHolderOf, type PageBindings, type PageShortcutSpec } from '../utils/pageShortcuts';
import { Modal } from './ui';
import { ComboCaps } from './OrderShortcutCaps';

/**
 * 開単頁の外の画面の「ショートカットの設定」（裁定 234〔仮番〕）。帳面ごとに同じ窓を使う。
 *
 * <p>枠を押すと「キーを押してください」→ 押した組み合わせを録る。Esc でやめる。録れないキーは理由を一行で言う。
 * 他の操作が持つキーはこちらへ移る（向こうは未設定）。一行の札は高さを取ってある枠に出す（裁定 111）。
 * 既定のキーは無い（裁定 234）。</p>
 */
export default function PageShortcutDialog<A extends string>({ spec, bindings, onChange, onClose }: {
  spec: PageShortcutSpec<A>;
  bindings: PageBindings<A>;
  onChange: (next: PageBindings<A>) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [recording, setRecording] = useState<A | null>(null);
  const [note, setNote] = useState('');

  const onKey = (id: A, e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (recording !== id) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) { setRecording(null); setNote(''); return; }
    const combo = comboFromEvent(e);
    if (!combo) return;
    const why = rejectionOf(combo);
    if (why) { setNote(t(`shortcutSettings.reject.${why}`, { key: combo })); return; }
    const from = pageHolderOf(spec, bindings, combo, id);
    onChange(assignPageCombo(spec, bindings, id, combo));
    setRecording(null);
    setNote(from ? t('shortcutSettings.moved', { from: t(spec.labels[from]), key: combo }) : '');
  };

  return (
    <Modal title={t('shortcutSettings.title')} ariaLabel={t('shortcutSettings.title')} onClose={onClose} maxWidth="max-w-lg">
      <div className="px-4 pb-4 pt-2" data-testid="page-shortcut-settings">
        <p className="mb-1 text-sm text-content-secondary">{t(spec.scopeKey)}</p>
        <p className="mb-2 h-5 truncate text-sm text-content-secondary" role="status" data-testid="page-shortcut-note">{note}</p>
        <ul className="divide-y divide-line">
          {spec.actions.map(id => {
            const combo = bindings[id];
            const live = recording === id;
            return (
              <li key={id} className="flex items-center gap-2 py-1.5" data-testid={`page-shortcut-row-${id}`}>
                <span className="flex-1 text-sm text-content">{t(spec.labels[id])}</span>
                <button type="button" data-testid={`page-shortcut-rec-${id}`}
                  aria-label={t('shortcutSettings.recordFor', { name: t(spec.labels[id]) })}
                  onClick={ev => { ev.currentTarget.focus(); setRecording(live ? null : id); setNote(''); }}
                  onKeyDown={ev => onKey(id, ev)}
                  onBlur={() => { if (live) setRecording(null); }}
                  className={`w-44 shrink-0 rounded-lg border px-2 py-1 text-sm max-md:min-h-touch ${live
                    ? 'border-blue-600 text-blue-700 dark:text-blue-400' : 'border-line text-content'}`}>
                  {live ? t('shortcutSettings.pressKey') : combo ? <ComboCaps combo={combo} /> : t('shortcutSettings.unset')}
                </button>
                <button type="button" disabled={!combo || live}
                  aria-label={t('shortcutSettings.clear', { name: t(spec.labels[id]) })}
                  onClick={() => onChange(assignPageCombo(spec, bindings, id, null))}
                  className="shrink-0 rounded-lg border border-line px-2 py-1 text-sm text-content-secondary disabled:opacity-40 max-md:min-h-touch">
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}
