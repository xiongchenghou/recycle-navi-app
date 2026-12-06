import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useI18n } from '../i18n/useI18n';
import { useAuthStore } from '../stores/useAuthStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import {
  DEFAULT_SHORTCUTS, PAGE_FIXED_KEYS, SHORTCUT_ACTIONS, SHORTCUT_LABEL_KEY, assignCombo, comboFromEvent, fixedKeyOverriddenBy,
  holderOf, rejectionOf, type ShortcutActionId, type ShortcutBindings,
} from '../utils/orderShortcuts';
import { ComboCaps } from './OrderShortcutCaps';

/** 行の下段（20px の予約枠）に出す一行。無いときも枠は空のまま残す（最高指示 111） */
type RowNote =
  | { kind: 'live' }
  | { kind: 'bad'; text: string }
  | { kind: 'page'; text: string; undo: ShortcutBindings }
  | { kind: 'moved'; text: string; undo: ShortcutBindings }
  | { kind: 'movedOut'; text: string };

/**
 * ショートカットの設定（☰ 菜単の最下「ショートカットを設定…」・D 草稿 RiwJKvWoKf9gwyCVurbp32・大王 2026-10-26 問答卡）。
 *
 * <p>枠を押すと「キーを押してください」→ 押した組み合わせを録る。Esc・外を押すとやめる。
 * 変えるたびにその場で保存（保存釦は無い）。録れないキーは赤い一行で理由を言い、録り続ける。
 * 本頁の固定キーは上書きできる（橙の一行で「こちらが優先されます」＋やめる）。
 * 他の操作が持つキーは<b>こちらへ移る</b>（向こうは未設定・元に戻すで取り消せる）。</p>
 */
export default function OrderShortcutSettingsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const bindings = useOrderShortcutStore((s) => s.bindings);
  const save = useOrderShortcutStore((s) => s.save);
  const operatorName = useAuthStore((s) => s.operatorName);
  const [recording, setRecording] = useState<ShortcutActionId | null>(null);
  const [notes, setNotes] = useState<Partial<Record<ShortcutActionId, RowNote>>>({});
  const [confirmReset, setConfirmReset] = useState(false);
  const firstRef = useRef<HTMLButtonElement | null>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    firstRef.current?.focus({ preventScroll: true });
    return () => { if (previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true }); };
  }, []);

  const label = (id: ShortcutActionId) => t(SHORTCUT_LABEL_KEY[id]);

  const commit = async (next: ShortcutBindings, nextNotes: Partial<Record<ShortcutActionId, RowNote>>) => {
    setNotes(nextNotes);
    if (!(await save(next))) toast.error(t('shortcutSettings.saveFailed'), { id: 'order-shortcut-save' });
  };

  const startRecording = (id: ShortcutActionId, button: HTMLButtonElement) => {
    // キーは押した枠が受ける。押しても焦点が来ない環境（Safari・脚本の click）があるので自分で当てる
    button.focus({ preventScroll: true });
    setConfirmReset(false);
    setRecording(id);
    setNotes({ [id]: { kind: 'live' } });
  };

  const stopRecording = () => {
    setRecording(null);
    setNotes((n) => {
      const out = { ...n };
      for (const id of SHORTCUT_ACTIONS) if (out[id]?.kind === 'live' || out[id]?.kind === 'bad') delete out[id];
      return out;
    });
  };

  const onRecordKey = (id: ShortcutActionId, e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (recording !== id) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    // 録っている間は、どのキーも本頁の他の処理へ渡さない
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) { stopRecording(); return; }
    const combo = comboFromEvent(e);
    if (!combo) return;                                   // 修飾キーだけ — まだ録る
    const rejection = rejectionOf(combo);
    if (rejection) {
      setNotes({ [id]: { kind: 'bad', text: t(`shortcutSettings.reject.${rejection}` as const, { key: combo }) } });
      return;
    }
    setRecording(null);
    if (bindings[id] === combo) { setNotes({}); return; }
    const before = { ...bindings };
    const from = holderOf(bindings, combo, id);
    const next = assignCombo(bindings, id, combo);
    const fixed = fixedKeyOverriddenBy(combo);
    const nextNotes: Partial<Record<ShortcutActionId, RowNote>> = {};
    if (from) {
      nextNotes[id] = { kind: 'moved', text: t('shortcutSettings.moved', { from: label(from), key: combo }), undo: before };
      nextNotes[from] = { kind: 'movedOut', text: t('shortcutSettings.movedOut', { to: label(id), key: combo }) };
    } else if (fixed) {
      nextNotes[id] = { kind: 'page', text: t('shortcutSettings.overridesFixed', { key: combo, what: t(fixed) }), undo: before };
    }
    void commit(next, nextNotes);
  };

  const clear = (id: ShortcutActionId) => {
    setRecording(null);
    setConfirmReset(false);
    void commit({ ...bindings, [id]: null }, {});
  };

  const undo = (snapshot: ShortcutBindings) => { void commit(snapshot, {}); };

  const resetAll = () => {
    setConfirmReset(false);
    setRecording(null);
    void commit({ ...DEFAULT_SHORTCUTS }, {});
  };

  const onDialogKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || recording) return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };

  const overridden = new Set(Object.values(bindings).filter((c): c is string => !!c));
  const isDefault = (id: ShortcutActionId) => bindings[id] != null && bindings[id] === DEFAULT_SHORTCUTS[id];

  return createPortal(
    <div className="order-shortcuts" data-testid="order-shortcut-settings">
      <button type="button" tabIndex={-1} aria-hidden="true" className="order-shortcuts__backdrop" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={t('shortcutSettings.title')} className="order-shortcuts__dialog" onKeyDown={onDialogKey}>
        <div className="order-shortcuts__head">
          <b>{t('shortcutSettings.title')}</b>
          <span>{t('shortcutSettings.scope')}</span>
          <button type="button" className="order-shortcuts__x" aria-label={t('ui.common.close')} onClick={onClose}>✕</button>
        </div>
        <div className="order-shortcuts__rows">
          {SHORTCUT_ACTIONS.map((id, index) => {
            const note = notes[id];
            const combo = bindings[id];
            const live = recording === id;
            const tone = note?.kind === 'bad' ? 'bad' : note?.kind === 'page' ? 'warn' : live ? 'live' : combo ? 'set' : 'empty';
            return (
              <div key={id} className="order-shortcuts__row" data-testid={`order-shortcut-row-${id}`}>
                <div className="order-shortcuts__name">{label(id)}</div>
                <button
                  ref={index === 0 ? firstRef : undefined}
                  type="button"
                  className="order-shortcuts__rec"
                  data-tone={tone}
                  data-testid={`order-shortcut-rec-${id}`}
                  aria-label={t('shortcutSettings.recordFor', { name: label(id) })}
                  onClick={(e) => (live ? stopRecording() : startRecording(id, e.currentTarget))}
                  onKeyDown={(e) => onRecordKey(id, e)}
                  onBlur={() => { if (live) stopRecording(); }}
                >
                  {live ? t('shortcutSettings.pressKey')
                    : combo ? <><ComboCaps combo={combo} />{isDefault(id) && <span className="order-shortcuts__def">{t('shortcutSettings.default')}</span>}</>
                      : t('shortcutSettings.unset')}
                </button>
                <button type="button" className="order-shortcuts__clr" data-hidden={combo && !live ? 'false' : 'true'}
                  aria-label={t('shortcutSettings.clear', { name: label(id) })} disabled={!combo || live}
                  onClick={() => clear(id)}>✕</button>
                <div className="order-shortcuts__note" data-kind={note?.kind ?? 'none'} data-testid={`order-shortcut-note-${id}`}
                  title={note && 'text' in note ? note.text : undefined}>
                  {note?.kind === 'live' && t('shortcutSettings.escToStop')}
                  {note && note.kind !== 'live' && <>{note.kind === 'page' && '⚠ '}{note.text}</>}
                  {note && (note.kind === 'page' || note.kind === 'moved') && (
                    <button type="button" className="order-shortcuts__undo" onClick={() => undo(note.undo)}>
                      {note.kind === 'page' ? t('shortcutSettings.stop') : t('shortcutSettings.undo')}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="order-shortcuts__ref">
          <b>{t('shortcutSettings.fixedTitle')}</b>
          {PAGE_FIXED_KEYS.map((f) => (
            <span key={f.combo} data-overridden={overridden.has(f.combo) ? 'true' : 'false'}>
              <ComboCaps combo={f.combo} /> {t(f.labelKey)}
            </span>
          ))}
        </div>
        <div className="order-shortcuts__foot">
          {/* 「すべて既定に戻す」と確かめの一行は同じ幅の枠の中で入れ替える（下の行も右の釦も動かない） */}
          <span className="order-shortcuts__reset">
            {confirmReset ? (
              <>
                <span>{t('shortcutSettings.resetConfirm')}</span>
                <button type="button" className="order-shortcuts__btn" onClick={resetAll}>{t('shortcutSettings.yes')}</button>
                <button type="button" className="order-shortcuts__btn" onClick={() => setConfirmReset(false)}>{t('shortcutSettings.no')}</button>
              </>
            ) : (
              <button type="button" className="order-shortcuts__btn" onClick={() => setConfirmReset(true)}>{t('shortcutSettings.resetAll')}</button>
            )}
          </span>
          <span className="order-shortcuts__who">{t('shortcutSettings.whose', { name: operatorName ?? '' })}</span>
          <button type="button" className="order-shortcuts__btn order-shortcuts__btn--primary" onClick={onClose}>{t('ui.common.close')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
